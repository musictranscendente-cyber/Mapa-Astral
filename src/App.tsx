import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { chartFromBirth, type Chart } from './astro/chart'
import { HOUSE_SYSTEMS } from './astro/houses'
import { Starfield } from './components/Starfield'
import { useProfiles, useSettings } from './lib/profiles'
import { Home } from './pages/Home'
import { NatalPage } from './pages/NatalPage'
import { SkyPage } from './pages/SkyPage'
import { ForecastPage } from './pages/ForecastPage'
import { ProfilesPage } from './pages/ProfilesPage'
import { SynastryPage } from './pages/SynastryPage'
import { SolarReturnPage } from './pages/SolarReturnPage'
import { SettingsPage } from './pages/SettingsPage'
import { AccountPage } from './pages/AccountPage'
import { PlansPage } from './pages/PlansPage'
import { HoroscopePage } from './pages/HoroscopePage'
import { LegalPage } from './pages/LegalPage'
import { LunationsPage } from './pages/LunationsPage'
import { LunarReturnPage } from './pages/LunarReturnPage'
import { ProgressionsPage } from './pages/ProgressionsPage'
import { CalendarPage } from './pages/CalendarPage'
import { SintoniaPage } from './pages/SintoniaPage'

// World map data is large: load the astrocartography page only when opened.
const AstroMapPage = lazy(() => import('./pages/AstroMapPage').then((m) => ({ default: m.AstroMapPage })))
import { rememberReturn, takeReturn, useAuth, type AuthState } from './lib/auth'
import { AccessProvider } from './billing/access'
import { useAccess } from './billing/context'
import { getSim } from './billing/sim'
import { formatBRL } from './billing/rules'
import type { BirthData } from './astro/chart'
import { track, trackVisit } from './lib/analytics'
import { armInAppTimer, registerServiceWorker, scheduleMessages } from './lib/notifications'
import { t } from './i18n'
import { STAGING, switchSite } from './lib/platform'
import { LangPicker } from './components/LangPicker'

export type Route = 'inicio' | 'mapa' | 'ceu' | 'previsoes' | 'sinastria' | 'revolucao' | 'perfis' | 'ajustes' | 'conta' | 'planos' | 'horoscopo' | 'termos' | 'privacidade' | 'lunacoes' | 'retorno-lunar' | 'progressoes' | 'astrocartografia' | 'calendario' | 'sintonia'

/** Bottom (mobile) / top (desktop) bar: every service of the app. */
const NAV: { key: Route; label: string; icon: string }[] = [
  { key: 'inicio', label: 'Início', icon: '✦' },
  { key: 'horoscopo', label: 'Horóscopo', icon: '☀' },
  { key: 'mapa', label: 'Mapa Natal', icon: '☉' },
  { key: 'ceu', label: 'Céu de Hoje', icon: '☽' },
  { key: 'previsoes', label: 'Previsões', icon: '✧' },
  { key: 'calendario', label: 'Calendário', icon: '▦' },
  { key: 'lunacoes', label: 'Lunações', icon: '◐' },
  { key: 'progressoes', label: 'Progressões', icon: '➶' },
  { key: 'sinastria', label: 'Sinastria', icon: '♡' },
  { key: 'sintonia', label: 'Sintonia', icon: '♥' },
  { key: 'revolucao', label: 'Rev. Solar', icon: '☼' },
  { key: 'retorno-lunar', label: 'Ret. Lunar', icon: '☾' },
  { key: 'astrocartografia', label: 'Astrocarto', icon: '⌖' },
  { key: 'perfis', label: 'Perfis', icon: '☷' },
]

const ROUTES: Route[] = [...NAV.map((n) => n.key), 'ajustes', 'conta', 'planos', 'termos', 'privacidade']

const readRoute = (): Route => {
  // Payment providers append `?status=…` after the hash route.
  const h = window.location.hash.replace(/^#\/?/, '').split('?')[0] as Route
  return ROUTES.includes(h) ? h : 'inicio'
}

export default function App() {
  const auth = useAuth()
  return (
    <AccessProvider userId={auth.user?.id ?? null} email={auth.user?.email ?? null}>
      <Main auth={auth} />
    </AccessProvider>
  )
}

function Main({ auth }: { auth: AuthState }) {
  const [route, setRoute] = useState<Route>(readRoute)
  const { profiles, active, setActiveId, save: saveProfile, remove, clearLocal, sync } = useProfiles(auth.user?.id ?? null)
  const [settings, setSettings] = useSettings()
  const access = useAccess()
  const [notice, setNotice] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const navRef = useRef<HTMLElement>(null)
  // keep the current section visible in the scrollable bar
  useEffect(() => {
    const nav = navRef.current
    const btn = nav?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!nav || !btn) return
    const offset = btn.getBoundingClientRect().left - nav.getBoundingClientRect().left + nav.scrollLeft
    nav.scrollTo({ left: offset - (nav.clientWidth - btn.offsetWidth) / 2, behavior: 'smooth' })
  }, [route])
  // mark which edges have more items, for the fade hint
  useEffect(() => {
    const nav = navRef.current
    if (!nav) return
    const update = () => {
      nav.classList.toggle('scroll-start', nav.scrollLeft > 4)
      nav.classList.toggle('scroll-end', nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 4)
    }
    update()
    nav.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => { nav.removeEventListener('scroll', update); window.removeEventListener('resize', update) }
  }, [])

  useEffect(() => { trackVisit() }, [])

  // Back from a login started on a locked screen: return to that screen.
  const userId = auth.user?.id
  useEffect(() => {
    if (!userId) return
    const back = takeReturn()
    if (back && back !== window.location.hash) window.location.hash = back
  }, [userId])

  useEffect(() => {
    const on = () => setRoute(readRoute())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])

  const go = (r: Route) => {
    window.location.hash = '/' + r
    // jump (not smooth-scroll) to the top so the new page doesn't slide in under the old position
    window.scrollTo({ top: 0, behavior: 'instant' })
  }

  /** Saves a chart, respecting how many charts the person's access allows. Returns '' when blocked. */
  const save = (data: BirthData, id?: string, activate = true): string => {
    if (!id && profiles.length >= access.profileLimit) {
      if (!access.loggedIn) {
        setNotice(t('Sem conta, dá para guardar até {n} mapas. Entre grátis para salvar mais.', { n: access.profileLimit }))
        rememberReturn()
        go('conta')
      } else {
        setNotice(t('Seu acesso permite até {n} mapas. Escolha um plano para salvar mais.', { n: access.profileLimit }))
        go('planos')
      }
      return ''
    }
    setNotice('')
    if (!id) track('mapa')
    return saveProfile(data, id, activate)
  }

  const natal: Chart | null = useMemo(() => {
    if (!active) return null
    try {
      return chartFromBirth(active, settings.houseSystem)
    } catch {
      return null
    }
  }, [active, settings.houseSystem])

  // Daily notifications: keep the service worker's message queue fresh for the active profile.
  useEffect(() => {
    registerServiceWorker()
    if (!settings.notify) return
    // Computing three weeks of sky takes a moment: do it after the page has painted.
    const id = window.setTimeout(() => scheduleMessages(natal, true, settings.notifyHour, settings.notifyTopics), 1500)
    const disarm = armInAppTimer(settings.notifyHour)
    return () => { window.clearTimeout(id); disarm() }
  }, [natal, settings.notify, settings.notifyHour, settings.notifyTopics])

  const page = (() => {
    switch (route) {
      case 'mapa':
        return <NatalPage natal={natal} settings={settings} setSettings={setSettings} go={go} />
      case 'ceu':
        return <SkyPage natal={natal} profile={active} settings={settings} go={go} />
      case 'previsoes':
        return <ForecastPage natal={natal} go={go} />
      case 'sinastria':
        return (
          <SynastryPage
            profiles={profiles} activeId={active?.id ?? null} houseSystem={settings.houseSystem}
            onSave={(d) => save(d, undefined, false)} go={go}
          />
        )
      case 'revolucao':
        return <SolarReturnPage key={active?.id} natal={natal} houseSystem={settings.houseSystem} go={go} />
      case 'conta':
        return <AccountPage user={auth.user} loading={auth.loading} sync={sync} profileCount={profiles.length} onClearLocal={clearLocal} />
      case 'sintonia':
        return <SintoniaPage go={go} onSave={(d) => save(d, undefined, false)} />
      case 'calendario':
        return <CalendarPage />
      case 'astrocartografia':
        return <Suspense fallback={<div className="loader"><span /> {t('Abrindo o mapa-múndi…')}</div>}><AstroMapPage natal={natal} go={go} /></Suspense>
      case 'progressoes':
        return <ProgressionsPage natal={natal} go={go} />
      case 'retorno-lunar':
        return <LunarReturnPage key={active?.id} natal={natal} houseSystem={settings.houseSystem} go={go} />
      case 'lunacoes':
        return <LunationsPage natal={natal} go={go} />
      case 'termos':
      case 'privacidade':
        return <LegalPage doc={route} go={go} />
      case 'horoscopo':
        return <HoroscopePage natal={natal} go={go} />
      case 'planos':
        return <PlansPage natal={natal} go={go} />
      case 'ajustes':
        return <SettingsPage natal={natal} settings={settings} setSettings={setSettings} go={go} />
      case 'perfis':
        return (
          <ProfilesPage
            profiles={profiles} activeId={active?.id ?? null}
            onSelect={(id) => { setActiveId(id); go('mapa') }}
            onSave={(d, id) => { save(d, id); go('mapa') }}
            onRemove={remove}
          />
        )
      default:
        return <Home natal={natal} profile={active} onCreate={(d) => { save(d); go('mapa') }} go={go} />
    }
  })()

  return (
    <>
      <Starfield motion={settings.motion} />
      <header className="topbar">
        <button className="icon-btn menu-btn" aria-label={t('Abrir menu')} aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>☰</button>
        <button className="brand" onClick={() => go('inicio')}>
          <span className="brand-mark">✶</span>
          <span className="brand-name">Cosmic Sky</span>
        </button>
        <nav className="nav" ref={navRef}>
          {NAV.map((n) => (
            <button key={n.key} className={route === n.key ? 'active' : ''} aria-current={route === n.key ? 'page' : undefined} onClick={() => go(n.key)}>
              <span className="nav-icon">{n.icon}</span>
              <span className="nav-label">{t(n.label)}</span>
            </button>
          ))}
        </nav>
        <div className="top-actions">
          {active && (
            <select className="profile-switch" value={active.id} onChange={(e) => setActiveId(e.target.value)} aria-label={t('Perfil ativo')}>
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          {access.enabled && (
            <button
              className={`icon-btn plans-btn ${access.plan ? `plan-${access.plan}` : ''} ${route === 'planos' ? 'on' : ''}`}
              title={access.plan ? t('Seu plano: {plan}', { plan: access.plan === 'cosmos' ? 'Cosmos' : t('Estrela') }) : t('Planos')}
              aria-label={access.plan ? t('Seu plano: {plan}', { plan: access.plan === 'cosmos' ? 'Cosmos' : t('Estrela') }) : t('Planos')}
              onClick={() => go('planos')}
            >
              {access.plan === 'cosmos' ? '✺' : access.plan === 'estrela' ? '★' : '💎'}
              {access.plan && <small className="plan-tag">{access.plan === 'cosmos' ? 'Cosmos' : t('Estrela')}</small>}
            </button>
          )}
          <button className={`icon-btn account-btn ${route === 'conta' ? 'on' : ''}`} title={auth.user ? t('Minha conta') : t('Entrar')} aria-label={t('Conta')} onClick={() => go('conta')}>
            {auth.user?.user_metadata?.avatar_url
              ? <img src={auth.user.user_metadata.avatar_url as string} alt="" referrerPolicy="no-referrer" />
              : auth.user ? (auth.user.email ?? '?').charAt(0).toUpperCase() : '☺'}
            {auth.user && <i className={`sync-dot ${sync}`} />}
          </button>
          <button className={`icon-btn ${route === 'ajustes' ? 'on' : ''}`} title={t('Ajustes')} aria-label={t('Ajustes')} onClick={() => go('ajustes')}>
            ⚙
          </button>
        </div>
      </header>
      {menuOpen && <MainMenu route={route} showPlans={access.enabled} onGo={(r) => { setMenuOpen(false); go(r) }} onClose={() => setMenuOpen(false)} />}
      {STAGING && <button className="staging-tag" onClick={() => switchSite(false)} title="Voltar para a versão oficial">VERSÃO DE TESTE · voltar à oficial ↩</button>}
      {access.simulated && (
        <button className="sim-pill" onClick={() => go('ajustes')} title="Abrir o simulador em Ajustes">
          🧪 {t('Simulação')} · {access.loggedIn ? (access.plan === 'cosmos' ? 'Cosmos' : access.plan === 'estrela' ? t('Estrela') : t('Grátis')) : t('Sem login')} · {formatBRL(getSim().balance)}
        </button>
      )}
      <main key={route} className="page">
        {notice && <p className="glass pad notice" onClick={() => setNotice('')}>{notice}</p>}
        {page}
      </main>
      <footer className="footer">
        <p>{t('Efemérides calculadas com Astronomy Engine (precisão < 1′) · Zodíaco tropical · Casas {system}', { system: t(HOUSE_SYSTEMS.find((h) => h.key === settings.houseSystem)?.name ?? '') })}</p>
        <p className="muted">{t('Feito com ✦ para quem busca conexão com as estrelas')}</p>
        <p className="footer-links"><a href="#/termos">{t('Termos de Uso')}</a> · <a href="#/privacidade">{t('Política de Privacidade')}</a></p>
      </footer>
    </>
  )
}

const MENU: { key: Route; label: string; icon: string; hint: string }[] = [
  { key: 'inicio', label: 'Início', icon: '✦', hint: 'Seu céu em resumo' },
  { key: 'horoscopo', label: 'Horóscopo do dia', icon: '☀', hint: 'Previsão diária dos 12 signos' },
  { key: 'mapa', label: 'Mapa Natal', icon: '☉', hint: 'Roda, relatório e análise completa' },
  { key: 'ceu', label: 'Céu de Hoje', icon: '☽', hint: 'Lua, planetas e trânsitos do dia' },
  { key: 'previsoes', label: 'Previsões', icon: '✧', hint: 'Dias de fluxo e trânsitos futuros' },
  { key: 'progressoes', label: 'Progressões', icon: '➶', hint: 'Seu mapa amadurecido e arcos solares' },
  { key: 'calendario', label: 'Calendário astral', icon: '▦', hint: 'Fases, retrógrados, eclipses e Lua fora de curso' },
  { key: 'lunacoes', label: 'Eclipses e Lunações', icon: '◐', hint: 'Luas novas, cheias e eclipses no seu mapa' },
  { key: 'sintonia', label: 'Teste de sintonia', icon: '♥', hint: 'Só com as datas — e imagem para os Stories' },
  { key: 'sinastria', label: 'Sinastria', icon: '♡', hint: 'Compatibilidade entre duas pessoas' },
  { key: 'revolucao', label: 'Revolução Solar', icon: '☼', hint: 'Seu ano pessoal e onde passar o aniversário' },
  { key: 'retorno-lunar', label: 'Retorno Lunar', icon: '☾', hint: 'O mapa do seu mês' },
  { key: 'astrocartografia', label: 'Astrocartografia', icon: '⌖', hint: 'Onde no mundo cada planeta brilha' },
  { key: 'perfis', label: 'Perfis', icon: '☷', hint: 'Seus mapas salvos' },
  { key: 'planos', label: 'Planos', icon: '💎', hint: 'Planos e análises avulsas' },
  { key: 'conta', label: 'Minha conta', icon: '☺', hint: 'Entrar, sincronizar e compras' },
  { key: 'ajustes', label: 'Ajustes', icon: '⚙', hint: 'Notificações, casas e preferências' },
]

/** Side menu with every section of the app. */
function MainMenu({ route, showPlans, onGo, onClose }: { route: Route; showPlans: boolean; onGo: (r: Route) => void; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [onClose])
  return (
    <div className="menu-backdrop" onClick={onClose}>
      <nav className="menu-panel glass" aria-label="Menu" onClick={(e) => e.stopPropagation()}>
        <div className="menu-head">
          <span className="brand-mark">✶</span>
          <span className="brand-name">Cosmic Sky</span>
          <button className="icon-btn" aria-label={t('Fechar menu')} autoFocus onClick={onClose}>✕</button>
        </div>
        <LangPicker compact />
        <ul>
          {MENU.filter((m) => showPlans || m.key !== 'planos').map((m) => (
            <li key={m.key}>
              <button className={route === m.key ? 'active' : ''} onClick={() => onGo(m.key)}>
                <span className="menu-icon">{m.icon}</span>
                <span className="menu-text"><b>{t(m.label)}</b><small>{t(m.hint)}</small></span>
              </button>
            </li>
          ))}
        </ul>
        <p className="menu-legal"><a href="#/termos" onClick={onClose}>{t('Termos de Uso')}</a> · <a href="#/privacidade" onClick={onClose}>{t('Privacidade')}</a></p>
      </nav>
    </div>
  )
}

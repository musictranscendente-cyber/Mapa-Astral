import { useEffect, useMemo, useState } from 'react'
import type { Chart } from '../astro/chart'
import { POINTS, SIGNS, type PlanetKey } from '../astro/constants'
import { upcomingLunarPhases, bodyLongitude, toTime } from '../astro/ephemeris'
import { findTransitEvents, scoreRange, type TransitEvent } from '../astro/transits'
import { computeChart } from '../astro/chart'
import { AiReading } from '../components/AiReading'
import { ChartWheel } from '../components/ChartWheel'
import { forecastSummary } from '../ai/prompts'
import { AreaMeters, FlowChart } from '../components/Charts'
import { MoonPhase } from '../components/MoonPhase'
import { transitHeadline, transitText } from '../interpret/aspects'
import { transitsAt } from '../astro/transits'
import type { Route } from '../App'
import { useAccess } from '../billing/context'
import { birthKey } from '../billing/keys'
import { forecast30Key, forecast90Key, forecastKey, type ProductKey } from '../billing/rules'
import { Locked } from '../components/Locked'
import { locale, t } from '../i18n'

const RANGES = [
  { days: 7, label: '7 dias' },
  { days: 30, label: '30 dias' },
  { days: 90, label: '3 meses' },
  { days: 365, label: '1 ano' },
]

type Speed = 'todos' | 'lentos' | 'rapidos'
const SLOW: PlanetKey[] = ['jupiter', 'saturn', 'uranus', 'neptune', 'pluto', 'chiron', 'node']
const FAST: PlanetKey[] = ['sun', 'mercury', 'venus', 'mars']

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0)
const fmt = (d: Date, o: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short' }) => d.toLocaleDateString(locale(), o)

export function ForecastPage({ natal, go }: { natal: Chart | null; go: (r: Route) => void }) {
  const [range, setRange] = useState(30)
  const [speed, setSpeed] = useState<Speed>('todos')
  const [withMoon, setWithMoon] = useState(false)
  const [day, setDay] = useState(0)
  const [ready, setReady] = useState(false)
  const [start] = useState(() => startOfDay(new Date()))
  const [askRange, setAskRange] = useState<number | null>(null)
  const access = useAccess()

  // Let the page paint its animation before heavy computation.
  useEffect(() => {
    const id = setTimeout(() => setReady(true), 60)
    return () => clearTimeout(id)
  }, [])

  const days = useMemo(() => (natal && ready ? scoreRange(natal, start, range) : []), [natal, start, range, ready])
  const events = useMemo(() => {
    if (!natal || !ready) return []
    const planets: PlanetKey[] = [
      ...(speed !== 'lentos' ? FAST : []),
      ...(speed !== 'rapidos' ? SLOW : []),
      ...(withMoon && range <= 30 ? (['moon'] as PlanetKey[]) : []),
    ]
    return findTransitEvents(natal, start, range, planets)
  }, [natal, start, range, speed, withMoon, ready])

  const lunar = useMemo(() => upcomingLunarPhases(start, Math.max(4, Math.round(range / 7.4))), [start, range])
  const selectedDate = days[day]?.date ?? start
  const sky = useMemo(() => (natal ? computeChart(selectedDate, natal.latitude, natal.longitude, natal.houseSystem) : null), [natal, selectedDate])
  const dayHits = useMemo(() => (natal ? transitsAt(natal, selectedDate) : []), [natal, selectedDate])

  if (!natal) {
    return (
      <div className="empty glass">
        <h2>{t('Previsões pessoais')}</h2>
        <p>{t('Para correlacionar o céu com a sua vida, crie primeiro o seu mapa natal.')}</p>
        <button className="cta" onClick={() => go('inicio')}><span>✦ {t('Criar mapa')}</span></button>
      </div>
    )
  }

  const bk = natal.birth ? birthKey(natal.birth) : ''
  const needsLogin = access.enabled && !access.loggedIn
  // Each purchase unlocks its own period; a plan or the 12-month forecast unlocks all of them.
  const tier = access.full(forecastKey(bk)) ? 365 : access.full(forecast90Key(bk)) ? 90 : access.full(forecast30Key(bk)) ? 30 : 7
  // Welcome gift: any signed-in account sees the next 30 days (calculation only, no written analysis).
  const maxRange = !access.enabled ? 365 : access.loggedIn ? Math.max(tier, 30) : tier
  // Bought (or unlocked by a plan) while the offer was open: show the period instead of the offer.
  if (askRange !== null && askRange <= maxRange) {
    setAskRange(null)
    setRange(askRange)
    setDay(0)
  }
  const productFor = (d: number): ProductKey => (d <= 30 ? 'previsao30' : d <= 90 ? 'previsao90' : 'previsao12')
  const offerFor = (d: number) => (natal.birth ? { product: productFor(d), scope: { birth: bk }, label: natal.birth.name } : undefined)
  // The analysis is paid by the purchase that unlocked the period (or the plan); the free 30 days include none.
  const analysisKey = maxRange === 30 ? forecast30Key(bk) : maxRange === 90 ? forecast90Key(bk) : forecastKey(bk)
  const groups = groupByMonth(events)
  const best = [...days].sort((a, b) => b.flow - a.flow).slice(0, 3)
  const hard = [...days].sort((a, b) => a.flow - b.flow).slice(0, 3)

  return (
    <div className="forecast">
      <header className="page-head">
        <p className="eyebrow">{t('Projeção astrológica')}</p>
        <h1 className="title-glow">{t('Os próximos {range}', { range: t(RANGES.find((r) => r.days === range)?.label ?? '') })}</h1>
        <p className="muted">{t('Trânsitos do céu sobre o mapa de {name} · a partir de {date}', { name: natal.birth?.name ?? '', date: fmt(start, { day: 'numeric', month: 'long' }) })}</p>
        <div className="segmented">
          {RANGES.map((r) => (
            <button
              key={r.days}
              className={(askRange ?? range) === r.days ? 'active' : ''}
              onClick={() => {
                if (r.days > maxRange) { setAskRange(r.days); return }
                setAskRange(null); setRange(r.days); setDay(0)
              }}
            >
              {r.days > maxRange && '🔒 '}{t(r.label)}
            </button>
          ))}
        </div>
      </header>

      {askRange && (
        <Locked
          title={t('Previsão de {range}', { range: t(RANGES.find((r) => r.days === askRange)?.label ?? '') })}
          text={t('Veja os trânsitos de todo o período, os meses-chave e a análise completa — ou libere todos os períodos num plano.')}
          offer={offerFor(askRange)}
          go={go}
        />
      )}

      {!ready ? <div className="loader"><span /> {t('Calculando trânsitos…')}</div> : (
        <>
          <section className="glass pad">
            <div className="section-title">
              <h2>{t('Ondas de energia')}</h2>
              <span className="muted small">{t('Toque no gráfico para escolher um dia')}</span>
            </div>
            <FlowChart days={days} selected={day} onSelect={setDay} />
            <div className="day-highlights">
              <div>
                <p className="eyebrow">✦ {t('Dias de maior fluxo')}</p>
                {best.map((d) => <button key={+d.date} className="chip good" onClick={() => setDay(days.indexOf(d))}>{fmt(d.date, { weekday: 'short', day: '2-digit', month: 'short' })} · {d.flow > 0 ? '+' : ''}{d.flow}</button>)}
              </div>
              <div>
                <p className="eyebrow">⚠ {t('Dias de maior desafio')}</p>
                {hard.map((d) => <button key={+d.date} className="chip hard" onClick={() => setDay(days.indexOf(d))}>{fmt(d.date, { weekday: 'short', day: '2-digit', month: 'short' })} · {d.flow}</button>)}
              </div>
            </div>
          </section>

          <section className="wheel-layout">
            <div className="wheel-box">
              {sky && <ChartWheel chart={natal} outer={sky} outerHits={dayHits} showAspects={false} spin={false} />}
              <div className="day-scrub">
                <button className="ghost" disabled={day <= 0} onClick={() => setDay((d) => d - 1)}>‹</button>
                <input type="range" min={0} max={Math.max(0, days.length - 1)} value={day} onChange={(e) => setDay(Number(e.target.value))} />
                <button className="ghost" disabled={day >= days.length - 1} onClick={() => setDay((d) => d + 1)}>›</button>
              </div>
            </div>
            <aside className="glass detail">
              <p className="eyebrow">{t('Dia selecionado')}</p>
              <h3>{fmt(selectedDate, { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
              <p className="muted">
                {t('{planet} em {sign}', { planet: POINTS.moon.name, sign: SIGNS[Math.floor(bodyLongitude('moon', toTime(selectedDate)) / 30)].name })} · {t('Fluxo')} {days[day]?.flow ?? 0} · {t('Intensidade')} {days[day]?.intensity ?? 0}
              </p>
              {days[day] && <AreaMeters areas={days[day].areas} />}
              <ul className="mini-transits">
                {dayHits.slice(0, 5).map((h, i) => (
                  <li key={i}>
                    <span style={{ color: POINTS[h.transit].color }}>{POINTS[h.transit].glyph}</span>
                    <span style={{ color: h.type.color }}>{h.type.glyph}</span>
                    <span style={{ color: POINTS[h.natal].color }}>{POINTS[h.natal].glyph}</span>
                    {transitHeadline(h.transit, h.natal, h.type.key)}
                    <small>{h.orb.toFixed(1)}°</small>
                  </li>
                ))}
              </ul>
            </aside>
          </section>

          {needsLogin && (
            <Locked
              title={t('Linha do tempo e trânsitos da semana')}
              text={t('Crie sua conta grátis e ganhe de presente a Previsão de 30 dias: os trânsitos do próximo mês com a interpretação de cada um.')}
              go={go}
            />
          )}

          {!needsLogin && <>
          <section className="glass pad">
            <div className="section-title">
              <h2>{t('Linha do tempo dos trânsitos')}</h2>
              <div className="filters">
                <div className="segmented small">
                  {(['todos', 'lentos', 'rapidos'] as Speed[]).map((s) => (
                    <button key={s} className={speed === s ? 'active' : ''} onClick={() => setSpeed(s)}>{t(s === 'todos' ? 'Todos' : s === 'lentos' ? 'Planetas lentos' : 'Planetas rápidos')}</button>
                  ))}
                </div>
                {range <= 30 && (
                  <label className="check"><input type="checkbox" checked={withMoon} onChange={(e) => setWithMoon(e.target.checked)} /><span>{t('Incluir Lua')}</span></label>
                )}
              </div>
            </div>
            <Timeline events={events} start={start} range={range} />
          </section>

          <section className="events">
            {groups.map(([month, list]) => (
              <div key={month} className="month-group">
                <h3 className="month-title">{month}</h3>
                <div className="event-cards">
                  {list.map((e, i) => (
                    <article key={i} className="glass event-card" style={{ ['--accent' as string]: e.type.color }}>
                      <div className="ev-date">
                        <span className="d">{e.exact.getDate()}</span>
                        <span className="m">{fmt(e.exact, { month: 'short' })}</span>
                      </div>
                      <div>
                        <h4>
                          <span style={{ color: POINTS[e.transit].color }}>{POINTS[e.transit].glyph}</span>{' '}
                          <span style={{ color: e.type.color }}>{e.type.glyph}</span>{' '}
                          <span style={{ color: POINTS[e.natal].color }}>{POINTS[e.natal].glyph}</span>{' '}
                          {transitHeadline(e.transit, e.natal, e.type.key)}{e.retro ? ' ℞' : ''}
                        </h4>
                        <p className="muted small">
                          {e.exact < start && `${t('Em andamento')} · `}{t('Exato {date} às {time} · ativo de {from} a {to}', { date: fmt(e.exact, { day: '2-digit', month: 'short' }), time: e.exact.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }), from: fmt(e.start), to: fmt(e.end) })}
                        </p>
                        <p>{transitText(e.transit, e.natal, e.type.key)}</p>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            ))}
            {events.length === 0 && <p className="glass pad">{t('Nenhum trânsito exato neste período com os filtros atuais.')}</p>}
          </section>

          {days.length > 0 && (
            <AiReading
              kind="previsao"
              subject={`${natal.birth?.name ?? ''} · ${t('Os próximos {range}', { range: t(RANGES.find((r) => r.days === range)?.label ?? '') })}`}
              cacheKey={`${natal.birth?.name}|${natal.date.toISOString()}|${start.toISOString().slice(0, 10)}|${range}`}
              accessKey={analysisKey}
              offer={offerFor(maxRange)}
              getSummary={() => forecastSummary(natal, findTransitEvents(natal, start, range, [...FAST, ...SLOW]), days)}
              go={go}
            />
          )}
          </>}

          <section className="glass pad">
            <div className="section-title">
              <h2>{t('Ciclo lunar')}</h2>
              <button className="ghost" onClick={() => go('lunacoes')}>◐ {t('Eclipses e lunações no seu mapa')}</button>
            </div>
            <div className="lunar-row">
              {lunar.map((l, i) => (
                <div key={i} className="lunar-item">
                  <MoonPhase angle={l.quarter * 90} size={54} south={natal.latitude < 0} />
                  <strong>{t(l.name)}</strong>
                  <small>{fmt(l.date, { weekday: 'short', day: '2-digit', month: 'short' })}</small>
                  <small className="muted">{t('em {sign}', { sign: SIGNS[Math.floor(bodyLongitude('moon', toTime(l.date)) / 30)].name })}</small>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  )
}

function groupByMonth(events: TransitEvent[]): [string, TransitEvent[]][] {
  const map = new Map<string, TransitEvent[]>()
  for (const e of events) {
    const k = e.exact.toLocaleDateString(locale(), { month: 'long', year: 'numeric' })
    if (!map.has(k)) map.set(k, [])
    map.get(k)!.push(e)
  }
  return [...map.entries()]
}

/** Gantt-like bars showing each transit's active window. */
function Timeline({ events, start, range }: { events: TransitEvent[]; start: Date; range: number }) {
  const [tip, setTip] = useState<string>('')
  const end = start.getTime() + range * 86400000
  const span = end - start.getTime()
  const rows = events
    .filter((e) => e.transit !== 'moon')
    .sort((a, b) => b.strength - a.strength)
    .slice(0, 24)
    .sort((a, b) => a.exact.getTime() - b.exact.getTime())
  const pct = (d: Date) => Math.max(0, Math.min(100, ((d.getTime() - start.getTime()) / span) * 100))
  const ticks = range <= 7 ? 7 : range <= 30 ? 6 : range <= 90 ? 6 : 12
  return (
    <div className="timeline">
      <div className="tl-axis">
        {Array.from({ length: ticks + 1 }, (_, i) => {
          const d = new Date(start.getTime() + (span * i) / ticks)
          return <span key={i} style={{ left: `${(i / ticks) * 100}%` }}>{d.toLocaleDateString(locale(), range > 90 ? { month: 'short' } : { day: '2-digit', month: 'short' })}</span>
        })}
      </div>
      {rows.map((e, i) => (
        <div
          key={i}
          className="tl-row"
          onMouseEnter={() => setTip(`${transitHeadline(e.transit, e.natal, e.type.key)} — ${t('exato em {date}', { date: e.exact.toLocaleDateString(locale()) })}`)}
          onMouseLeave={() => setTip('')}
        >
          <span className="tl-label">
            <span style={{ color: POINTS[e.transit].color }}>{POINTS[e.transit].glyph}</span>
            <span style={{ color: e.type.color }}>{e.type.glyph}</span>
            <span style={{ color: POINTS[e.natal].color }}>{POINTS[e.natal].glyph}</span>
          </span>
          <span className="tl-track">
            <span className="tl-bar" style={{ left: `${pct(e.start)}%`, width: `${Math.max(0.8, pct(e.end) - pct(e.start))}%`, background: `linear-gradient(90deg, transparent, ${e.type.color}, transparent)` }} />
            <span className="tl-exact" style={{ left: `${pct(e.exact)}%`, background: e.type.color }} />
          </span>
        </div>
      ))}
      <p className="aspect-hover">{tip || (rows.length ? t('As barras mostram o período ativo de cada trânsito; o ponto marca o dia exato.') : '')}</p>
    </div>
  )
}

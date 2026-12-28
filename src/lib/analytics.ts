import { supabase } from './supabase'
import { STAGING } from './platform'

/**
 * Anonymous usage counting: a random id per device (no personal data), one "visita" per
 * device per day, plus charts created and images shared. Read only by the owner (app_stats).
 */
export type EventKind = 'visita' | 'mapa' | 'compartilhar'

const VISITOR = 'mapa-astral:visitante'
const LAST_DAY = 'mapa-astral:visita-dia'
/** Last channel that brought this device (link tag or another site), kept for 30 days to credit purchases. */
const CHANNEL = 'cosmic-sky:canal'
const CHANNEL_DAYS = 30

function rememberChannel(source: string) {
  try { localStorage.setItem(CHANNEL, JSON.stringify({ source, at: Date.now() })) } catch { /* storage blocked */ }
}

/** The channel to credit a purchase to: the last tagged link or site within 30 days, else "direto". */
export function attributionSource(): string {
  try {
    const saved = JSON.parse(localStorage.getItem(CHANNEL) ?? 'null') as { source?: string; at?: number } | null
    if (saved?.source && saved.at && Date.now() - saved.at < CHANNEL_DAYS * 86400000) return saved.source.slice(0, 60)
  } catch { /* ignore */ }
  return 'direto'
}

function visitorId(): string {
  try {
    let id = localStorage.getItem(VISITOR)
    if (!id) {
      id = crypto.randomUUID().replace(/-/g, '')
      localStorage.setItem(VISITOR, id)
    }
    return id
  } catch {
    return 'anonimo-sem-armazenamento'
  }
}

export function track(kind: EventKind, source?: string) {
  if (!supabase || STAGING) return
  supabase.from('app_events').insert({ kind, visitor: visitorId(), source: source?.slice(0, 60) ?? null }).then(() => {}, () => {})
}

const NOT_CHANNELS = /(^|\.)(stripe\.com|mercadopago\.com(\.br)?|mercadolivre\.com(\.br)?|mercadolibre\.com|accounts\.google\.com|supabase\.co|cosmicsky\.app|github\.io)$/

/** Where this visit came from: a tagged link (?ref=… or ?utm_source=…), another site, or typed directly. */
function visitSource(): string {
  const url = new URL(window.location.href)
  const ref = url.searchParams.get('ref') ?? url.searchParams.get('utm_source')
  if (ref) {
    const campaign = url.searchParams.get('utm_campaign')
    for (const k of ['ref', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) url.searchParams.delete(k)
    window.history.replaceState(null, '', url.pathname + url.search + url.hash)
    const source = (campaign ? `${ref} · ${campaign}` : ref).toLowerCase()
    rememberChannel(source)
    return source
  }
  try {
    // Opened from the Google Play app.
    if (document.referrer.startsWith('android-app://')) return 'app-play'
    const host = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, '') : ''
    // Coming back from payment or login is not a new channel (and must not replace the real one).
    if (host && NOT_CHANNELS.test(host)) return 'direto'
    if (host && host !== window.location.hostname) {
      for (const [re, name] of [[/instagram/, 'instagram'], [/whatsapp|wa\.me/, 'whatsapp'], [/facebook|fb\./, 'facebook']] as const) {
        if (re.test(host)) { rememberChannel(name); return name }
      }
      const source = /google\./.test(host) ? 'google' : host
      rememberChannel(source)
      return source
    }
  } catch { /* ignore */ }
  return 'direto'
}

/** Counts one visit per device per day. */
export function trackVisit() {
  const source = visitSource()
  const today = new Date().toISOString().slice(0, 10)
  try {
    if (localStorage.getItem(LAST_DAY) === today) return
    localStorage.setItem(LAST_DAY, today)
  } catch { /* count anyway */ }
  track('visita', source)
}

export interface DayStat { day: string; visitantes: number; mapas: number; compartilhamentos: number }
export interface AppStats {
  daily: DayStat[]
  totals: { visitantes: number; visitas: number; mapas: number; compartilhamentos: number; contas: number }
  sources: { origem: string; visitas: number }[]
  /** Approved purchases per channel (present once migration 0004 has been run). */
  sales?: { origem: string; vendas: number; brl: number; usd: number }[]
}

export async function fetchStats(days = 30): Promise<AppStats> {
  if (!supabase) throw new Error('Supabase não configurado.')
  const { data, error } = await supabase.rpc('app_stats', { p_days: days })
  if (error) throw error
  return data as AppStats
}

/**
 * True inside the Google Play app (Trusted Web Activity). Play only allows its own billing for
 * digital content sold in the app, so purchases are hidden there; the website keeps selling.
 * The app is recognised by its android-app:// referrer on the first load, remembered for the
 * session (in-app navigation loses the referrer). `?playapp=1` simulates it in a browser.
 */
const KEY = 'cosmic-sky:play-app'

function detect(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false
  try {
    const forced = new URLSearchParams(window.location.search).get('playapp')
    if (forced === '0') sessionStorage.removeItem(KEY)
    else if (forced === '1' || document.referrer.startsWith('android-app://')) sessionStorage.setItem(KEY, '1')
    return sessionStorage.getItem(KEY) === '1'
  } catch {
    return document.referrer.startsWith('android-app://')
  }
}

export const IN_PLAY_APP = detect()

/** Test copy of the site (Cloudflare preview of a branch): not counted in the stats, marked on screen. */
export const STAGING = typeof window !== 'undefined' && (window.location.hostname.endsWith('.workers.dev') || window.location.hostname.startsWith('teste.'))

/** The test copy (Cloudflare preview of the working branch) and the official site. */
export const STAGING_URL = 'https://ccr-3d325bfd-3dmxo7-mapa-astral.raalquimianatural.workers.dev/'
export const OFFICIAL_URL = 'https://cosmicsky.app/'

/** Switches between the official site and the test copy, keeping the current page (and the Play app mode). */
export function switchSite(toTest: boolean) {
  const base = toTest ? STAGING_URL : OFFICIAL_URL
  window.location.href = `${base}${IN_PLAY_APP ? '?playapp=1' : ''}${window.location.hash}`
}

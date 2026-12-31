import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/** Accepts the project URL even if pasted with a trailing path such as `/rest/v1/`. */
export function normalizeSupabaseUrl(raw: string | undefined): string | undefined {
  const v = raw?.trim()
  if (!v) return undefined
  try {
    return new globalThis.URL(v).origin
  } catch {
    return undefined
  }
}

// The test copy (Cloudflare branch preview, *.workers.dev) is built without the dashboard's build
// variables, so it falls back to the project's public URL and publishable key (both are public:
// they ship in the site's JavaScript anyway). The official builds always use their variables.
const PREVIEW_HOST = typeof window !== 'undefined' && window.location.hostname.endsWith('-mapa-astral.raalquimianatural.workers.dev')
const PUBLIC_URL = 'https://hnjyehszrjsqragdwmmu.supabase.co'
const PUBLIC_KEY = 'sb_publishable_Of-mmKB7Vd-PyP94WyQBqg_W_3GmxfC'

const URL = normalizeSupabaseUrl(import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? (PREVIEW_HOST ? PUBLIC_URL : undefined)
const ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || (PREVIEW_HOST ? PUBLIC_KEY : undefined)

/** Login and sync are enabled only when the Supabase project is configured at build time. */
export const authConfigured = !!URL && !!ANON_KEY

/** Project URL and public key, for direct calls to Edge Functions (streaming). */
export const supabaseUrl = URL
export const supabaseAnonKey = ANON_KEY

export const supabase: SupabaseClient | null = authConfigured
  ? createClient(URL!, ANON_KEY!, {
      auth: {
        // PKCE returns `?code=` in the query string, which doesn't clash with the app's #/hash routes.
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null

/** Where OAuth / e-mail links return to: the app root, without the hash route. */
export const redirectUrl = () => window.location.origin + window.location.pathname

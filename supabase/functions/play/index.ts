// POST /functions/v1/play — confirms a Google Play purchase made inside the Play app.
// Body: { product, purchaseToken, scope, label, source }. Checks the token with the Google Play
// Developer API (service account in the GOOGLE_PLAY_SERVICE_ACCOUNT secret, JSON), records the
// purchase once per Play order, grants access and consumes it so the product can be bought again.
import { grantKeys, isProductKey, priceOf, type Scope } from '../_shared/rules.ts'
import { adminClient, approvePurchase, corsHeaders, json, requestUser } from '../_shared/server.ts'

const PACKAGE = Deno.env.get('PLAY_PACKAGE_NAME') ?? 'com.cosmicsky.astrology'
const API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE}/purchases/products`

interface ServiceAccount { client_email: string; private_key: string; token_uri?: string }

const b64url = (data: ArrayBuffer | string) => {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

let cached: { token: string; until: number } | null = null

/** OAuth access token for the Play Developer API, from the service account key (JWT bearer flow). */
async function googleToken(): Promise<string> {
  if (cached && cached.until > Date.now() + 60_000) return cached.token
  const sa = JSON.parse(Deno.env.get('GOOGLE_PLAY_SERVICE_ACCOUNT') ?? '{}') as ServiceAccount
  if (!sa.client_email || !sa.private_key) throw new Error('GOOGLE_PLAY_SERVICE_ACCOUNT ausente')
  const tokenUri = sa.token_uri ?? 'https://oauth2.googleapis.com/token'
  const now = Math.floor(Date.now() / 1000)
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher', aud: tokenUri, iat: now, exp: now + 3600,
  }))}`
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0))
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned))
  const res = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64url(sig)}` }),
  })
  const data = await res.json() as { access_token?: string; expires_in?: number }
  if (!res.ok || !data.access_token) throw new Error(`Google OAuth ${res.status}`)
  cached = { token: data.access_token, until: Date.now() + (data.expires_in ?? 3600) * 1000 }
  return data.access_token
}

interface ProductPurchase {
  purchaseState?: number // 0 purchased, 1 canceled, 2 pending
  consumptionState?: number // 0 yet to be consumed, 1 consumed
  orderId?: string
  regionCode?: string
  purchaseType?: number // 0 test (license testers), 1 promo code, 2 rewarded
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders })
  if (req.method !== 'POST') return json({ status: 'error', error: 'method' }, 405)

  const admin = adminClient()
  const user = await requestUser(req, admin)
  if (!user) return json({ status: 'error', error: 'login' }, 401)

  let body: { product?: string; purchaseToken?: string; scope?: Scope; label?: string; source?: string }
  try { body = await req.json() } catch { return json({ status: 'invalid' }, 400) }
  const sku = String(body.product ?? '')
  const token = String(body.purchaseToken ?? '')
  if (!isProductKey(sku) || !token || token.length > 1000) return json({ status: 'invalid' }, 400)

  let auth: string
  let purchase: ProductPurchase
  try {
    auth = await googleToken()
    const res = await fetch(`${API}/${sku}/tokens/${encodeURIComponent(token)}`, { headers: { authorization: `Bearer ${auth}` } })
    if (res.status === 400 || res.status === 404 || res.status === 410) return json({ status: 'invalid' })
    if (!res.ok) return json({ status: 'error', error: `Google ${res.status}` }, 502)
    purchase = await res.json() as ProductPurchase
  } catch (e) {
    return json({ status: 'error', error: e instanceof Error ? e.message : String(e) }, 502)
  }
  if (purchase.purchaseState === 1) return json({ status: 'invalid' })

  // One row per Play order (test purchases may come without an order id: use the token's hash).
  // Orders outside Brazil are counted in dollars in the panel.
  const brazil = purchase.regionCode === 'BR'
  const orderId = purchase.orderId ?? `t-${b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))).slice(0, 40)}`
  const ref = `${brazil ? 'play' : 'play-usd'}:${orderId}`
  let { data: row } = await admin.from('purchases').select('id, user_id, product, status').eq('mp_payment_id', ref).maybeSingle()
  if (row && row.user_id !== user.id) return json({ status: 'invalid' })

  if (!row) {
    const grants = grantKeys(sku, body.scope ?? {})
    // A single service needs to know which chart it is for; without it, leave the order alone
    // (Play refunds purchases that are never confirmed).
    if (!grants) return json({ status: 'invalid', error: 'scope' })
    const label = typeof body.label === 'string' ? body.label.slice(0, 80) : null
    const source = typeof body.source === 'string' && body.source.trim() ? body.source.trim().toLowerCase().slice(0, 60) : 'direto'
    // Test purchases (license testers' test card) unlock access but are not sales: amount 0 keeps them out of the panel.
    const amount = purchase.purchaseType === 0 ? 0 : priceOf(sku, brazil ? 'BRL' : 'USD')
    const base = { user_id: user.id, product: sku, label, grants, amount, mp_payment_id: ref }
    let ins = await admin.from('purchases').insert({ ...base, source }).select('id, user_id, product, status').single()
    if (ins.error) ins = await admin.from('purchases').insert(base).select('id, user_id, product, status').single()
    if (ins.error) {
      // Another request for the same order got there first.
      const again = await admin.from('purchases').select('id, user_id, product, status').eq('mp_payment_id', ref).maybeSingle()
      if (!again.data || again.data.user_id !== user.id) return json({ status: 'error', error: 'db' }, 500)
      row = again.data
    } else {
      row = ins.data
    }
  }

  if (purchase.purchaseState === 2) return json({ status: 'pending' })

  if (row.status !== 'approved') await approvePurchase(admin, { id: row.id, user_id: row.user_id, product: row.product }, ref)

  if (purchase.consumptionState !== 1) {
    // Consuming also acknowledges the purchase; a failure here is retried on the next restore.
    await fetch(`${API}/${sku}/tokens/${encodeURIComponent(token)}:consume`, { method: 'POST', headers: { authorization: `Bearer ${auth}` } }).catch(() => {})
  }
  return json({ status: 'approved' })
})

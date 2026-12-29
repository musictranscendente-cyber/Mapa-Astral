// Creates or updates the 14 one-time products in Google Play (same ids, names and prices as the site).
// Run by .github/workflows/play-products.yml with the GOOGLE_PLAY_SERVICE_ACCOUNT secret.
// Usage: node --experimental-strip-types scripts/play-products.mts
import { createSign } from 'node:crypto'
import { PRODUCTS } from '../src/billing/rules.ts'
import { EN } from '../src/i18n/en.ts'
import { ES } from '../src/i18n/es.ts'

const PACKAGE = process.env.PLAY_PACKAGE_NAME ?? 'com.cosmicsky.astrology'
const BASE = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE}`

async function token(): Promise<string> {
  const sa = JSON.parse(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT ?? '{}') as { client_email?: string; private_key?: string }
  if (!sa.client_email || !sa.private_key) throw new Error('Secret GOOGLE_PLAY_SERVICE_ACCOUNT ausente ou inválido.')
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`
  const sig = createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url')
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  })
  const data = await res.json() as { access_token?: string; error_description?: string }
  if (!data.access_token) throw new Error(`Login da conta de serviço falhou: ${res.status} ${data.error_description ?? ''}`)
  console.log(`Conta de serviço: ${sa.client_email}`)
  return data.access_token
}

const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`)
interface Money { currencyCode: string; units?: string; nanos?: number }
const money = (v: number, currencyCode: string): Money => ({ currencyCode, units: String(Math.trunc(v)), nanos: Math.round((v - Math.trunc(v)) * 100) * 10_000_000 })
const FALLBACK_REGIONS_VERSION = process.env.PLAY_REGIONS_VERSION ?? '2022/02'

async function api(auth: string, method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: any; text: string }> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let data: any = null
  try { data = JSON.parse(text) } catch { /* not json */ }
  return { ok: res.ok, status: res.status, data, text }
}

async function main() {
  const auth = await token()
  let failed = 0
  for (const p of Object.values(PRODUCTS)) {
    // Prices: the dollar price converted by Google for every country, with Brazil in reais as on the site.
    const conv = await api(auth, 'POST', '/pricing:convertRegionPrices', { price: money(p.priceUSD, 'USD') })
    if (!conv.ok) { failed++; console.log(`✗ ${p.key}: conversão de preços ${conv.status} ${conv.text.slice(0, 400)}`); continue }
    const regional = Object.values(conv.data.convertedRegionPrices ?? {}) as { regionCode: string; price: Money }[]
    const configs = regional.map((r) => ({
      regionCode: r.regionCode,
      availability: 'AVAILABLE',
      price: r.regionCode === 'BR' ? money(p.price, 'BRL') : r.regionCode === 'US' ? money(p.priceUSD, 'USD') : r.price,
    }))
    const other = conv.data.convertedOtherRegionsPrice ?? {}
    // Use the same country table Google used for the conversion (currencies change, e.g. Bulgaria → euro).
    const REGIONS_VERSION: string = conv.data.regionVersion?.version ?? FALLBACK_REGIONS_VERSION

    const extra = p.plan ? [' Sem renovação automática.', ' No automatic renewal.', ' Sin renovación automática.'] : ['', '', '']
    const listing = (languageCode: string, title: string, description: string) => ({ languageCode, title: cut(title, 55), description: cut(description, 200) })
    const product = {
      packageName: PACKAGE,
      productId: p.key,
      listings: [
        listing('pt-BR', p.name, p.description + extra[0]),
        listing('en-US', EN[p.name] ?? p.name, (EN[p.description] ?? p.description) + extra[1]),
        listing('es-419', ES[p.name] ?? p.name, (ES[p.description] ?? p.description) + extra[2]),
      ],
      purchaseOptions: [{
        purchaseOptionId: 'compra',
        buyOption: { legacyCompatible: true, multiQuantityEnabled: false },
        regionalPricingAndAvailabilityConfigs: configs,
        newRegionsConfig: { usdPrice: other.usdPrice ?? money(p.priceUSD, 'USD'), eurPrice: other.eurPrice, availability: 'AVAILABLE' },
      }],
      regionsVersion: { version: REGIONS_VERSION },
    }
    const q = `allowMissing=true&updateMask=listings,purchaseOptions&regionsVersion.version=${encodeURIComponent(REGIONS_VERSION)}`
    const put = await api(auth, 'PATCH', `/onetimeproducts/${p.key}?${q}`, product)
    if (!put.ok) { failed++; console.log(`✗ ${p.key}: ${put.status} ${put.text.slice(0, 800)}`); continue }

    const activation = { requests: [{ activatePurchaseOptionRequest: { packageName: PACKAGE, productId: p.key, purchaseOptionId: 'compra' } }] }
    let act = await api(auth, 'POST', `/oneTimeProducts/${p.key}/purchaseOptions:batchUpdateStates`, activation)
    if (act.status === 404) act = await api(auth, 'POST', `/onetimeproducts/${p.key}/purchaseOptions:batchUpdateStates`, activation)
    if (!act.ok && !/already active|ACTIVE/i.test(act.text)) { failed++; console.log(`✗ ${p.key} (ativar): ${act.status} ${act.text.slice(0, 600)}`); continue }
    console.log(`✓ ${p.key} — ${p.name} — R$ ${p.price.toFixed(2)} / US$ ${p.priceUSD} (${configs.length} países, tabela ${REGIONS_VERSION})`)
  }
  if (failed) { console.log(`\n${failed} produto(s) com erro.`); process.exit(1) }
  console.log('\nTodos os produtos estão criados e ativos.')
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1) })

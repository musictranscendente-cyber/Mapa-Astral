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

const micros = (v: number) => String(Math.round(v * 1_000_000))
const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`)

async function main() {
  const auth = await token()
  let defaultLanguage = process.env.PLAY_DEFAULT_LANGUAGE ?? 'pt-BR'
  let failed = 0
  for (const p of Object.values(PRODUCTS)) {
    const extra = p.plan ? ' Sem renovação automática.' : ''
    const extraEn = p.plan ? ' No automatic renewal.' : ''
    const extraEs = p.plan ? ' Sin renovación automática.' : ''
    const listing = (title: string, description: string) => ({ title: cut(title, 55), description: cut(description, 200) })
    const body = () => ({
      packageName: PACKAGE,
      sku: p.key,
      status: 'active',
      purchaseType: 'managedUser',
      defaultLanguage,
      defaultPrice: { priceMicros: micros(p.price), currency: 'BRL' },
      prices: { BR: { priceMicros: micros(p.price), currency: 'BRL' }, US: { priceMicros: micros(p.priceUSD), currency: 'USD' } },
      listings: {
        'pt-BR': listing(p.name, p.description + extra),
        'en-US': listing(EN[p.name] ?? p.name, (EN[p.description] ?? p.description) + extraEn),
        'es-419': listing(ES[p.name] ?? p.name, (ES[p.description] ?? p.description) + extraEs),
      },
    })
    const put = () => fetch(`${BASE}/inappproducts/${p.key}?allowMissing=true&autoConvertMissingPrices=true`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' },
      body: JSON.stringify(body()),
    })
    let res = await put()
    let text = await res.text()
    // The app's default language in Play decides which listing is required first.
    const lang = /default language[^.]*?([a-z]{2}(-[A-Z0-9]{2,3})?)/i.exec(text)
    if (!res.ok && lang && lang[1] !== defaultLanguage) {
      defaultLanguage = lang[1]
      res = await put()
      text = await res.text()
    }
    if (res.ok) console.log(`✓ ${p.key} — ${p.name} — R$ ${p.price.toFixed(2)} / US$ ${p.priceUSD}`)
    else { failed++; console.log(`✗ ${p.key}: ${res.status} ${text.slice(0, 600)}`) }
  }
  if (failed) { console.log(`\n${failed} produto(s) com erro.`); process.exit(1) }
  console.log('\nTodos os produtos estão criados e ativos.')
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1) })

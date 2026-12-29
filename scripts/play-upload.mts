// Uploads an .aab to Google Play and releases it on a track (default: alpha = closed test).
// Usage: node --experimental-strip-types scripts/play-upload.mts <file.aab> <track> <versionName>
import { createSign } from 'node:crypto'
import { readFileSync } from 'node:fs'

const PACKAGE = process.env.PLAY_PACKAGE_NAME ?? 'com.cosmicsky.astrology'
const API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE}`
const UPLOAD = `https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${PACKAGE}`
const [file, track = 'alpha', versionName = ''] = process.argv.slice(2)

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
  const data = await res.json() as { access_token?: string }
  if (!data.access_token) throw new Error(`Login da conta de serviço falhou: ${res.status}`)
  return data.access_token
}

async function call(auth: string, method: string, url: string, body?: BodyInit, type = 'application/json') {
  const res = await fetch(url, { method, headers: { authorization: `Bearer ${auth}`, 'content-type': type }, body })
  const text = await res.text()
  if (!res.ok) throw new Error(`${method} ${url.replace(/^.*applications\//, '')}: ${res.status} ${text.slice(0, 800)}`)
  return text ? JSON.parse(text) : {}
}

async function main() {
  if (!file) throw new Error('Informe o arquivo .aab')
  const auth = await token()
  const edit = await call(auth, 'POST', `${API}/edits`, '{}')
  console.log(`Edição ${edit.id} aberta.`)
  const bundle = await call(auth, 'POST', `${UPLOAD}/edits/${edit.id}/bundles?uploadType=media`, readFileSync(file), 'application/octet-stream')
  console.log(`AAB enviado: versionCode ${bundle.versionCode}.`)
  const notes = [
    { language: 'pt-BR', text: 'Planos e análises completas agora podem ser comprados direto no app, pelo Google Play.' },
    { language: 'en-US', text: 'Plans and full analyses can now be bought right in the app, through Google Play.' },
    { language: 'es-419', text: 'Los planes y análisis completos ahora se pueden comprar en la app, con Google Play.' },
  ]
  await call(auth, 'PUT', `${API}/edits/${edit.id}/tracks/${track}`, JSON.stringify({
    track,
    releases: [{ name: versionName || String(bundle.versionCode), versionCodes: [String(bundle.versionCode)], status: 'completed', releaseNotes: notes }],
  }))
  await call(auth, 'POST', `${API}/edits/${edit.id}:commit`)
  console.log(`Versão ${versionName} (${bundle.versionCode}) publicada na faixa "${track}".`)
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1) })

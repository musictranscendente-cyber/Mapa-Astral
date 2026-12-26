/**
 * Google Play Billing inside the Play app (Trusted Web Activity), through the Digital Goods API
 * and the Payment Request API. Play only allows its own billing for digital content sold in the
 * app; the website keeps Mercado Pago and Stripe. Each product's Play id is its ProductKey.
 * Every purchase is checked by the `play` Edge Function with Google before access is granted.
 */
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { IN_PLAY_APP } from '../lib/platform'
import { attributionSource } from '../lib/analytics'
import { locale, t } from '../i18n'
import { PRODUCTS, isProductKey, type ProductKey, type Scope } from './rules'

const PLAY_BILLING = 'https://play.google.com/billing'

interface ItemDetails { itemId: string; price: { currency: string; value: string } }
interface PurchaseDetails { itemId: string; purchaseToken: string }
interface DigitalGoodsService {
  getDetails(itemIds: string[]): Promise<ItemDetails[]>
  listPurchases(): Promise<PurchaseDetails[]>
  consume(purchaseToken: string): Promise<void>
}
type WithGoods = Window & { getDigitalGoodsService?: (method: string) => Promise<DigitalGoodsService> }

/** The Play app was built with Play Billing (older builds without it keep purchases hidden). */
export const PLAY_BILLING_READY = IN_PLAY_APP && typeof window !== 'undefined' && 'getDigitalGoodsService' in window && 'PaymentRequest' in window

let service: Promise<DigitalGoodsService | null> | null = null
function playService(): Promise<DigitalGoodsService | null> {
  if (!PLAY_BILLING_READY) return Promise.resolve(null)
  service ??= (window as WithGoods).getDigitalGoodsService!(PLAY_BILLING).catch(() => null)
  return service
}

/** Prices from Play, in the buyer's currency (formatted), by product. */
let prices: Promise<Map<ProductKey, string>> | null = null
function loadPrices(): Promise<Map<ProductKey, string>> {
  prices ??= playService().then(async (s) => {
    const out = new Map<ProductKey, string>()
    if (!s) return out
    const items = await s.getDetails(Object.keys(PRODUCTS)).catch(() => [] as ItemDetails[])
    for (const it of items) {
      if (!isProductKey(it.itemId)) continue
      const value = Number(it.price.value)
      out.set(it.itemId, Number.isFinite(value)
        ? value.toLocaleString(locale(), { style: 'currency', currency: it.price.currency })
        : `${it.price.currency} ${it.price.value}`)
    }
    return out
  })
  return prices
}

/** Play prices for the app; null outside it (or before they load). */
export function usePlayPrices(): Map<ProductKey, string> | null {
  const [map, setMap] = useState<Map<ProductKey, string> | null>(null)
  useEffect(() => {
    if (!PLAY_BILLING_READY) return
    let alive = true
    loadPrices().then((m) => { if (alive) setMap(m) })
    return () => { alive = false }
  }, [])
  return map
}

// What each purchase was for, kept until the server confirms it (Play only knows the product id).
const INTENTS = 'cosmic-sky:play-intents'
type Intent = { scope: Scope; label: string }
function readIntents(): Record<string, Intent> {
  try { return JSON.parse(localStorage.getItem(INTENTS) ?? '{}') as Record<string, Intent> } catch { return {} }
}
function writeIntent(product: string, intent: Intent | null) {
  try {
    const all = readIntents()
    if (intent) all[product] = intent
    else delete all[product]
    localStorage.setItem(INTENTS, JSON.stringify(all))
  } catch { /* storage blocked */ }
}

type VerifyResult = { status: 'approved' | 'pending' | 'invalid' | 'error'; error?: string }

async function verify(product: string, purchaseToken: string, intent: Intent | undefined): Promise<VerifyResult> {
  if (!supabase) return { status: 'error' }
  const { data, error } = await supabase.functions.invoke<VerifyResult>('play', {
    body: { product, purchaseToken, scope: intent?.scope ?? {}, label: intent?.label ?? '', source: attributionSource() },
  })
  return error || !data ? { status: 'error' } : data
}

/** Opens the Play purchase sheet and waits for the server to confirm. Throws with a friendly message. */
export async function playBuy(product: ProductKey, scope: Scope = {}, label = ''): Promise<'approved' | 'pending'> {
  if (!PLAY_BILLING_READY) throw new Error(t('As compras não estão disponíveis no app.'))
  const intent = { scope, label: label.slice(0, 80) }
  writeIntent(product, intent)
  const request = new PaymentRequest(
    [{ supportedMethods: PLAY_BILLING, data: { sku: product } }],
    { total: { label: 'Total', amount: { currency: 'USD', value: '0' } } },
  )
  let response: PaymentResponse
  try {
    response = await request.show()
  } catch {
    writeIntent(product, null)
    throw new Error(t('Compra cancelada.'))
  }
  const token = (response.details as { purchaseToken?: string } | undefined)?.purchaseToken ?? ''
  const result = token ? await verify(product, token, intent) : { status: 'error' as const }
  await response.complete(result.status === 'approved' || result.status === 'pending' ? 'success' : 'fail').catch(() => {})
  if (result.status === 'approved' || result.status === 'pending') {
    if (result.status === 'approved') writeIntent(product, null)
    return result.status
  }
  throw new Error(t('Não foi possível confirmar a compra agora. Se foi cobrada, ela é liberada automaticamente ao abrir o app de novo.'))
}

/** Confirms purchases Play still holds (pending payments, or a confirmation that didn't arrive). */
export async function restorePlayPurchases(): Promise<boolean> {
  const s = await playService()
  if (!s) return false
  const held = await s.listPurchases().catch(() => [] as PurchaseDetails[])
  let any = false
  const intents = readIntents()
  for (const p of held) {
    const r = await verify(p.itemId, p.purchaseToken, intents[p.itemId])
    if (r.status === 'approved') { writeIntent(p.itemId, null); any = true }
  }
  return any
}

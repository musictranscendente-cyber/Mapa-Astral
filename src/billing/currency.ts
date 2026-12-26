import { getLang, inBrazil } from '../i18n'
import type { Currency } from './rules'

/**
 * Each visitor sees a single currency, never both side by side:
 * the app in Portuguese on a device in Brazil pays in reais through Mercado Pago (Pix, card,
 * boleto); every other combination pays in dollars through Stripe.
 */
export const getCurrency = (): Currency => (getLang() === 'pt' && inBrazil() ? 'BRL' : 'USD')

/** The language picker remounts the app, so a plain read stays in sync. */
export const useCurrency = getCurrency

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { BILLING, fetchAccess, startCheckout } from './api'
import { PLAY_BILLING_READY, playBuy, restorePlayPurchases } from './play'
import { t } from '../i18n'
import type { Offer } from './context'
import { AccessContext, OPEN, type Access } from './context'
import { EMPTY_ACCESS, PROFILE_LIMIT, activePlan, analysisAllowance, unlocked, type AccessData } from './rules'
import { simAccess, simBuy, simRecordUse, useHasFullAccess, useIsOwner, useSim } from './sim'

export function AccessProvider({ userId, email, children }: { userId: string | null; email: string | null; children: ReactNode }) {
  const owner = useIsOwner(email)
  const unlimited = useHasFullAccess(email)
  const sim = useSim()
  // Tagged with the account it was loaded for, so a different account never sees stale data.
  const [state, setState] = useState<{ uid: string | null; data: AccessData }>({ uid: null, data: EMPTY_ACCESS })
  const data = state.uid === userId ? state.data : EMPTY_ACCESS

  const refresh = useCallback(async () => {
    if (!BILLING || !userId) return
    try {
      setState({ uid: userId, data: await fetchAccess(userId) })
    } catch {
      /* keep what we had; the next refresh will retry */
    }
  }, [userId])

  useEffect(() => {
    if (!BILLING || !userId) return
    let cancelled = false
    fetchAccess(userId).then(
      (d) => { if (!cancelled) setState({ uid: userId, data: d }) },
      () => { if (!cancelled) setState({ uid: userId, data: EMPTY_ACCESS }) }, // offline: free until the next refresh
    )
    return () => { cancelled = true }
  }, [userId])

  // In the Play app, confirm purchases Play still holds (pending payments, lost confirmations).
  useEffect(() => {
    if (!BILLING || !userId || !PLAY_BILLING_READY) return
    restorePlayPurchases().then((any) => { if (any) refresh() }, () => {})
  }, [userId, refresh])

  const value = useMemo<Access>(() => {
    if (owner && sim.on) {
      const d = simAccess(sim)
      const plan = activePlan(d)
      const logged = sim.loggedIn
      return {
        enabled: true,
        loggedIn: logged,
        loading: false,
        plan,
        data: d,
        full: (key) => logged && unlocked(d, key),
        allowance: (key) => (logged ? analysisAllowance(d, key) : { ok: false }),
        profileLimit: !logged ? PROFILE_LIMIT.anon : plan ? PROFILE_LIMIT[plan] : PROFILE_LIMIT.free,
        refresh: async () => {},
        buy: async (offer) => (typeof offer === 'string' ? simBuy(offer, {}, '') : simBuy(offer.product, offer.scope, offer.label)),
        owner,
        simulated: true,
        recordUse: simRecordUse,
      }
    }
    if (!BILLING) return { ...OPEN, owner }
    const plan = activePlan(data)
    return {
      enabled: true,
      loggedIn: !!userId,
      loading: !!userId && state.uid !== userId,
      plan,
      data,
      // the owner and the Play review account see everything and generates analyses freely (the server agrees)
      full: (key) => unlimited || (!!userId && unlocked(data, key)),
      allowance: (key) => (unlimited ? { ok: true } : userId ? analysisAllowance(data, key) : { ok: false }),
      profileLimit: unlimited ? Infinity : !userId ? PROFILE_LIMIT.anon : plan ? PROFILE_LIMIT[plan] : PROFILE_LIMIT.free,
      refresh,
      buy: (offer) => (PLAY_BILLING_READY ? buyOnPlay(offer, refresh) : typeof offer === 'string' ? startCheckout(offer) : startCheckout(offer.product, offer.scope, offer.label)),
      owner,
      simulated: false,
      recordUse: () => {},
    }
  }, [data, userId, refresh, state.uid, owner, unlimited, sim])

  return <AccessContext.Provider value={value}>{children}</AccessContext.Provider>
}

/** Google Play purchase inside the Play app: resolves once access is granted. */
async function buyOnPlay(offer: Offer | Parameters<typeof playBuy>[0], refresh: () => Promise<void>) {
  const o = typeof offer === 'string' ? { product: offer, scope: {}, label: '' } : offer
  const status = await playBuy(o.product, o.scope, o.label)
  await refresh()
  if (status === 'pending') throw new Error(t('Pagamento em processamento. Assim que for confirmado, o acesso é liberado automaticamente.'))
}

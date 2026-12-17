// When each holding can be turned into cash. Pure rules, so they're easy to test.
//
//   anytime   savings, liquid funds, stocks, ETFs, regular mutual funds
//   locked    ELSS (3 years per instalment), tax-saver FDs, anything with "Locked until"
//   maturity  FDs / RDs (early exit with a penalty), Sovereign Gold Bonds (early from year 5)
//   sell      real estate and the like: no redemption date, you have to sell it
import type { Asset } from '../types'
import type { FundHistory } from './orders'

export type RedeemStatus = 'anytime' | 'partly' | 'locked' | 'maturity' | 'sell'

export interface Redeem {
  status: RedeemStatus
  /** The date the whole holding becomes redeemable (no lock, no penalty), when known. */
  date?: string
  /** Short label for lists, e.g. "Locked till 14 Mar 2028". */
  label: string
  /** One line of detail, e.g. how early exit works. */
  note?: string
  /** For a partly unlocked holding: the part (₹) that can be redeemed today. */
  nowValue?: number
}

export const isElss = (a: Pick<Asset, 'type' | 'name'>) => a.type === 'equity_mf' && /\belss\b|tax ?saver/i.test(a.name)
const isTaxSaverFd = (a: Pick<Asset, 'type' | 'name'>) => a.type === 'fd' && /tax ?sav/i.test(a.name)

/** ISO date + whole years: "2024-03-14" + 3 → "2027-03-14" (29 Feb → 28 Feb). */
export function addYears(iso: string, years: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const day = Math.min(d, new Date(Date.UTC(y + years, m, 0)).getUTCDate())
  return `${y + years}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export const longDate = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })

/** Maturity year from an SGB's exchange name: "2.50%GOLDBONDS2031SR-IV" → 2031, "SGBAUG28" → 2028. */
export function sgbMaturityYear(name: string): number | null {
  const n = name.toUpperCase()
  const full = n.match(/GOLD ?BONDS? ?(20\d{2})/)
  if (full) return Number(full[1])
  const short = n.match(/^SGB[A-Z]{3}(\d{2})/)
  return short ? 2000 + Number(short[1]) : null
}

const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN')

export function redeemability(a: Asset, today: string, hist?: FundHistory): Redeem {
  const t = a.type

  // With order history the exact lots are known.
  if (hist && isElss(a)) {
    const unlock = hist.lots.map(l => ({ ...l, at: addYears(l.date, 3) }))
    const free = unlock.filter(l => l.at <= today).reduce((x, l) => x + l.units, 0)
    const perUnit = hist.units ? a.value / hist.units : 0
    const last = unlock.reduce((m, l) => (l.at > m ? l.at : m), '')
    const next = unlock.filter(l => l.at > today).reduce((m, l) => (!m || l.at < m ? l.at : m), '')
    const note = `From your order history: ${hist.lots.length} purchase${hist.lots.length === 1 ? '' : 's'} still held, each locked for 3 years.`
    if (!next) return { status: 'anytime', label: 'Unlocked', note: 'Every ELSS purchase you still hold is past the 3-year lock-in.' }
    if (free > 1e-6) return { status: 'partly', date: last, nowValue: free * perUnit, label: `${inr(free * perUnit)} redeemable now · ${next === last ? `rest on ${longDate(last)}` : `next ${longDate(next)} · all by ${longDate(last)}`}`, note }
    return { status: 'locked', date: last, label: next === last ? `Locked till ${longDate(last)}` : `Locked · first unlocks ${longDate(next)} · all by ${longDate(last)}`, note }
  }

  // A lock the user set by hand wins over the type's usual rule.
  if (a.lockedUntil && a.lockedUntil > today && !isElss(a)) {
    return { status: 'locked', date: a.lockedUntil, label: `Locked till ${longDate(a.lockedUntil)}` }
  }

  if (isElss(a)) {
    const note = 'ELSS: each purchase is locked for 3 years from the day it was bought.'
    if (!a.lastBuy) return { status: 'locked', label: 'ELSS lock-in: add purchase dates', note }
    const full = addYears(a.lastBuy, 3)
    if (full <= today) return { status: 'anytime', label: 'Unlocked', note: 'All ELSS units are past the 3-year lock-in.' }
    const first = a.firstBuy ? addYears(a.firstBuy, 3) : null
    if (first && first <= today) return { status: 'partly', date: full, label: `Partly unlocked · all by ${longDate(full)}`, note: 'Units bought more than 3 years ago can be redeemed now.' }
    return { status: 'locked', date: full, label: first && first !== full ? `Unlocks ${longDate(first)} – ${longDate(full)}` : `Locked till ${longDate(full)}`, note }
  }

  if (t === 'sgb') {
    const exact = a.maturityDate
    const year = exact ? Number(exact.slice(0, 4)) : sgbMaturityYear(a.name)
    if (!year) return { status: 'maturity', label: 'Matures 8 yrs from issue', note: 'Early redemption from year 5 on interest dates; can be sold on the exchange anytime.' }
    const matures = exact ?? `${year}-12-31`
    if (matures <= today) return { status: 'anytime', label: 'Matured' }
    const early = exact ? addYears(exact, -3) : null
    const earlyLabel = early ? longDate(early) : String(year - 3)
    return {
      status: 'maturity', date: matures,
      label: `Matures ${exact ? longDate(exact) : year} · early from ${earlyLabel}`,
      note: `Redeem with RBI from ${earlyLabel} on an interest date, or sell on the exchange anytime (price may be below gold value). Held to maturity, the gain is tax-free.`,
    }
  }

  if (t === 'fd' || t === 'rd') {
    if (!a.maturityDate) return isTaxSaverFd(a)
      ? { status: 'locked', label: 'Tax-saver FD: 5-yr lock-in', note: 'Add the maturity date to see when.' }
      : { status: 'maturity', label: 'Add maturity date', note: 'Can usually be broken early with a 0.5–1% interest penalty.' }
    if (a.maturityDate <= today) return { status: 'anytime', label: 'Matured' }
    return isTaxSaverFd(a)
      ? { status: 'locked', date: a.maturityDate, label: `Locked till ${longDate(a.maturityDate)}`, note: 'Tax-saver FDs cannot be broken early.' }
      : { status: 'maturity', date: a.maturityDate, label: `Matures ${longDate(a.maturityDate)}`, note: 'Can usually be broken early with a 0.5–1% interest penalty.' }
  }

  if (t === 'real_estate') return { status: 'sell', label: 'Sell to redeem' }

  if (t === 'savings') return { status: 'anytime', label: 'Anytime' }
  if (t === 'liquid_fund') return { status: 'anytime', label: 'Anytime', note: 'Money in your bank the next working day (instant up to ₹50,000 in many funds).' }
  if (t === 'equity_mf') {
    if (hist) {
      const recent = hist.lots.filter(l => addYears(l.date, 1) > today)
      if (recent.length) {
        const perUnit = hist.units ? a.value / hist.units : 0
        const until = recent.reduce((m, l) => (addYears(l.date, 1) > m ? addYears(l.date, 1) : m), '')
        return { status: 'anytime', label: 'Anytime', note: `${inr(recent.reduce((x, l) => x + l.units, 0) * perUnit)} was bought in the last 12 months and may carry a ~1% exit load until ${longDate(until)}; older units don't.` }
      }
      return { status: 'anytime', label: 'Anytime', note: 'All units held over 12 months: no exit load in most equity funds.' }
    }
    return { status: 'anytime', label: 'Anytime', note: 'Money in 2–3 working days; many equity funds charge a ~1% exit load on units held under 12 months.' }
  }
  if (t === 'debt_mf') return { status: 'anytime', label: 'Anytime', note: 'Money in 1–2 working days; check the fund for an exit load.' }
  if (t === 'stock' || t === 'gold') return { status: 'anytime', label: 'Anytime', note: 'Sell on the exchange; money in your bank the next working day.' }
  return { status: 'anytime', label: 'Anytime' }
}

export interface RedeemSummary {
  anytime: number
  /** Locked / partly / maturity, soonest first (no date last). `value` is the part not redeemable today. */
  later: { asset: Asset; r: Redeem; value: number }[]
  sell: number
}

export function redeemSummary(assets: Asset[], today: string, hist: Map<string, FundHistory> = new Map()): RedeemSummary {
  const out: RedeemSummary = { anytime: 0, later: [], sell: 0 }
  for (const a of assets) {
    const r = redeemability(a, today, hist.get(a.id))
    if (r.status === 'anytime') out.anytime += a.value
    else if (r.status === 'sell') out.sell += a.value
    else {
      const now = r.nowValue ?? 0
      out.anytime += now
      out.later.push({ asset: a, r, value: a.value - now })
    }
  }
  out.later.sort((x, y) => (x.r.date ?? '9999').localeCompare(y.r.date ?? '9999'))
  return out
}

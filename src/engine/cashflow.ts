// Money in & out from bank-statement transactions: per month, averages, top payees and
// a few plain-language notes. Own-account transfers and refunds are left out.
import type { Txn, TxnCategory } from './statement'
import { CATEGORY_META } from './statement'
import type { AppState, Profile } from '../types'

export interface Month {
  month: string        // "2026-11"
  salary: number
  otherIn: number      // interest, other income, money received
  earned: number       // salary + otherIn
  essential: number
  other: number
  spent: number        // essential + other
  emi: number
  invested: number
  oneoff: number       // big one-off payments (home, registry, interiors): kept out of spending
  moved: number        // moved between your own accounts: not counted anywhere
  net: number          // earned − spent − emi (what was left to save or invest)
  rate: number | null  // net / earned, %
  byCategory: Partial<Record<TxnCategory, number>>
}

const blank = (month: string): Month => ({ month, salary: 0, otherIn: 0, earned: 0, essential: 0, other: 0, spent: 0, emi: 0, invested: 0, oneoff: 0, moved: 0, net: 0, rate: null, byCategory: {} })

export function monthly(txns: Txn[]): Month[] {
  const map = new Map<string, Month>()
  for (const t of txns) {
    const kind = CATEGORY_META[t.category].kind
    const m = map.get(t.date.slice(0, 7)) ?? blank(t.date.slice(0, 7))
    if (kind === 'skip') {
      if (t.category === 'self' && t.amount < 0) { m.moved += -t.amount; map.set(m.month, m) }
      continue
    }
    const amt = Math.abs(t.amount)
    if (kind === 'income') { if (t.amount <= 0) continue; if (t.category === 'salary') m.salary += amt; else m.otherIn += amt }
    else if (t.amount >= 0) continue // a credit in a spending category (e.g. reversal) isn't spending
    else if (kind === 'essential') m.essential += amt
    else if (kind === 'other') m.other += amt
    else if (kind === 'emi') m.emi += amt
    else if (kind === 'invest') m.invested += amt
    else if (kind === 'oneoff') m.oneoff += amt
    m.byCategory[t.category] = (m.byCategory[t.category] ?? 0) + amt
    map.set(m.month, m)
  }
  const out = [...map.values()].sort((a, b) => a.month.localeCompare(b.month))
  for (const m of out) {
    m.earned = m.salary + m.otherIn
    m.spent = m.essential + m.other
    m.net = m.earned - m.spent - m.emi
    m.rate = m.earned > 0 ? (m.net / m.earned) * 100 : null
  }
  return out
}

/** Months fully covered by statements: drops a first/last month that is only partly there. */
export function fullMonths(ms: Month[], txns: Txn[]): Month[] {
  if (!txns.length) return ms
  const dates = txns.map(t => t.date).sort()
  const first = dates[0], last = dates.at(-1)!
  return ms.filter(m => {
    if (m.month === first.slice(0, 7) && first.slice(8) > '05') return false
    if (m.month === last.slice(0, 7) && last.slice(8) < '25') return false
    return true
  })
}

export function average(ms: Month[]): Month | null {
  if (!ms.length) return null
  const a = blank('avg')
  for (const m of ms) {
    for (const k of ['salary', 'otherIn', 'earned', 'essential', 'other', 'spent', 'emi', 'invested', 'oneoff', 'moved', 'net'] as const) a[k] += m[k] / ms.length
    for (const [c, v] of Object.entries(m.byCategory)) a.byCategory[c as TxnCategory] = (a.byCategory[c as TxnCategory] ?? 0) + v / ms.length
  }
  a.rate = a.earned > 0 ? (a.net / a.earned) * 100 : null
  return a
}

/** Payee name from a narration: "UPI-SWIGGY-swiggy@icici-…" → "SWIGGY". */
export function payee(desc: string): string {
  const d = desc.toUpperCase()
  const upi = d.match(/UPI[-/ ](?:DR[-/ ]|CR[-/ ])?(?:\d{6,}[-/ ])?([A-Z][A-Z0-9 .&]{2,30}?)\s*(?:[-/@]|$)/)
  if (upi) return upi[1].trim()
  const ach = d.match(/(?:ACH|NACH|ECS)[- ]?D?[- ]+([A-Z][A-Z0-9 .&]{2,30}?)(?:[-/]|$)/)
  if (ach) return ach[1].trim()
  const pos = d.match(/(?:POS|ATM)\s+\d*\s*([A-Z][A-Z0-9 .&]{2,30})/)
  if (pos) return pos[1].trim()
  return d.replace(/[0-9]{4,}/g, '').replace(/[^A-Z &]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 28) || 'Other'
}

export interface Payee { name: string; total: number; count: number; category: TxnCategory }

/** Where money went: biggest payees by total spent (not EMIs, investments or own transfers). */
export function topPayees(txns: Txn[], n = 8): Payee[] {
  const map = new Map<string, Payee>()
  for (const t of txns) {
    const kind = CATEGORY_META[t.category].kind
    if (t.amount >= 0 || (kind !== 'essential' && kind !== 'other')) continue
    const name = payee(t.desc)
    const p = map.get(name) ?? { name, total: 0, count: 0, category: t.category }
    p.total += -t.amount; p.count++
    map.set(name, p)
  }
  return [...map.values()].sort((a, b) => b.total - a.total).slice(0, n)
}

const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN')
const monthName = (ym: string) => new Date(ym + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long' })

/** A few plain-language observations about the latest full month against the ones before. */
export function notes(ms: Month[]): string[] {
  const out: string[] = []
  const avg = average(ms)
  if (!avg) return out
  if (avg.rate !== null) {
    out.push(avg.rate >= 30
      ? `You keep ${avg.rate.toFixed(0)}% of what you earn after spending and EMIs: well above the 20–30% most plans aim for.`
      : avg.rate >= 15
        ? `You keep ${avg.rate.toFixed(0)}% of what you earn after spending and EMIs. Pushing it towards 25–30% speeds up every goal.`
        : `Only ${Math.max(0, avg.rate).toFixed(0)}% of what you earn is left after spending and EMIs. Look at the biggest "other" categories first.`)
  }
  if (avg.earned > 0 && avg.emi / avg.earned > 0.4) out.push(`EMIs take ${(avg.emi / avg.earned * 100).toFixed(0)}% of your income; lenders get uneasy above 40–50%.`)
  if (avg.earned > 0 && avg.otherIn > avg.salary * 0.5 && avg.salary > 0) out.push('A lot of "money received" is counted as income. If some of it is from your own accounts or family returning money, your real earning is lower.')
  const last = ms.at(-1), before = ms.slice(0, -1)
  if (last && before.length >= 2) {
    const prev = average(before)!
    const jumps = (Object.keys(last.byCategory) as TxnCategory[])
      .filter(c => ['essential', 'other'].includes(CATEGORY_META[c].kind))
      .map(c => ({ c, now: last.byCategory[c] ?? 0, was: prev.byCategory[c] ?? 0 }))
      .filter(x => x.now > 2000 && x.now > x.was * 1.4)
      .sort((a, b) => (b.now - b.was) - (a.now - a.was))
      .slice(0, 2)
    for (const j of jumps) out.push(`${CATEGORY_META[j.c].label} was ${inr(j.now)} in ${monthName(last.month)}${j.was ? `, ${((j.now / j.was - 1) * 100).toFixed(0)}% above your usual ${inr(j.was)}` : ', new this month'}.`)
    if (last.spent > prev.spent * 1.25 && last.spent - prev.spent > 5000) out.push(`Spending in ${monthName(last.month)} was ${inr(last.spent - prev.spent)} higher than usual.`)
  }
  return out
}

// ---------- filters & chart series ----------

export interface Filter { from?: string; to?: string; account?: string }   // from / to: "2026-04"

export const accountsOf = (txns: Txn[]) => [...new Set(txns.map(t => t.account))].sort()

export const SPENDING = (c: TxnCategory) => ['essential', 'other'].includes(CATEGORY_META[c].kind)

/** Months to show: whole months of statements, narrowed to the account and month range. */
export function monthsFor(txns: Txn[], f: Filter): { months: Month[]; txns: Txn[] } {
  const inAcct = f.account ? txns.filter(t => t.account === f.account) : txns
  const months = fullMonths(monthly(inAcct), inAcct).filter(m => (!f.from || m.month >= f.from) && (!f.to || m.month <= f.to))
  const keep = new Set(months.map(m => m.month))
  return { months, txns: inAcct.filter(t => keep.has(t.date.slice(0, 7))) }
}

/**
 * Spending categories in a fixed order (biggest over all your statements first), so each
 * keeps its colour whatever the filters show.
 */
export function categoryOrder(txns: Txn[]): TxnCategory[] {
  const tot = new Map<TxnCategory, number>()
  for (const t of txns) if (t.amount < 0 && SPENDING(t.category)) tot.set(t.category, (tot.get(t.category) ?? 0) - t.amount)
  return [...tot].sort((a, b) => b[1] - a[1]).map(([c]) => c)
}

/** Transactions behind one category (or payee), newest first, grouped by payee. */
export function byPayee(txns: Txn[], pick: (t: Txn) => boolean) {
  const map = new Map<string, { name: string; total: number; txns: Txn[] }>()
  for (const t of txns) {
    if (!pick(t)) continue
    const name = payee(t.desc)
    const g = map.get(name) ?? { name, total: 0, txns: [] }
    g.total += Math.abs(t.amount); g.txns.push(t)
    map.set(name, g)
  }
  for (const g of map.values()) g.txns.sort((a, b) => b.date.localeCompare(a.date))
  return [...map.values()].sort((a, b) => b.total - a.total)
}

// ---------- day-to-day account top-ups ----------

export interface TopUp { date: string; amount: number; to: string; days: number | null; perDay: number | null }

/**
 * Money sent to the account you spend from day to day (filed as "Day-to-day account top-ups"):
 * how long each top-up lasted (days until the next one) and what that comes to per day.
 * Top-ups on the same day are one top-up.
 */
export function topUps(txns: Txn[]) {
  const byDay = new Map<string, { amount: number; to: string }>()
  for (const t of txns) {
    if (t.category !== 'daily' || t.amount >= 0) continue
    const d = byDay.get(t.date) ?? { amount: 0, to: payee(t.desc) }
    d.amount += -t.amount
    byDay.set(t.date, d)
  }
  const days = [...byDay].sort((a, b) => a[0].localeCompare(b[0]))
  const list: TopUp[] = days.map(([date, d], i) => {
    const next = days[i + 1]?.[0]
    const gap = next ? Math.round((Date.parse(next) - Date.parse(date)) / 86400000) : null
    return { date, amount: d.amount, to: d.to, days: gap, perDay: gap ? d.amount / gap : null }
  })
  const done = list.filter(x => x.days)     // the last one is still being spent
  const spanDays = done.reduce((s, x) => s + x.days!, 0)
  const spent = done.reduce((s, x) => s + x.amount, 0)
  const months = new Map<string, number>()
  for (const x of list) months.set(x.date.slice(0, 7), (months.get(x.date.slice(0, 7)) ?? 0) + x.amount)
  return {
    list,
    count: list.length,
    avgAmount: list.length ? list.reduce((s, x) => s + x.amount, 0) / list.length : 0,
    avgDays: done.length ? spanDays / done.length : null,
    perDay: spanDays ? spent / spanDays : null,
    perMonth: [...months].sort((a, b) => a[0].localeCompare(b[0])).map(([month, total]) => ({ month, total })),
  }
}

/**
 * Monthly income and spending from bank statements: averages of the last six full months.
 * Income is salary (or all money in, when no salary is recognised). EMIs are left out:
 * Arth adds them from your loans. Spending to your day-to-day account and card bills count as "other".
 */
export function fromStatements(txns: Txn[], lastN = 6): { income: number; essential: number; other: number; months: number; from: string; to: string } | null {
  const ms = fullMonths(monthly(txns), txns).slice(-lastN)
  const a = average(ms)
  if (!a) return null
  return { income: Math.round(a.salary || a.earned), essential: Math.round(a.essential), other: Math.round(a.other), months: ms.length, from: ms[0].month, to: ms.at(-1)!.month }
}

/** The profile with blank income / expense fields filled in from bank statements. A number you type wins. */
export function profileOf(s: Pick<AppState, 'profile' | 'transactions'>): Profile {
  const p = s.profile
  if (p.monthlyIncome && p.essentialExpenses && p.otherExpenses) return p
  const st = fromStatements(s.transactions ?? [])
  if (!st) return p
  return { ...p, monthlyIncome: p.monthlyIncome || st.income, essentialExpenses: p.essentialExpenses || st.essential, otherExpenses: p.otherExpenses || st.other }
}

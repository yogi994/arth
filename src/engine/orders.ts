// Groww mutual fund order history (Excel): every purchase and redemption with its date.
// From it Arth rebuilds the lots still held (oldest units are redeemed first, as the tax
// rules assume), which gives exact ELSS lock-in dates, exit-load windows and XIRR.
//
// Recognised file: Mutual_Funds_Order_History_<from>_<to>.xlsx (sheet "Transactions",
// "TRANSACTIONS FROM Apr 01 2023 TO Mar 31 2024"). Download one per financial year.
import type { AppState, Asset, CashFlow } from '../types'
import type { Book, Cell } from './capgains'
import { num, toIso } from './capgains'

export interface Order { scheme: string; type: 'buy' | 'sell'; units: number; amount: number; date: string }
export interface OrdersReport { broker: 'Groww'; from: string; to: string; orders: Order[] }
export interface Lot { date: string; units: number; cost: number }

const text = (c: Cell) => (c === null || c === undefined ? '' : String(c)).replace(/\s+/g, ' ').trim()
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** "Apr 01 2023" → "2023-04-01". */
const mdy = (s: string) => {
  const m = s.match(/^([a-z]{3})[a-z]* (\d{1,2}),? (\d{4})$/i)
  const i = m ? MONTHS.indexOf(m[1].toLowerCase()) : -1
  return m && i >= 0 ? `${m[3]}-${String(i + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}` : null
}

export function parseOrders(book: Book): OrdersReport | null {
  for (const rows of Object.values(book)) {
    let from: string | null = null, to: string | null = null
    for (const r of rows) {
      const m = text(r[0]).match(/^transactions from (.+?) to (.+)$/i)
      if (m) { from = mdy(m[1]); to = mdy(m[2]); break }
    }
    const hi = rows.findIndex(r => text(r[0]).toLowerCase() === 'scheme name' && text(r[1]).toLowerCase() === 'transaction type')
    if (!from || !to || hi < 0) continue
    const head = rows[hi].map(c => text(c).toLowerCase())
    const col = (name: string) => head.indexOf(name)
    const orders: Order[] = []
    for (const r of rows.slice(hi + 1)) {
      const kind = text(r[col('transaction type')]).toUpperCase()
      const type = /PURCHASE|SIP|SWITCH IN|REINVEST/.test(kind) ? 'buy' : /REDEEM|REDEMPTION|SWITCH OUT|SELL/.test(kind) ? 'sell' : null
      const date = toIso(r[col('date')])
      const units = num(r[col('units')])
      if (!type || !date || !units) continue
      orders.push({ scheme: text(r[0]), type, units: Math.abs(units), amount: Math.abs(num(r[col('amount')]) ?? 0), date })
    }
    return { broker: 'Groww', from, to, orders }
  }
  return null
}

/** Matching key for scheme names across Groww reports ("Parag Parikh Flexi Cap Fund Direct Growth"). */
export const schemeKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '')

/** All orders from every imported file, without duplicates where files overlap. Oldest first. */
export function mergeOrders(reports: { orders: Order[] }[]): Order[] {
  const seen = new Set<string>()
  const out: Order[] = []
  for (const r of reports) for (const o of r.orders) {
    const k = `${schemeKey(o.scheme)}|${o.date}|${o.type}|${o.units}|${o.amount}`
    if (seen.has(k)) continue
    seen.add(k); out.push(o)
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.type === b.type ? 0 : a.type === 'buy' ? -1 : 1))
}

/** Units still held per scheme, as dated lots: redemptions use up the oldest units first. */
export function lotsByScheme(orders: Order[]): Map<string, Lot[]> {
  const out = new Map<string, Lot[]>()
  for (const o of orders) {
    const k = schemeKey(o.scheme)
    const lots = out.get(k) ?? []
    if (o.type === 'buy') lots.push({ date: o.date, units: o.units, cost: o.amount })
    else {
      let left = o.units
      while (left > 1e-6 && lots.length) {
        const l = lots[0], used = Math.min(l.units, left)
        l.cost -= l.cost * (used / l.units); l.units -= used; left -= used
        if (l.units < 1e-6) lots.shift()
      }
    }
    out.set(k, lots)
  }
  return out
}

/** Dated cash flows for XIRR: purchases negative, redemptions positive. */
export const flowsFor = (orders: Order[], scheme: string): CashFlow[] =>
  orders.filter(o => schemeKey(o.scheme) === schemeKey(scheme)).map(o => ({ date: o.date, amount: o.type === 'buy' ? -o.amount : o.amount }))

/** What the order history knows about one holding, if it's a Groww mutual fund. */
export interface FundHistory { lots: Lot[]; units: number; flows: CashFlow[] }

export function historyFor(a: Asset, orders: Order[], lots: Map<string, Lot[]>): FundHistory | null {
  if (a.type !== 'equity_mf' && a.type !== 'debt_mf' && a.type !== 'liquid_fund' && a.type !== 'gold') return null
  const l = lots.get(schemeKey(a.name))
  if (!l?.length) return null
  return { lots: l, units: l.reduce((s, x) => s + x.units, 0), flows: flowsFor(orders, a.name) }
}

/** Order history per asset id, for every asset it covers. */
export function fundHistories(s: Pick<AppState, 'assets' | 'orders'>): Map<string, FundHistory> {
  const out = new Map<string, FundHistory>()
  if (!s.orders?.length) return out
  const orders = mergeOrders(s.orders.map(o => o.report))
  const lots = lotsByScheme(orders)
  for (const a of s.assets) { const h = historyFor(a, orders, lots); if (h) out.set(a.id, h) }
  return out
}

/** Assets with XIRR cash flows filled in from order history (flows typed by hand win). */
export function withOrderFlows(s: Pick<AppState, 'assets' | 'orders'>): Asset[] {
  const h = fundHistories(s)
  return s.assets.map(a => (a.flows?.length || !h.get(a.id) ? a : { ...a, flows: h.get(a.id)!.flows }))
}

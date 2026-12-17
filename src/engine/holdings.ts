// Holdings reports from Groww and Zerodha (Excel): what is held now, at the report's prices.
// Each holding becomes an asset in Arth. A newer report from the same broker and kind
// replaces all of that report's assets, so sold holdings disappear.
//
// Recognised files:
//   Groww   Mutual_Funds_<ucc>_<date>_<date>.xlsx           (sheet "Holdings", "HOLDINGS AS ON …")
//   Groww   Stocks_Holdings_Statement_<ucc>_<date>.xlsx     ("Holdings statement for stocks as on …")
//   Zerodha holdings-<client>.xlsx                          (sheets "Equity", "Mutual Funds", "Combined")
import type { AppState, Asset, AssetType } from '../types'
import type { Book, Broker, Cell } from './capgains'
import { num, toIso } from './capgains'

export type HoldingsKind = 'mf' | 'stocks' | 'all'

export interface Holding {
  key: string            // ISIN, or the name when there is none
  name: string
  type: AssetType
  value: number          // at the report's closing price / NAV
  invested: number
}

export interface HoldingsReport {
  broker: Broker
  kind: HoldingsKind
  asOf: string           // ISO date of the prices
  holdings: Holding[]
  total: number          // the report's own total, when it states one (0 if not)
}

const text = (c: Cell) => (c === null || c === undefined ? '' : String(c)).replace(/\s+/g, ' ').trim()
const norm = (c: Cell) => text(c).toLowerCase()

function findText(rows: Cell[][], re: RegExp) {
  for (const r of rows) for (const c of r) { const m = text(c).match(re); if (m) return m }
  return null
}
const labelValue = (rows: Cell[][], label: string) => {
  const r = rows.find(x => norm(x[0]) === label.toLowerCase())
  return r ? num(r[1]) ?? 0 : 0
}

/** The table under the first row whose first cell is `firstHeader`: rows as {header → cell}. */
function table(rows: Cell[][], firstHeader: string): Record<string, Cell>[] {
  const i = rows.findIndex(r => norm(r[0]) === firstHeader.toLowerCase())
  if (i < 0) return []
  const head = rows[i].map(norm)
  const out: Record<string, Cell>[] = []
  for (const r of rows.slice(i + 1)) {
    if (!text(r[0])) { if (out.length) break; continue } // Groww leaves a blank row under the header
    out.push(Object.fromEntries(head.map((h, j) => [h, r[j]])))
  }
  return out
}
const nextFilled = (rows: Cell[][], i: number) => rows.slice(i + 1).find(r => r.some(c => text(c)))

// ---------- what kind of asset a holding is ----------

/** Gold bond, gold/silver ETF, liquid ETF or plain stock, from its name / ISIN / sector. */
export function stockType(name: string, isin: string, sector = ''): AssetType {
  const n = name.toUpperCase()
  if (/^SGB/.test(n) || (isin.startsWith('IN00') && /GOLD/.test(n))) return 'sgb'
  if (/GOLD/.test(n) && (/ETF|BEES/.test(n) || /etf/i.test(sector))) return 'gold'
  if (/LIQUID/.test(n) && (/ETF|BEES/.test(n) || /etf/i.test(sector))) return 'liquid_fund'
  if (/SILVER/.test(n)) return 'other'
  return 'stock'
}

/** Groww's category / sub-category, or Zerodha's instrument type, to an Arth asset type. */
export function fundType(category: string, sub = '', name = ''): AssetType {
  const c = category.toLowerCase(), s = sub.toLowerCase(), n = name.toLowerCase()
  if (/liquid|overnight|money market/.test(s) || /liquid|overnight/.test(n)) return 'liquid_fund'
  if (/commodit|gold/.test(c) || /gold/.test(s) || /gold/.test(n)) return 'gold'
  if (/silver/.test(s) || /silver/.test(n)) return 'other'
  if (/debt/.test(c)) return 'debt_mf'
  if (/arbitrage/.test(s) || /arbitrage/.test(n)) return 'debt_mf'
  return 'equity_mf'
}

// ---------- Groww ----------

function growwMf(book: Book): HoldingsReport | null {
  const rows = book['Holdings']
  const asOf = rows && findText(rows, /holdings as on (\d{4}-\d{2}-\d{2})/i)?.[1]
  if (!rows || !asOf) return null
  const holdings = table(rows, 'Scheme Name').map(r => ({
    key: text(r['scheme name']),
    name: text(r['scheme name']),
    type: fundType(text(r['category']), text(r['sub-category']), text(r['scheme name'])),
    value: num(r['current value']) ?? 0,
    invested: num(r['invested value']) ?? 0,
  }))
  // The summary is the row under "Total Investments | Current Portfolio Value | …".
  const hi = rows.findIndex(r => norm(r[0]) === 'total investments')
  const total = hi >= 0 ? num(nextFilled(rows, hi)?.[1]) ?? 0 : 0
  return { broker: 'Groww', kind: 'mf', asOf, holdings: merge(holdings), total }
}

function growwStocks(book: Book): HoldingsReport | null {
  for (const rows of Object.values(book)) {
    const m = findText(rows, /holdings statement for stocks as on (\S+)/i)
    if (!m) continue
    const asOf = toIso(m[1])
    if (!asOf) continue
    const holdings = table(rows, 'Stock Name').map(r => ({
      key: text(r['isin']) || text(r['stock name']),
      name: text(r['stock name']),
      type: stockType(text(r['stock name']), text(r['isin'])),
      value: num(r['closing value']) ?? 0,
      invested: num(r['buy value']) ?? 0,
    }))
    return { broker: 'Groww', kind: 'stocks', asOf, holdings: merge(holdings), total: labelValue(rows, 'Closing Value') }
  }
  return null
}

// ---------- Zerodha ----------

/**
 * Zerodha lists several quantity columns; the holding is Available + Discrepant + Pledged
 * ("Long Term" is a subset). Checked against the sheet's own Present Value: if that doesn't
 * match but Available alone does, Available alone is used.
 */
function zerodhaSheet(rows: Cell[][], mf: boolean): { holdings: Holding[]; total: number } {
  const total = labelValue(rows, 'Present Value')
  const rs = table(rows, 'Symbol')
  const price = (r: Record<string, Cell>) => num(r['previous closing price']) ?? 0
  const q = (r: Record<string, Cell>, all: boolean) => (num(r['quantity available']) ?? 0) +
    (all ? (num(r['quantity discrepant']) ?? 0) + (num(r['quantity pledged (margin)']) ?? 0) + (num(r['quantity pledged (loan)']) ?? 0) : 0)
  const sum = (all: boolean) => rs.reduce((a, r) => a + q(r, all) * price(r), 0)
  const all = !(total && Math.abs(sum(true) - total) > 1 && Math.abs(sum(false) - total) <= 1)
  const holdings = rs.map(r => {
    const name = text(r['symbol']), isin = text(r['isin']), qty = q(r, all)
    return {
      key: isin || name,
      name: name.replace(/-E$/, ''),
      type: mf ? fundType(text(r['instrument type']), '', name) : stockType(name, isin, text(r['sector'])),
      value: qty * price(r),
      invested: qty * (num(r['average price']) ?? 0),
    }
  }).filter(h => h.value || h.invested)
  return { holdings, total }
}

function zerodha(book: Book): HoldingsReport | null {
  const eq = book['Equity'], mf = book['Mutual Funds']
  const asOf = (eq && findText(eq, /equity holdings statement as on (\d{4}-\d{2}-\d{2})/i)?.[1]) ||
    (mf && findText(mf, /mutual funds holdings statement as on (\d{4}-\d{2}-\d{2})/i)?.[1])
  if (!asOf) return null
  const a = eq ? zerodhaSheet(eq, false) : { holdings: [], total: 0 }
  const b = mf ? zerodhaSheet(mf, true) : { holdings: [], total: 0 }
  return { broker: 'Zerodha', kind: 'all', asOf, holdings: merge([...a.holdings, ...b.holdings]), total: a.total + b.total }
}

/** One asset per scheme / ISIN, even when it sits in several folios. */
function merge(list: Holding[]): Holding[] {
  const out = new Map<string, Holding>()
  for (const h of list) {
    const cur = out.get(h.key)
    out.set(h.key, cur ? { ...cur, value: cur.value + h.value, invested: cur.invested + h.invested } : { ...h })
  }
  return [...out.values()]
}

export function parseHoldings(book: Book): HoldingsReport | null {
  return zerodha(book) ?? growwMf(book) ?? growwStocks(book)
}

// ---------- applying to the app state ----------

export const holdingsGroup = (r: Pick<HoldingsReport, 'broker' | 'kind'>) => `${r.broker}|${r.kind}`
const assetId = (group: string, key: string) => `hold:${group}:${key}`

/**
 * Replaces the assets from an earlier report of the same broker and kind with this one's.
 * An older report than the one already applied changes nothing (returns null).
 */
export function applyHoldings(s: AppState, r: HoldingsReport): AppState | null {
  const group = holdingsGroup(r)
  const mine = s.assets.filter(a => a.holdingsGroup === group)
  if (mine.some(a => a.updatedAt > r.asOf)) return null
  const old = new Map(mine.map(a => [a.id, a]))
  const fresh: Asset[] = r.holdings.filter(h => Math.round(h.value) > 0).map(h => {
    const id = assetId(group, h.key)
    const prev = old.get(id)
    return {
      ...prev, id, name: h.name, type: prev?.type ?? h.type, value: Math.round(h.value), invested: Math.round(h.invested) || undefined,
      updatedAt: r.asOf, source: r.broker === 'Zerodha' ? 'zerodha' : 'groww', holdingsGroup: group,
    }
  })
  return { ...s, assets: [...s.assets.filter(a => a.holdingsGroup !== group), ...fresh] }
}

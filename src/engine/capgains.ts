// Capital gains reports from Groww and Zerodha (Excel), read entirely in the browser.
// A report tells us what was SOLD and the profit on it, per tax bucket; it doesn't say
// what is held now. Arth uses it for "realised gains this financial year" and a tax estimate.
//
// Recognised files:
//   Groww   Mutual_Funds_Capital_Gains_Report_<from>_<to>.xlsx   (sheet "Capital gains")
//   Groww   Stocks_Capital_Gains_Report_<ucc>_<from>_<to>.xlsx   (one sheet)
//   Groww   Stocks_PnL_Report_<ucc>_<from>_<to>.xlsx             (sheets "Trade Level", "Scrip Level")
//   Zerodha taxpnl-<client>-<fy>-Q1-Q4.xlsx                       (Console → Reports → Tax P&L)

export type Cell = string | number | null | undefined
export type Book = Record<string, Cell[][]>

/** Realised profit (negative = loss) per tax bucket, in rupees. */
export interface Buckets {
  eqST: number       // listed equity / equity MF held ≤ 12 months (Sec 111A)
  eqLT: number       // listed equity / equity MF held > 12 months (Sec 112A)
  intraday: number   // speculative business income (slab)
  fno: number        // F&O, currency, commodity: non-speculative business income (slab)
  slabOther: number  // debt MF bought after 1 Apr 2023, short-term debt, non-equity ETFs (slab)
  debtLT: number     // older debt MF held > 24 months, gold bonds / G-secs sold > 12 months (12.5%)
  dividends: number  // taxed at slab
}

export type Broker = 'Groww' | 'Zerodha'
export type ReportKind = 'mf' | 'stocks' | 'all'

export interface GainsReport {
  broker: Broker
  kind: ReportKind
  fy: string                 // e.g. "2025-26"
  from?: string; to?: string // ISO dates the report covers, when stated
  buckets: Buckets
}

export const EMPTY_BUCKETS: Buckets = { eqST: 0, eqLT: 0, intraday: 0, fno: 0, slabOther: 0, debtLT: 0, dividends: 0 }

export const BUCKET_LABEL: Record<keyof Buckets, string> = {
  eqST: 'Equity short-term (STCG)',
  eqLT: 'Equity long-term (LTCG)',
  intraday: 'Intraday (speculative)',
  fno: 'F&O / currency / commodity',
  slabOther: 'Debt funds & other (at slab)',
  debtLT: 'Debt funds / gold bonds long-term',
  dividends: 'Dividends',
}

// ---------- small helpers ----------

const text = (c: Cell) => (c === null || c === undefined ? '' : String(c)).replace(/\s+/g, ' ').trim()
const norm = (c: Cell) => text(c).toLowerCase()

/** A cell as a number: accepts numbers and "1,23,456.78" / "(1,234)" / "-1234" strings. */
export function num(c: Cell): number | null {
  if (typeof c === 'number') return Number.isFinite(c) ? c : null
  const s = text(c).replace(/[₹,\s]/g, '')
  if (!s) return null
  const neg = /^\(.*\)$/.test(s)
  const n = Number(s.replace(/[()]/g, ''))
  return Number.isFinite(n) ? (neg ? -n : n) : null
}

/** First row whose first non-empty cell equals `label` (case-insensitive) → the numbers after it. */
function valuesAfter(rows: Cell[][], label: string): number[] | null {
  const want = label.toLowerCase()
  for (const r of rows) {
    const i = r.findIndex(c => text(c) !== '')
    if (i < 0 || norm(r[i]) !== want) continue
    return r.slice(i + 1).map(num).filter((n): n is number => n !== null)
  }
  return null
}
const valueAfter = (rows: Cell[][], label: string) => valuesAfter(rows, label)?.[0] ?? 0

const anyText = (rows: Cell[][], re: RegExp) => rows.some(r => r.some(c => re.test(text(c))))
const findText = (rows: Cell[][], re: RegExp) => {
  for (const r of rows) for (const c of r) { const m = text(c).match(re); if (m) return m }
  return null
}

/** Financial year of an ISO date: 2025-04-01 … 2026-03-31 → "2025-26". */
export function fyOf(iso: string): string {
  const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7))
  const start = m >= 4 ? y : y - 1
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`
}
export const currentFy = (todayIso = new Date().toISOString().slice(0, 10)) => fyOf(todayIso)
/** Last day of a financial year, "2025-26" → "2026-03-31". */
export const fyEnd = (fy: string) => `${Number(fy.slice(0, 4)) + 1}-03-31`

const dmyToIso = (d: string) => { const [dd, mm, yy] = d.split(/[-/]/); return `${yy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}` }

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** A trade date as ISO: Excel serial, "2025-06-01", "01-06-2025", "01/06/2025" or "01 Jun 2025". */
export function toIso(c: Cell): string | null {
  if (typeof c === 'number' && c > 20000 && c < 80000) return new Date(Date.UTC(1899, 11, 30) + c * 86400000).toISOString().slice(0, 10)
  const s = text(c)
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/)
  if (m) return dmyToIso(s)
  m = s.match(/^(\d{1,2})[ -]([a-z]{3})[a-z]*[ -,]*(\d{4})$/i)
  if (m && MONTHS.includes(m[2].toLowerCase())) return `${m[3]}-${String(MONTHS.indexOf(m[2].toLowerCase()) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return null
}

/** Held more than 12 months (sold after the first anniversary of the buy date). */
const heldOverAYear = (buy: string, sell: string) => {
  const anniv = `${Number(buy.slice(0, 4)) + 1}${buy.slice(4)}`
  return sell > anniv
}

// ---------- Groww ----------

function growwMf(book: Book): GainsReport | null {
  for (const rows of Object.values(book)) {
    const fyM = findText(rows, /capital gains statement for fy (\d{4})-(\d{2})/i)
    if (!fyM || !anyText(rows, /^scheme name$/i)) continue
    const b = { ...EMPTY_BUCKETS }
    // Summary block: "<category> | taxable short term | taxable long term".
    const [eqS = 0, eqL = 0] = valuesAfter(rows, 'Equity') ?? []
    const [spS = 0, spL = 0] = valuesAfter(rows, 'Debt (Specified - Other than Equity)') ?? []
    const [unS = 0, unL = 0] = valuesAfter(rows, 'Debt (Unspecified - Other than Equity)') ?? []
    b.eqST = eqS; b.eqLT = eqL
    b.slabOther = spS + spL + unS   // "specified" debt (bought after 1 Apr 2023) is always taxed at slab
    b.debtLT = unL
    const fy = `${fyM[1]}-${fyM[2]}`
    return { broker: 'Groww', kind: 'mf', fy, from: `${fy.slice(0, 4)}-04-01`, to: fyEnd(fy), buckets: b }
  }
  return null
}

function growwStocks(book: Book): GainsReport | null {
  for (const rows of Object.values(book)) {
    const m = findText(rows, /capital gains statement for stocks from (\d{2}-\d{2}-\d{4}) to (\d{2}-\d{2}-\d{4})/i)
    if (!m) continue
    const from = dmyToIso(m[1]), to = dmyToIso(m[2])
    const b = { ...EMPTY_BUCKETS }
    b.intraday = valueAfter(rows, 'Intraday P&L')
    b.eqST = valueAfter(rows, 'Short Term P&L')
    b.eqLT = valueAfter(rows, 'Long Term P&L')
    b.dividends = valueAfter(rows, 'Dividends')
    // Buybacks after 1 Oct 2024 are taxed as dividend; Groww reports the capital loss separately.
    b.eqST += valueAfter(rows, 'Buyback P&L')
    return { broker: 'Groww', kind: 'stocks', fy: fyOf(to), from, to, buckets: b }
  }
  return null
}

/**
 * Groww's Stocks P&L report gives one realised P&L figure, so each realised trade is
 * bucketed by its own dates: same day = intraday, > 12 months = long-term, else short-term.
 * Government securities and gold bonds (ISIN IN00…) aren't listed equity: short-term at
 * slab, long-term at 12.5% without the ₹1.25L exemption.
 */
function growwStocksPnl(book: Book): GainsReport | null {
  const rows = book['Trade Level'] ?? Object.values(book)[0]
  const m = rows && findText(rows, /p&l statement for stocks from (\d{2}-\d{2}-\d{4}) to (\d{2}-\d{2}-\d{4})/i)
  if (!rows || !m) return null
  const from = dmyToIso(m[1]), to = dmyToIso(m[2])
  const b = { ...EMPTY_BUCKETS }
  let section = '', cols: Record<string, number> = {}
  for (const r of rows) {
    const first = norm(r[0])
    if (first === 'realised trades' || first === 'unrealised trades' || first.startsWith('disclaimer')) { section = first; cols = {}; continue }
    if (section !== 'realised trades') continue
    if (first === 'stock name') { r.forEach((c, i) => { cols[norm(c)] = i }); continue }
    const pnl = num(r[cols['realised p&l']])
    if (pnl === null || !first) continue
    const buy = toIso(r[cols['buy date']]), sell = toIso(r[cols['sell date']])
    const isin = text(r[cols['isin']]).toUpperCase()
    const lt = buy && sell ? heldOverAYear(buy, sell) : false
    if (isin.startsWith('IN00')) { if (lt) b.debtLT += pnl; else b.slabOther += pnl }
    else if (buy && sell && buy === sell) b.intraday += pnl
    else if (lt) b.eqLT += pnl
    else b.eqST += pnl
  }
  return { broker: 'Groww', kind: 'stocks', fy: fyOf(to), from, to, buckets: b }
}

// ---------- Zerodha ----------

function zerodhaTaxPnl(book: Book): GainsReport | null {
  const eq = book['Equity and Non Equity']
  if (!eq || !anyText(eq, /^taxpnl statement for equity/i)) return null
  const period = findText(eq, /from (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})/i)
  const b = { ...EMPTY_BUCKETS }
  b.intraday = valueAfter(eq, 'Intraday/Speculative profit')
  b.eqST = valueAfter(eq, 'Short Term profit')
  b.eqLT = valueAfter(eq, 'Long Term profit')
  b.slabOther = valueAfter(eq, 'Non Equity profit')

  const mf = book['Mutual Funds']
  if (mf) {
    b.eqST += valueAfter(mf, 'Short Term profit Equity')
    b.eqLT += valueAfter(mf, 'Long Term profit Equity')
    b.slabOther += valueAfter(mf, 'Short Term profit Debt') + valueAfter(mf, 'Debt - Purchases post 2023-04-01')
    b.debtLT += valueAfter(mf, 'Long Term profit Debt')
  }
  for (const name of ['F&O', 'Currency', 'Commodity']) {
    const sh = book[name]
    if (sh) b.fno += valueAfter(sh, 'Options Realized Profit') + valueAfter(sh, 'Futures Realized Profit')
  }
  const div = book['Equity Dividends']
  if (div) b.dividends = dividendTotal(div)

  const to = period?.[2]
  const fy = to ? fyOf(to) : currentFy()
  return { broker: 'Zerodha', kind: 'all', fy, from: period?.[1], to, buckets: b }
}

/** "Total …" row if there is one, else the sum of the quarterly rows. */
function dividendTotal(rows: Cell[][]): number {
  let sum = 0, inTable = false
  for (const r of rows) {
    const label = norm(r[0])
    if (label === 'quarterly breakdown') { inTable = true; continue }
    if (!inTable) continue
    if (!label) { if (sum) break; continue }
    const v = r.slice(1).map(num).find(n => n !== null) ?? null
    if (label.startsWith('total')) return v ?? sum
    if (v !== null) sum += v
  }
  return sum
}

/** Recognises a Groww or Zerodha capital gains report; null if the workbook is something else. */
export function parseGains(book: Book): GainsReport | null {
  return zerodhaTaxPnl(book) ?? growwMf(book) ?? growwStocks(book) ?? growwStocksPnl(book)
}

// ---------- combining reports and estimating tax ----------

export interface GainsSource { id: string; fileName: string; importedAt: string; report: GainsReport }

/**
 * Reports for one financial year, keeping one per broker + kind so a Q1 file and a
 * full-year file for the same account aren't counted twice (the longest period wins).
 */
export function reportsForFy<T extends GainsSource>(all: T[], fy: string): { used: T[]; superseded: T[] } {
  const span = (r: GainsReport) => (r.from && r.to ? Date.parse(r.to) - Date.parse(r.from) : 0)
  const best = new Map<string, T>()
  for (const g of all.filter(x => x.report.fy === fy)) {
    const key = `${g.report.broker}|${g.report.kind}`
    const cur = best.get(key)
    if (!cur || span(g.report) > span(cur.report) || (span(g.report) === span(cur.report) && g.importedAt >= cur.importedAt)) best.set(key, g)
  }
  const used = [...best.values()]
  return { used, superseded: all.filter(x => x.report.fy === fy && !used.includes(x)) }
}

export function addBuckets(list: Buckets[]): Buckets {
  const t = { ...EMPTY_BUCKETS }
  for (const b of list) for (const k of Object.keys(t) as (keyof Buckets)[]) t[k] += b[k] ?? 0
  return t
}

/** Rates for a financial year (Budget 2024 rates apply to sales from 23 Jul 2024). */
export function rulesFor(fy: string) {
  const start = Number(fy.slice(0, 4))
  if (start >= 2024) return { st: 20, lt: 12.5, exempt: 125_000, debtLt: 12.5, mixed: start === 2024 }
  return { st: 15, lt: 10, exempt: 100_000, debtLt: 20, mixed: false }
}

export interface TaxLine { label: string; base: number; rate: number; tax: number }
export interface TaxEstimate {
  lines: TaxLine[]
  tax: number           // before cess
  cess: number          // 4% health & education cess
  total: number
  ltcgUsed: number      // equity LTCG counted against the exemption (after loss set-off)
  exemptionLeft: number // how much more equity LTCG is tax-free this year
  notes: string[]
}

/**
 * A rough estimate: special rates for equity STCG/LTCG and older debt-fund LTCG, the user's
 * slab for the rest, plus 4% cess. Ignores surcharge, the Sec 87A rebate, basic-exemption
 * set-off and losses carried in from earlier years.
 */
export function estimateTax(b: Buckets, fy: string, slabPct: number): TaxEstimate {
  const r = rulesFor(fy)
  const notes: string[] = []
  let st = b.eqST, lt = b.eqLT, dlt = b.debtLT

  // A short-term capital loss can be set off against any capital gain; a long-term loss only against long-term gains.
  if (st < 0) {
    const fromLt = Math.min(-st, Math.max(0, lt)); lt -= fromLt; st += fromLt
    const fromDebt = Math.min(-st, Math.max(0, dlt)); dlt -= fromDebt; st += fromDebt
  }
  if (lt < 0 && dlt > 0) { const x = Math.min(-lt, dlt); dlt -= x; lt += x }
  if (st < 0) notes.push(`Short-term capital loss of ${inrPlain(-st)} is left after set-off: declare it in your return (ITR-2/3) to carry it forward for 8 years.`)
  if (lt < 0) notes.push(`Long-term capital loss of ${inrPlain(-lt)} can only be set off against long-term gains: carry it forward for 8 years by filing on time.`)
  if (b.intraday < 0) notes.push(`Intraday loss of ${inrPlain(-b.intraday)} only offsets intraday profit; it can be carried forward 4 years.`)
  if (b.fno < 0) notes.push(`F&O loss of ${inrPlain(-b.fno)} can offset other income except salary, and be carried forward 8 years (needs ITR-3).`)
  if (b.intraday || b.fno) notes.push('Intraday or F&O trades mean filing ITR-3 (business income); check if a tax audit applies.')
  if (r.mixed) notes.push('FY 2024-25 rates changed on 23 Jul 2024 (STCG 15%→20%, LTCG 10%→12.5%); this uses the new rates throughout.')

  const ltcgUsed = Math.max(0, lt)
  const slabBase = Math.max(0, b.intraday) + Math.max(0, b.fno) + Math.max(0, b.slabOther) + Math.max(0, b.dividends)
  const lines: TaxLine[] = [
    { label: 'Equity STCG (Sec 111A)', base: Math.max(0, st), rate: r.st },
    { label: `Equity LTCG above ${inrPlain(r.exempt)} (Sec 112A)`, base: Math.max(0, ltcgUsed - r.exempt), rate: r.lt },
    { label: 'Older debt funds / gold bonds LTCG', base: Math.max(0, dlt), rate: r.debtLt },
    { label: 'At your slab: intraday, F&O, debt/other, dividends', base: slabBase, rate: slabPct },
  ].map(l => ({ ...l, tax: Math.round(l.base * l.rate / 100) }))
  const tax = lines.reduce((a, l) => a + l.tax, 0)
  const cess = Math.round(tax * 0.04)
  return { lines, tax, cess, total: tax + cess, ltcgUsed, exemptionLeft: Math.max(0, r.exempt - ltcgUsed), notes }
}

const inrPlain = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN')

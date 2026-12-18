/**
 * Bank statement parsing + analysis. Pure functions only (no DOM), so they are unit-testable.
 * Input is a grid of cell strings — produced from CSV/Excel directly, or from PDF text positions.
 */

export type TxnCategory =
  | 'salary' | 'interest' | 'refund' | 'transfer_in' | 'other_income'
  | 'rent' | 'groceries' | 'utilities' | 'fuel' | 'transport' | 'medical' | 'insurance' | 'education' | 'fees'
  | 'food' | 'shopping' | 'entertainment' | 'travel' | 'cash' | 'credit_card' | 'transfer_out' | 'daily' | 'other'
  | 'emi' | 'investment' | 'oneoff' | 'self'

export interface Txn {
  id: string
  date: string        // ISO yyyy-mm-dd
  desc: string
  amount: number      // + credit, − debit
  balance?: number
  category: TxnCategory
  account: string
  importId?: string
}

export const CATEGORY_META: Record<TxnCategory, { label: string; kind: 'income' | 'essential' | 'other' | 'emi' | 'invest' | 'oneoff' | 'skip' }> = {
  salary: { label: 'Salary', kind: 'income' },
  interest: { label: 'Interest', kind: 'income' },
  other_income: { label: 'Other income', kind: 'income' },
  refund: { label: 'Refund', kind: 'skip' },
  transfer_in: { label: 'Money received', kind: 'income' },
  rent: { label: 'Rent', kind: 'essential' },
  groceries: { label: 'Groceries', kind: 'essential' },
  utilities: { label: 'Bills & utilities', kind: 'essential' },
  fuel: { label: 'Fuel', kind: 'essential' },
  transport: { label: 'Transport', kind: 'essential' },
  medical: { label: 'Medical', kind: 'essential' },
  insurance: { label: 'Insurance', kind: 'essential' },
  education: { label: 'Education', kind: 'essential' },
  fees: { label: 'Bank charges & tax', kind: 'essential' },
  food: { label: 'Eating out & delivery', kind: 'other' },
  shopping: { label: 'Shopping', kind: 'other' },
  entertainment: { label: 'Entertainment', kind: 'other' },
  travel: { label: 'Travel', kind: 'other' },
  cash: { label: 'Cash withdrawal', kind: 'other' },
  credit_card: { label: 'Credit card bill', kind: 'other' },
  transfer_out: { label: 'Money sent', kind: 'other' },
  daily: { label: 'Day-to-day account top-ups', kind: 'other' },
  other: { label: 'Other spending', kind: 'other' },
  emi: { label: 'Loan EMI', kind: 'emi' },
  investment: { label: 'Investment / SIP', kind: 'invest' },
  oneoff: { label: 'One-off / home purchase', kind: 'oneoff' },
  self: { label: 'Own-account transfer', kind: 'skip' },
}

// ---------- low-level parsers ----------

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 }
const pad = (n: number) => String(n).padStart(2, '0')
const iso = (y: number, m: number, d: number) => {
  if (y < 100) y += 2000
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null
  return `${y}-${pad(m)}-${pad(d)}`
}

/** Parses Indian bank date formats: 05/04/2026, 05-04-26, 05-Apr-2026, 05 Apr 26, 05APR26 (HSBC), 2026-04-05, Excel serials. */
export function parseDate(raw: string | number | undefined): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw === 'number') {
    if (raw > 30000 && raw < 80000) { // Excel serial date
      const d = new Date(Date.UTC(1899, 11, 30) + raw * 86400000)
      return d.toISOString().slice(0, 10)
    }
    return null
  }
  const s = raw.trim().toLowerCase()
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  if (m) return iso(+m[1], +m[2], +m[3])
  m = s.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2,4})\b/)
  if (m) return iso(+m[3], +m[2], +m[1])
  m = s.match(/^(\d{1,2})[-/. ]?([a-z]{3,4})[a-z]*[-/., ]*(\d{2,4})\b/)
  if (m && MONTHS[m[2]]) return iso(+m[3], MONTHS[m[2]], +m[1])
  m = s.match(/^([a-z]{3,4})[a-z]* (\d{1,2}),? (\d{4})\b/)
  if (m && MONTHS[m[1]]) return iso(+m[3], MONTHS[m[1]], +m[2])
  return null
}

/** Parses "1,23,456.78", "₹ 500", "500.00 Cr", "(200)", "-200", "200 DR". Returns null if not a number. */
export function parseAmount(raw: string | number | undefined): { value: number; sign?: 1 | -1 } | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw === 'number') return isFinite(raw) ? { value: Math.abs(raw), sign: raw < 0 ? -1 : undefined } : null
  let s = raw.trim()
  if (!s || s === '-' || s === '--') return null
  let sign: 1 | -1 | undefined
  const suffix = s.match(/\s*\(?(cr|dr)\)?\.?$/i)
  if (suffix) { sign = suffix[1].toLowerCase() === 'cr' ? 1 : -1; s = s.slice(0, suffix.index) }
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1) }
  s = s.replace(/₹|rs\.?|inr|\s/gi, '')
  if (s.startsWith('-')) { sign = -1; s = s.slice(1) } else if (s.startsWith('+')) { sign = 1; s = s.slice(1) }
  if (!/^\d[\d,]*(\.\d+)?$/.test(s)) return null
  const value = Number(s.replace(/,/g, ''))
  return isFinite(value) ? { value, sign } : null
}

/** Minimal RFC-4180 CSV parser (quotes, escaped quotes, CRLF). Detects ; or tab delimiters. */
export function parseCsv(text: string): string[][] {
  const first = text.split(/\r?\n/, 1)[0]
  const delim = [',', ';', '\t'].map(d => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const rows: string[][] = []
  let row: string[] = [], cell = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else q = false }
      else cell += c
    } else if (c === '"') q = true
    else if (c === delim) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += c
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows
}

// ---------- column detection ----------

type Role = 'date' | 'desc' | 'debit' | 'credit' | 'amount' | 'drcr' | 'balance' | 'ref'
const ROLE_PATTERNS: [Role, RegExp][] = [
  ['drcr', /^(dr\s*\/\s*cr|cr\s*\/\s*dr|debit\s*\/\s*credit|credit\s*\/\s*debit|type|txn type|d\/c|c\/d)$/],
  ['balance', /balanc|\bbal\b/],
  ['debit', /withdraw|debit|\bdr\b|paid out|money out/],
  ['credit', /deposit|credit|\bcr\b|paid in|money in/],
  ['amount', /amount|amt/],
  ['date', /date|\bdt\b/],
  ['desc', /narration|description|particular|details|remarks|transaction$|txn details/],
  ['ref', /ref|chq|cheque|instrument/],
]

export function roleOf(header: string): Role | null {
  const h = header.toLowerCase().replace(/\s+/g, ' ').trim()
  if (!h) return null
  if (/value d/.test(h)) return 'ref' // ignore value date; prefer txn date
  for (const [role, re] of ROLE_PATTERNS) if (re.test(h)) return role
  return null
}

export interface ColumnMap { date: number; desc: number; debit?: number; credit?: number; amount?: number; drcr?: number; balance?: number }

/**
 * For downloads with no header row (HSBC's CSV is just date, description, amount[, balance]):
 * works the columns out from the data. Returns index -1 so every row is read.
 */
export function guessHeader(rows: (string | number)[][]): { index: number; map: ColumnMap } | null {
  const sample = rows.filter(r => r.some(c => String(c ?? '').trim())).slice(0, 15)
  if (sample.length < 2) return null
  const width = Math.max(...sample.map(r => r.length))
  const share = (test: (c: string | number) => boolean, i: number) => sample.filter(r => r[i] !== undefined && test(r[i])).length / sample.length
  const isDate = (c: string | number) => !!parseDate(c)
  const isAmt = (c: string | number) => parseAmount(c) !== null && !parseDate(c)
  const date = [...Array(width).keys()].find(i => share(isDate, i) >= 0.8)
  if (date === undefined) return null
  const nums = [...Array(width).keys()].filter(i => i !== date && share(isAmt, i) >= 0.6)
  if (!nums.length) return null
  const text = [...Array(width).keys()].filter(i => i !== date && !nums.includes(i))
    .sort((a, b) => sample.reduce((s, r) => s + String(r[b] ?? '').length, 0) - sample.reduce((s, r) => s + String(r[a] ?? '').length, 0))
  const map: ColumnMap = { date, desc: text[0] ?? -1, amount: nums[0] }
  if (nums.length > 1) map.balance = nums.at(-1)
  return { index: -1, map }
}

/** Finds the header row (first row with a date column + an amount-ish column) and maps columns to roles. */
export function findHeader(rows: (string | number)[][]): { index: number; map: ColumnMap } | null {
  for (let i = 0; i < Math.min(rows.length, 60); i++) {
    const roles = rows[i].map(c => roleOf(String(c ?? '')))
    const at = (r: Role) => roles.indexOf(r)
    const date = at('date'), desc = at('desc')
    const debit = at('debit'), credit = at('credit'), amount = at('amount'), balance = at('balance')
    if (date < 0 || (debit < 0 && credit < 0 && amount < 0)) continue
    const map: ColumnMap = { date, desc: desc >= 0 ? desc : -1 }
    if (debit >= 0) map.debit = debit
    if (credit >= 0) map.credit = credit
    if (amount >= 0 && (debit < 0 || credit < 0)) map.amount = amount
    if (at('drcr') >= 0) map.drcr = at('drcr')
    if (balance >= 0) map.balance = balance
    if (map.desc < 0) { // fall back to the widest text column
      const widths = rows[i].map((_, c) => rows.slice(i + 1, i + 20).reduce((s, r) => s + String(r[c] ?? '').length, 0))
      const used = new Set(Object.values(map))
      map.desc = widths.map((w, c) => [w, c]).filter(([, c]) => !used.has(c)).sort((a, b) => b[0] - a[0])[0]?.[1] ?? -1
    }
    return { index: i, map }
  }
  return null
}

// ---------- categorisation ----------

const RULES: [TxnCategory, RegExp][] = [
  ['salary', /salary|sal for|payroll|\bsal\b|wages/],
  ['interest', /\bint\.?\s*(pd|paid|credit|cr)|interest|int\.coll|sb int/],
  ['refund', /refund|reversal|cashback|\brev\b/],
  ['emi', /\bemi\b|loan|ach d-|nach.*(fin|loan|bajaj|hdb)|bajaj fin|hdb fin|home fin|lic hfl|tata capital|cholamandalam|muthoot/],
  ['investment', /\bsip\b|mutual fund|\bmf\b|bse ltd|iccl|nse clearing|indian clearing|zerodha|groww|kuvera|coin by|camsonline|kfintech|nps|ppf|\brd\b inst|recurring dep|fd booked|\bsgb\b|upstox|angel one|smallcase/],
  ['credit_card', /credit card|cc payment|card bill|\bcc\s*\d|cred club|\bcred\b|billdesk.*card|autopay.*card/],
  ['insurance', /insurance|lic of india|\blic\b|policy|premium|hdfc life|icici pru|max life|star health|niva bupa|care health|acko|digit ins/],
  ['rent', /\brent\b|nobroker|housing\.com|nestaway|maintenance|society/],
  ['utilities', /electricity|bescom|msedcl|tata power|adani elec|bses|torrent power|water|\bgas\b|indane|bharat gas|hp gas|broadband|airtel|jio|vodafone|\bvi\b|bsnl|act fibernet|recharge|dth|tata play|postpaid|bill ?pay/],
  ['groceries', /bigbasket|blinkit|zepto|instamart|dmart|grofers|jiomart|more retail|reliance fresh|spencer|nature.?s basket|grocery|kirana|supermarket|milk|dairy/],
  ['food', /swiggy(?!.*instamart)|zomato|restaurant|cafe|starbucks|domino|mcdonald|kfc|pizza|eatsure|food/],
  ['shopping', /amazon|flipkart|myntra|ajio|nykaa|meesho|tata cliq|croma|reliance digital|decathlon|ikea|lenskart|shopping/],
  ['fuel', /petrol|fuel|\bhpcl\b|\biocl?\b|indian oil|bharat petro|\bbpcl\b|shell/],
  ['transport', /\buber\b|\bola\b|rapido|metro|irctc(?!.*tour)|fastag|parking|\bbus\b|redbus/],
  ['travel', /makemytrip|goibibo|cleartrip|yatra|indigo|air india|vistara|akasa|spicejet|hotel|oyo|airbnb|booking\.com/],
  ['entertainment', /netflix|prime video|hotstar|spotify|youtube|bookmyshow|pvr|inox|apple\.com|google play|steam|sonyliv|zee5/],
  ['medical', /pharma|medical|chemist|apollo|1mg|netmeds|pharmeasy|hospital|clinic|diagnostic|lab|practo|medplus/],
  ['education', /school|college|university|tuition|coaching|udemy|coursera|byju|unacademy|fees? pay/],
  ['fees', /charges|chrg|\bfee\b|\bgst\b|\btds\b|\bamc\b|sms alert|min bal|penalty|income tax|advance tax|tin\/nsdl|cbdt|directorate of treas|egras/],
  ['cash', /\batm\b|cash wdl|cash withdrawal|\bnfs\b|cwdr/],
]

/** Self-transfers: own-account moves we shouldn't count as spending or income. */
const SELF = /self|own a\/?c|to own|sweep|auto ?sweep|fd (?:liquidat|closure|matur)|trf to fd|\bfd\b.*(?:open|creat)|transfer to .*(?:saving|sb a)/

export function categorize(desc: string, amount: number): TxnCategory {
  const d = desc.toLowerCase()
  if (SELF.test(d)) return 'self'
  for (const [cat, re] of RULES) {
    if (!re.test(d)) continue
    const income = CATEGORY_META[cat].kind === 'income' || cat === 'refund'
    if (amount > 0 && !income) {
      if (cat === 'investment') return 'other_income' // MF redemption / dividend
      continue
    }
    if (amount < 0 && income) continue
    return cat
  }
  if (amount > 0) return /upi|imps|neft|rtgs|transfer|trf|\bby\b/.test(d) ? 'transfer_in' : 'other_income'
  return /upi|imps|neft|rtgs|transfer|trf|\bto\b/.test(d) ? 'transfer_out' : 'other'
}

// ---------- assembling transactions ----------

export function txnId(account: string, date: string, amount: number, desc: string, balance?: number) {
  const s = `${account}|${date}|${amount.toFixed(2)}|${desc.slice(0, 60)}|${balance ?? ''}`
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36) + s.length.toString(36)
}

export interface Parsed {
  txns: Txn[]; bank: string | null
  /** Last 4 digits of the account number printed on the statement, when found. */
  accountNo: string | null
  closing?: { date: string; balance: number }; warnings: string[]
}

const BANKS: [string, RegExp][] = [
  ['HDFC Bank', /hdfc bank/i], ['ICICI Bank', /icici bank/i], ['State Bank of India', /state bank of india|\bsbi\b/i],
  ['Axis Bank', /axis bank/i], ['Kotak Mahindra Bank', /kotak/i], ['IDFC FIRST Bank', /idfc/i], ['Yes Bank', /yes bank/i],
  ['IndusInd Bank', /indusind/i], ['Punjab National Bank', /punjab national/i], ['Bank of Baroda', /bank of baroda/i],
  ['Federal Bank', /federal bank/i], ['AU Small Finance Bank', /\bau small/i], ['Canara Bank', /canara/i], ['Union Bank', /union bank/i],
  ['HSBC', /\bhsbc\b|hongkong and shanghai/i], ['Standard Chartered', /standard chartered|\bscb\b/i], ['Citibank', /citibank|\bciti\b/i],
  ['DBS Bank', /\bdbs\b/i], ['RBL Bank', /\brbl\b|ratnakar/i], ['IDBI Bank', /\bidbi\b/i], ['Bank of India', /bank of india/i], ['Indian Bank', /indian bank\b/i],
]
export const detectBank = (text: string) => BANKS.find(([, re]) => re.test(text))?.[0] ?? null

/** Finds "Account No: XXXXXX1234"-style labels and returns the last 4 digits. */
export function detectAccountNo(text: string): string | null {
  const re = /\b(?:a\/?c|acct|account)\.?\s*(?:no|num|number|#)?\.?\s*[:\-]?\s*([0-9xX*•][0-9xX*• -]{5,24}[0-9])/gi
  for (const m of text.matchAll(re)) {
    const digits = m[1].replace(/[^0-9]/g, '')
    if (digits.length >= 4) return digits.slice(-4)
  }
  // HSBC prints the number on its own, as 123-456789-006.
  const hsbc = text.match(/\b\d{3}-\d{6}-\d{3}\b/)
  return hsbc ? hsbc[0].replace(/\D/g, '').slice(-4) : null
}

/** Marks where a new PDF page starts in the rows itemsToRows builds. */
export const PAGE_BREAK = '\u0000page'
/** Page furniture printed on every page: never part of a narration. */
const FOOTER = /closing balance includes|contents of this statement|registered office|page\s*no|statement of account|generated (on|by)|computer generated|does not require.*signature|gstin|gstn\s*:|state account branch|^this statement\.?$|hdfc bank limited|state account no|customer id|ifsc|micr|branch (code|address)|nomination|a\/c open date|account (status|type)|^\*/i

/**
 * Reads a statement with no usable column header by following its running balance, as
 * HSBC's scanned statements need: "BALANCE BROUGHT FORWARD", then for each transaction a
 * date line, a few description lines, and a line ending in amount + new balance. Whether the
 * balance went up or down says if it was a deposit or a withdrawal; a row where neither adds
 * up (an OCR misread) is left out and reported, never guessed.
 */
export function parseByBalance(rows: (string | number)[][], account = 'Bank account'): Omit<Parsed, 'bank' | 'accountNo'> | null {
  const text = (r: (string | number)[]) => r.map(c => String(c ?? '').trim()).filter(Boolean)
  const amountsAtEnd = (cells: string[]) => {
    // Last two cells as amount + balance, e.g. "1,234.00 | 56,789.00" (also both in one cell)
    const parts = cells.join(' ').split(/\s+/).filter(Boolean)
    const nums: number[] = []
    for (let i = parts.length - 1; i >= 0 && nums.length < 2; i--) {
      const a = parseAmount(parts[i])
      if (!a || !/[.,]\d{2}$/.test(parts[i].replace(/(cr|dr)$/i, ''))) break
      nums.unshift(a.sign === -1 ? -a.value : a.value)
    }
    return nums.length === 2 ? { amount: Math.abs(nums[0]), balance: nums[1], used: 2 } : null
  }
  const dateOnly = (c: string) => c.length <= 12 && !!parseDate(c) && !/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\s+\S/.test(c)
  const close = (a: number, b: number) => Math.abs(a - b) < 0.011

  let start = rows.findIndex(r => /balance brought forward|opening balance|b\/f|brought forward/i.test(text(r).join(' ')))
  if (start < 0) return null
  const openCells = text(rows[start])
  let prev: number | null = null
  for (let i = openCells.length - 1; i >= 0 && prev === null; i--) { const a = parseAmount(openCells[i]); if (a && /\d/.test(openCells[i])) prev = a.sign === -1 ? -a.value : a.value }
  if (prev === null) return null

  const txns: Txn[] = []
  const warnings: string[] = []
  let open: { date: string; desc: string[] } | null = null
  let skipped = 0, closing: number | null = null
  for (const r of rows.slice(start + 1)) {
    if (r[0] === PAGE_BREAK) continue
    const cells = text(r)
    if (!cells.length) continue
    const line = cells.join(' ')
    if (/closing balance|balance carried forward|carried forward/i.test(line)) {
      const a = parseAmount(cells.at(-1)!); if (a) closing = a.sign === -1 ? -a.value : a.value
      break
    }
    const first = cells[0].replace(/^[^0-9a-z]+/i, '') // OCR sometimes reads a table rule as "|"
    if (dateOnly(first)) { open = { date: parseDate(first)!, desc: [] }; cells.shift() }
    if (!open) continue
    const amt = amountsAtEnd(cells)
    const words = amt ? cells.join(' ').split(/\s+/).slice(0, -amt.used).join(' ') : cells.join(' ')
    if (words && !FOOTER.test(words)) open.desc.push(words)
    if (!amt) continue
    let sign: 1 | -1 | 0 = 0
    if (close(prev + amt.amount, amt.balance)) sign = 1
    else if (close(prev - amt.amount, amt.balance)) sign = -1
    if (sign) {
      const desc = open.desc.join(' ').replace(/\s+/g, ' ').trim()
      const amount = sign * amt.amount
      txns.push({ id: txnId(account, open.date, amount, desc, amt.balance), date: open.date, desc, amount, balance: amt.balance, category: categorize(desc, amount), account })
    } else skipped++
    prev = amt.balance
    open = { date: open.date, desc: [] } // more lines under the same date belong to the next transaction
  }
  if (!txns.length && !skipped) return { txns: [], warnings: ['No transactions in this statement.'], closing: undefined }
  if (skipped) warnings.push(`${skipped} transaction${skipped === 1 ? '' : 's'} didn't add up against the running balance (probably misread) and ${skipped === 1 ? 'was' : 'were'} left out. Check them against the statement.`)
  if (closing !== null && prev !== null && !close(closing, prev)) warnings.push('The closing balance printed on the statement differs from the last balance read.')
  const last = txns.at(-1)
  const bal = closing ?? prev
  return { txns, warnings, closing: last ? { date: last.date, balance: bal } : undefined }
}

export function parseRows(rows: (string | number)[][], account = 'Bank account'): Parsed {
  const warnings: string[] = []
  const head = findHeader(rows) ?? guessHeader(rows)
  if (!head) {
    // No readable header (e.g. a scanned statement read by OCR): follow the running balance.
    const byBalance = parseByBalance(rows, account)
    if (byBalance) {
      // Bank and account from above the transactions only: narrations name other banks.
      const top = rows.slice(0, Math.max(1, rows.findIndex(r => /balance brought forward|opening balance|brought forward/i.test(r.join(' '))))).map(r => r.join(' ')).join(' ')
      return { ...byBalance, bank: detectBank(top), accountNo: detectAccountNo(top) }
    }
  }
  // Bank and account number come from the page top, not from narrations (an HSBC statement
  // can mention "HDFC BANK" in a transfer). Fall back to the first rows when there's no top.
  const top = head && head.index > 0 ? rows.slice(0, head.index) : rows.slice(0, 40)
  const flat = top.map(r => r.join(' ')).join(' ')
  const bank = detectBank(flat)
  const accountNo = detectAccountNo(flat)
  if (!head) return { txns: [], bank, accountNo, warnings: ['Could not find the transactions table (no Date / Amount header).'] }
  const { map } = head

  type Raw = { date: string; desc: string; mag: number; sign?: 1 | -1; balance?: number }
  const raws: Raw[] = []
  let pageTop = false // between a page break and that page's first transaction: page header lines
  for (const r of rows.slice(head.index + 1)) {
    if (r[0] === PAGE_BREAK) { pageTop = true; continue }
    const cell = (i?: number) => (i === undefined || i < 0 ? undefined : r[i])
    const date = parseDate(cell(map.date) as string | number)
    const desc = String(cell(map.desc) ?? '').replace(/\s+/g, ' ').trim()
    if (!date) {
      const line = r.join(' ').replace(/\s+/g, ' ').trim()
      // A short summary heading ends the table. Long lines that merely mention "closing balance"
      // (HDFC prints one at the foot of every page) don't.
      if (raws.length && /^(statement summary|grand total|end of statement|closing balance)\b/i.test(line) && line.split(' ').length <= 8) break
      if (pageTop || FOOTER.test(line) || /opening balance/i.test(line)) continue
      // Continuation of a wrapped narration line
      const last = raws.at(-1)
      if (last && desc && !r.some((c, i) => i !== map.desc && parseAmount(c as string))) last.desc = `${last.desc} ${desc}`.trim()
      continue
    }
    pageTop = false
    let mag = 0, sign: 1 | -1 | undefined
    const dr = parseAmount(cell(map.debit) as string), cr = parseAmount(cell(map.credit) as string)
    if (dr && dr.value) { mag = dr.value; sign = -1 }
    else if (cr && cr.value) { mag = cr.value; sign = 1 }
    else if (map.amount !== undefined) {
      const a = parseAmount(cell(map.amount) as string)
      if (a) {
        mag = a.value; sign = a.sign
        const t = String(cell(map.drcr) ?? '').trim().toLowerCase()
        if (t) sign = /^(d|dr|debit|withdrawal)/.test(t) ? -1 : 1
      }
    }
    if (!mag) continue
    const bal = parseAmount(cell(map.balance) as string)
    const balance = bal ? (bal.sign === -1 ? -bal.value : bal.value) : undefined
    raws.push({ date, desc, mag, sign, balance })
  }

  // A single amount column that writes debits with a minus (HSBC CSV): no sign means credit.
  if (map.amount !== undefined && map.drcr === undefined && raws.some(r => r.sign === -1) && !raws.some(r => r.sign === 1))
    raws.forEach(r => { if (!r.sign) r.sign = 1 })
  // Resolve unsigned amounts from the running balance: balance = older row's balance ± amount.
  const newestFirst = raws.length > 1 && raws[0].date > raws.at(-1)!.date
  const close = (a: number, b: number) => Math.abs(a - b) < 0.011
  raws.forEach((x, i) => {
    if (x.sign || x.balance === undefined) return
    for (const older of [newestFirst ? raws[i + 1] : raws[i - 1]]) {
      if (older?.balance === undefined) continue
      if (close(older.balance + x.mag, x.balance)) { x.sign = 1; return }
      if (close(older.balance - x.mag, x.balance)) { x.sign = -1; return }
    }
  })
  const good = raws.filter(r => r.sign).map(r => ({ ...r, amount: r.sign! * r.mag }))
  if (good.length < raws.length) warnings.push(`${raws.length - good.length} rows skipped: couldn't tell debit from credit.`)

  // Statements are sometimes newest-first. Normalise to oldest-first.
  if (newestFirst) good.reverse()

  const txns: Txn[] = good.map(r => ({
    id: txnId(account, r.date, r.amount, r.desc, r.balance),
    date: r.date, desc: r.desc, amount: Math.round(r.amount * 100) / 100, balance: r.balance,
    category: categorize(r.desc, r.amount), account,
  }))
  const lastBal = [...txns].reverse().find(t => t.balance !== undefined)
  return { txns, bank, accountNo, warnings, closing: lastBal ? { date: lastBal.date, balance: lastBal.balance! } : undefined }
}

// ---------- PDF text → grid ----------

export interface TextItem { str: string; x: number; y: number; w: number; page: number }

/** Groups positioned text into lines, then into cells aligned under the table header's columns. */
export function itemsToRows(items: TextItem[]): string[][] {
  const lines: TextItem[][] = []
  const sorted = [...items].filter(i => i.str.trim()).sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x)
  for (const it of sorted) {
    const line = lines.at(-1)
    if (line && line[0].page === it.page && Math.abs(line[0].y - it.y) < 3) line.push(it)
    else lines.push([it])
  }
  lines.forEach(l => l.sort((a, b) => a.x - b.x))

  // Merge neighbouring fragments on a line into cells (gap smaller than ~1 space).
  const cellsOf = (line: TextItem[], gap = 4) => {
    const out: { str: string; x0: number; x1: number }[] = []
    for (const it of line) {
      const last = out.at(-1)
      if (last && it.x - last.x1 < gap) { last.str += (it.x - last.x1 > 0.5 ? ' ' : '') + it.str; last.x1 = it.x + it.w }
      else out.push({ str: it.str, x0: it.x, x1: it.x + it.w })
    }
    return out.map(c => ({ ...c, str: c.str.trim() }))
  }

  const headerIdx = lines.findIndex(l => {
    const roles = cellsOf(l).map(c => roleOf(c.str))
    return roles.includes('date') && (roles.includes('balance') || roles.includes('debit') || roles.includes('amount'))
  })
  if (headerIdx < 0) return lines.map(l => cellsOf(l).map(c => c.str))

  const header = cellsOf(lines[headerIdx])
  const centers = header.map(h => (h.x0 + h.x1) / 2)
  const byOverlap = (c: { x0: number; x1: number }) => {
    let best = -1, bestOverlap = 0
    header.forEach((h, i) => {
      const ov = Math.min(h.x1, c.x1) - Math.max(h.x0, c.x0)
      if (ov > bestOverlap) { bestOverlap = ov; best = i }
    })
    if (best >= 0) return best
    const mid = (c.x0 + c.x1) / 2
    return centers.reduce((b, x, i) => (Math.abs(x - mid) < Math.abs(centers[b] - mid) ? i : b), 0)
  }
  const isNum = (t: string) => parseAmount(t) !== null && !parseDate(t)

  const body = lines.slice(headerIdx + 1)
    .map(l => ({ page: l[0].page, cells: cellsOf(l, 3) }))
    .filter(({ cells }) => cells.map(c => roleOf(c.str)).filter(Boolean).length < 3) // drop repeated headers on later pages

  // Amounts are right-aligned, so learn each numeric column's right edge from rows that map cleanly,
  // then snap every number to the column whose edge it lines up with. Short numbers that sit
  // between two headers otherwise land in the wrong column.
  const edges: number[][] = header.map(() => [])
  for (const { cells } of body) for (const c of cells) if (isNum(c.str)) edges[byOverlap(c)].push(c.x1)
  const anchor = edges.map(e => {
    if (e.length < 3) return null
    const r = e.map(x => Math.round(x)).sort((m, n) => m - n)
    return r[Math.floor(r.length / 2)]
  })

  const out: string[][] = lines.slice(0, headerIdx).map(l => cellsOf(l).map(c => c.str))
  out.push(header.map(h => h.str))
  let page = lines[headerIdx][0].page
  for (const { page: pg, cells } of body) {
    if (pg !== page) { out.push([PAGE_BREAK]); page = pg }
    const row = header.map(() => '')
    for (const c of cells) {
      let col = byOverlap(c)
      if (isNum(c.str)) {
        let best = -1, dist = 8
        anchor.forEach((x, i) => { if (x !== null && Math.abs(x - c.x1) < dist) { dist = Math.abs(x - c.x1); best = i } })
        if (best >= 0) col = best
      }
      row[col] = row[col] ? `${row[col]} ${c.str}` : c.str
    }
    out.push(row)
  }
  return out
}

// ---------- analysis ----------

export interface Recurring { desc: string; amount: number; months: number; category: TxnCategory }
export interface Summary {
  from: string; to: string; months: number
  monthlyIncome: number; essential: number; other: number; emi: number; invest: number
  byCategory: { category: TxnCategory; monthly: number; total: number; count: number }[]
  recurring: Recurring[]
}

export const normDesc = (d: string) => d.toLowerCase().replace(/[0-9]{4,}/g, '').replace(/[^a-z ]/g, ' ').split(/\s+/).filter(w => w.length > 2).slice(0, 4).join(' ')

export function summarize(txns: Txn[]): Summary | null {
  if (!txns.length) return null
  const sorted = [...txns].sort((a, b) => a.date.localeCompare(b.date))
  const from = sorted[0].date, to = sorted.at(-1)!.date
  const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1
  const months = Math.max(1, days / 30.44)

  const cats = new Map<TxnCategory, { total: number; count: number }>()
  for (const t of sorted) {
    const c = cats.get(t.category) ?? { total: 0, count: 0 }
    c.total += Math.abs(t.amount); c.count++
    cats.set(t.category, c)
  }
  const byCategory = [...cats].map(([category, v]) => ({ category, total: v.total, count: v.count, monthly: v.total / months }))
    .sort((a, b) => b.monthly - a.monthly)
  const sumKind = (k: string) => byCategory.filter(c => CATEGORY_META[c.category].kind === k).reduce((s, c) => s + c.monthly, 0)

  // Recurring debits: same payee key and amount within 2%, in ≥ 2 different months.
  const groups = new Map<string, Txn[]>()
  for (const t of sorted) {
    if (t.amount >= 0) continue
    const key = normDesc(t.desc) + '|' + Math.round(Math.log(-t.amount) / Math.log(1.02))
    groups.set(key, [...(groups.get(key) ?? []), t])
  }
  const recurring: Recurring[] = [...groups.values()]
    .map(g => ({ g, m: new Set(g.map(t => t.date.slice(0, 7))).size }))
    .filter(({ g, m }) => m >= 2 && -g[0].amount >= 500)
    .map(({ g, m }) => ({ desc: g.at(-1)!.desc, amount: -g.at(-1)!.amount, months: m, category: g.at(-1)!.category }))
    .sort((a, b) => b.amount - a.amount)

  return {
    from, to, months,
    monthlyIncome: sumKind('income'), essential: sumKind('essential'), other: sumKind('other'),
    emi: sumKind('emi'), invest: sumKind('invest'), byCategory, recurring,
  }
}

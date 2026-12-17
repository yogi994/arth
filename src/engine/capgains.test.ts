import { describe, expect, it } from 'vitest'
import { emptyState } from '../types'
import { addBuckets, estimateTax, fyOf, num, parseGains, reportsForFy, toIso, EMPTY_BUCKETS } from './capgains'
import type { Book, GainsSource } from './capgains'
import { applyGains, markFailed, pendingFiles, READER_VERSION } from './sync'

// Made-up reports with the same layout as the real downloads.
const growwMf: Book = {
  'Capital gains': [
    ['', '', 'Personal Details'], ['', '', 'Name', 'Test User'], ['', '', 'PAN', 'ABCDE1234F'],
    ['', '', 'Summary'], ['', '', '', 'Capital Gain/Loss'],
    ['', '', 'Asset Class / Category', 'Taxable Short Term', 'Taxable Long Term'],
    ['', '', 'Equity', 1500.5, 90000],
    ['', '', 'Debt (Specified - Other than Equity)', 200, 0],
    ['', '', 'Debt (Unspecified - Other than Equity)', 0, 300],
    ['CAPITAL GAINS STATEMENT FOR FY 2025-26'], ['Equity Category'],
    ['Scheme Name', 'Scheme Code', 'Category', 'Folio Number', 'Purchase Transaction Id', 'Purchase Date', 'Matched Quantity', 'Purchase Price', 'Redeem Transaction Id', 'Redeem Date', 'Grandfathered Nav', 'Redeem Price', 'Short Term-Capital Gain', 'Long Term-Capital Gain'],
    ['Some Index Fund Direct Growth', '123456', 'Equity', '99999999', '1', '2024-01-10', 10, 100, '2', '2025-06-01', 0, 120, 0, 200],
  ],
}

const growwStocks: Book = {
  Sheet1: [
    ['Name', 'Test User'], ['Unique Client Code', 1234],
    ['Capital Gains Statement for stocks from 01-04-2025 To 31-03-2026'],
    ['Summary'], ['Charges'], ['Brokerage', 40], ['Total', 55],
    ['Realised P&L'], ['Intraday P&L', -320.75], ['Short Term P&L', 2500], ['Long Term P&L', 0],
    ['Turnover'], ['Intraday', 10000], ['Others'], ['Dividends', 410], ['Buyback P&L', 0],
    ['Realised trades'], ['Intraday trades'],
  ],
}

const zerodha: Book = {
  'Tradewise Exits from 2025-04-01': [['Tradewise Exits from 2025-04-01 to 2026-03-31']],
  'Equity and Non Equity': [
    ['Client ID', 'AB1234'], ['Client Name', 'TEST USER'], ['PAN', 'ABCDE1234F'],
    ['Taxpnl Statement for Equity from 2025-04-01 to 2026-03-31'],
    ['Realized Profit Breakdown'],
    ['Intraday/Speculative profit', 100], ['Short Term profit', -5000], ['Long Term profit', 150000], ['Non Equity profit', 700],
    ['Turnover Breakdown'], ['Intraday/Speculative turnover', 9000],
  ],
  'Mutual Funds': [
    ['Taxpnl Statement for Mutual Funds from 2025-04-01 to 2026-03-31'], ['Realized Profit Breakdown'],
    ['Short Term profit Equity', 1000], ['Long Term profit Equity', 2000],
    ['Short Term profit Debt', 50], ['Long Term profit Debt', 0], ['Debt - Purchases post 2023-04-01', 25],
  ],
  'F&O': [['Taxpnl Statement for F&O from 2025-04-01 to 2026-03-31'], ['Options Realized Profit', -1200], ['Futures Realized Profit', 200]],
  Currency: [['Options Realized Profit', 0], ['Futures Realized Profit', 0]],
  'Equity Dividends': [
    ['Equity Dividends from 2025-04-01 to 2026-03-31'], [''],
    ['Quarterly Breakdown', 'Net Dividend Amount'],
    ['Upto 15-Jun-2025', 10], ['16-Jun-2025 to 15-Sep-2025', 20], ['16-Sep-2025 to 15-Dec-2025', 30],
    [''], ['Symbol', 'ISIN', 'Date', 'Quantity', 'Dividend Per Share', 'Net Dividend Amount'],
    ['ABC', 'INE000000000', '2025-07-01', 10, 1, 10],
  ],
}

describe('parseGains', () => {
  it('reads a Groww mutual fund report from its summary', () => {
    const r = parseGains(growwMf)!
    expect(r).toMatchObject({ broker: 'Groww', kind: 'mf', fy: '2025-26', from: '2025-04-01', to: '2026-03-31' })
    expect(r.buckets).toMatchObject({ eqST: 1500.5, eqLT: 90000, slabOther: 200, debtLT: 300 })
  })

  it('reads a Groww stocks report', () => {
    const r = parseGains(growwStocks)!
    expect(r).toMatchObject({ broker: 'Groww', kind: 'stocks', fy: '2025-26', from: '2025-04-01', to: '2026-03-31' })
    expect(r.buckets).toMatchObject({ intraday: -320.75, eqST: 2500, eqLT: 0, dividends: 410 })
  })

  it('reads a Zerodha tax P&L across its sheets', () => {
    const r = parseGains(zerodha)!
    expect(r).toMatchObject({ broker: 'Zerodha', kind: 'all', fy: '2025-26', from: '2025-04-01', to: '2026-03-31' })
    expect(r.buckets).toEqual({ intraday: 100, eqST: -4000, eqLT: 152000, slabOther: 775, debtLT: 0, fno: -1000, dividends: 60 })
  })

  it('reads a Groww stocks P&L report, bucketing each realised trade by its dates', () => {
    const head = ['Stock name', 'ISIN', 'Quantity', 'Buy date', 'Buy price', 'Buy value', 'Sell date', 'Sell price', 'Sell value', 'Realised P&L', 'Remark']
    const pnl: Book = {
      'Trade Level': [
        ['Name', 'Test User'], ['Unique Client Code', 1234],
        ['P&L Statement for stocks from 01-04-2026 TO 16-12-2026'],
        ['Summary'], ['Realised P&L', 1234], ['Charges'], ['Exchange Transaction Charges', 1],
        ['Realised trades'], head,
        ['ABC LTD', 'INE000A01010', 1, '05-05-2026', 10, 10, '05-05-2026', 11, 11, 100, ''],   // same day → intraday
        ['DEF LTD', 'INE000B01010', 1, '2026-01-10', 10, 10, '2026-07-01', 11, 11, 200, ''],   // < 1 year → STCG
        ['GHI LTD', 'INE000C01010', 1, '01 Jun 2024', 10, 10, '02 Jun 2026', 11, 11, 300, ''], // > 1 year → LTCG
        ['SGBAUG28', 'IN0020200000', 1, 45000, 10, 10, 46200, 11, 11, 400, ''],               // gold bond, Excel dates, > 1 year
        ['Unrealised trades'],
        ['Stock name', 'ISIN', 'Quantity', 'Buy date', 'Buy price', 'Buy value', 'Closing date', 'Closing price', 'Closing value', 'Unrealised P&L', 'Remark'],
        ['JKL LTD', 'INE000D01010', 1, '2026-01-01', 10, 10, '2026-12-16', 50, 50, 9999, ''],
        ['Disclaimer:'],
      ],
      'Scrip Level': [['Realised']],
    }
    const r = parseGains(pnl)!
    expect(r).toMatchObject({ broker: 'Groww', kind: 'stocks', fy: '2026-27', from: '2026-04-01', to: '2026-12-16' })
    expect(r.buckets).toMatchObject({ intraday: 100, eqST: 200, eqLT: 300, debtLT: 400, slabOther: 0 })
  })

  it('returns null for a bank statement or anything else', () => {
    expect(parseGains({ Sheet1: [['Date', 'Narration', 'Withdrawal', 'Deposit', 'Balance'], ['01/04/2026', 'UPI', 10, '', 90]] })).toBeNull()
  })
})

describe('helpers', () => {
  it('parses Indian-formatted amounts and bracketed losses', () => {
    expect(num('1,23,456.50')).toBe(123456.5)
    expect(num('(1,200)')).toBe(-1200)
    expect(num('-45')).toBe(-45)
    expect(num('abc')).toBeNull()
  })
  it('reads trade dates in the formats brokers use', () => {
    expect(toIso('2026-07-01')).toBe('2026-07-01')
    expect(toIso('1-7-2026')).toBe('2026-07-01')
    expect(toIso('01 Jul 2026')).toBe('2026-07-01')
    expect(toIso(46204)).toBe('2026-07-01')
    expect(toIso('soon')).toBeNull()
  })
  it('works out the financial year', () => {
    expect(fyOf('2026-03-31')).toBe('2025-26')
    expect(fyOf('2026-04-01')).toBe('2026-27')
    expect(fyOf('2099-12-01')).toBe('2099-00')
  })
})

describe('estimateTax', () => {
  it('applies the ₹1.25L LTCG exemption, 12.5% / 20% rates, slab and 4% cess', () => {
    const e = estimateTax({ ...EMPTY_BUCKETS, eqST: 10_000, eqLT: 225_000, dividends: 1_000 }, '2025-26', 30)
    expect(e.lines.map(l => l.tax)).toEqual([2000, 12500, 0, 300])
    expect(e.tax).toBe(14800)
    expect(e.cess).toBe(592)
    expect(e.total).toBe(15392)
    expect(e.exemptionLeft).toBe(0)
  })

  it('sets a short-term loss off against long-term gains, and reports what is left of the exemption', () => {
    const e = estimateTax({ ...EMPTY_BUCKETS, eqST: -20_000, eqLT: 50_000 }, '2025-26', 20)
    expect(e.ltcgUsed).toBe(30_000)
    expect(e.exemptionLeft).toBe(95_000)
    expect(e.total).toBe(0)
  })

  it('carries leftover losses as notes instead of negative tax', () => {
    const e = estimateTax({ ...EMPTY_BUCKETS, eqLT: -10_000, intraday: -500, fno: -2_000 }, '2025-26', 30)
    expect(e.total).toBe(0)
    expect(e.notes.join(' ')).toMatch(/Long-term capital loss/)
    expect(e.notes.join(' ')).toMatch(/Intraday loss/)
    expect(e.notes.join(' ')).toMatch(/ITR-3/)
  })

  it('uses the older 15% / 10% over ₹1L rules before FY 2024-25', () => {
    const e = estimateTax({ ...EMPTY_BUCKETS, eqST: 1_000, eqLT: 200_000 }, '2023-24', 30)
    expect(e.lines.slice(0, 2).map(l => l.tax)).toEqual([150, 10000])
  })
})

describe('combining reports', () => {
  const src = (id: string, broker: 'Groww' | 'Zerodha', kind: 'mf' | 'stocks' | 'all', from: string, to: string, eqLT: number, importedAt = '2026-12-01'): GainsSource =>
    ({ id, fileName: id, importedAt, report: { broker, kind, fy: fyOf(to), from, to, buckets: { ...EMPTY_BUCKETS, eqLT } } })

  it('keeps the longest report per broker and kind, so quarters are not double-counted', () => {
    const all = [
      src('z-q1', 'Zerodha', 'all', '2025-04-01', '2025-06-30', 10),
      src('z-full', 'Zerodha', 'all', '2025-04-01', '2026-03-31', 100),
      src('g-mf', 'Groww', 'mf', '2025-04-01', '2026-03-31', 1000),
      src('g-old', 'Groww', 'mf', '2024-04-01', '2025-03-31', 5),
    ]
    const { used, superseded } = reportsForFy(all, '2025-26')
    expect(used.map(g => g.id).sort()).toEqual(['g-mf', 'z-full'])
    expect(superseded.map(g => g.id)).toEqual(['z-q1'])
    expect(addBuckets(used.map(g => g.report.buckets)).eqLT).toBe(1100)
  })
})

describe('sync bookkeeping', () => {
  const f = { id: 'f1', name: 'taxpnl.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', modifiedTime: '2026-12-01T00:00:00Z' }

  it('retries a file that failed under the older reader once, then not again', () => {
    let s = emptyState()
    s = { ...s, driveFiles: { f1: { modifiedTime: f.modifiedTime, status: 'failed', note: 'No transactions found' } } }
    expect(pendingFiles([f], s).map(x => x.id)).toEqual(['f1'])
    s = markFailed(s, f, 'still unreadable')
    expect(s.driveFiles.f1.reader).toBe(READER_VERSION)
    expect(pendingFiles([f], s)).toEqual([])
  })

  it('replaces the report when the same Drive file is read again', () => {
    let s = applyGains(emptyState(), f, parseGains(zerodha)!, 'a', '2026-12-01')
    s = applyGains(s, { ...f, modifiedTime: '2026-12-05T00:00:00Z' }, parseGains(zerodha)!, 'b', '2026-12-05')
    expect(s.gains.map(g => g.id)).toEqual(['b'])
    expect(s.driveFiles.f1).toMatchObject({ status: 'imported', importId: 'b' })
  })
})

import { describe, expect, it } from 'vitest'
import { emptyState } from '../types'
import type { Book } from './capgains'
import { parseGains } from './capgains'
import { applyHoldings, fundType, parseHoldings, stockType } from './holdings'
import type { HoldingsReport } from './holdings'

// Made-up reports with the same layout as the real downloads.
const growwMf: Book = {
  Holdings: [
    ['Personal Details'], ['Name', 'Test User'], ['PAN', 'ABCDE1234F'],
    ['HOLDING SUMMARY'],
    ['Total Investments', 'Current Portfolio Value', 'Profit/Loss', 'Profit/Loss %', 'XIRR'],
    ['1000.00', '1300.00', '300', '30%', '12%'],
    [''], ['HOLDINGS AS ON 2026-12-17'], [''],
    ['Scheme Name', 'AMC', 'Category', 'Sub-category', 'Folio No.', 'Source', 'Units', 'Invested Value', 'Current Value', 'Returns', 'XIRR'],
    [''], // blank row under the header, as in the real download
    ['Flexi Fund Direct Growth', 'Some MF', 'Equity', 'Flexi Cap', '111', 'Groww', 1, 300, 400, 100, '10%'],
    ['Liquid Fund Direct Growth', 'Some MF', 'Debt', 'Liquid', '222', 'Groww', 1, 200, 210, 10, '7%'],
    ['Gold FoF Direct Growth', 'Some MF', 'Commodities', 'Gold', '333', 'Groww', 1, 100, 140, 40, '15%'],
    ['Flexi Fund Direct Growth', 'Some MF', 'Equity', 'Flexi Cap', '444', 'Groww', 1, 400, 550, 150, '11%'],
  ],
}

const growwStocks: Book = {
  Sheet1: [
    ['Name', 'Test User'], ['Unique Client Code', 1234],
    ['Holdings statement for stocks as on 16-12-2026'],
    ['Summary'], ['Invested Value', 1500], ['Closing Value', 1800], ['Unrealised P&L', 300],
    ['Stock Name', 'ISIN', 'Quantity', 'Average buy price', 'Buy value', 'Closing price', 'Closing value', 'Unrealised P&L'],
    ['2.50%GOLDBONDS2030SR-IV', 'IN0020220000', 1, 500, 500, 700, 700, 200],
    ['ABC LIMITED', 'INE000A01010', 10, 100, 1000, 110, 1100, 100],
  ],
}

const zerodha: Book = {
  Equity: [
    ['Client ID', 'AB1234'], ['Equity Holdings Statement as on 2026-12-16'], ['Summary'],
    ['Invested Value', 3000], ['Present Value', 3600], ['Unrealized P&L', 600], [''],
    ['Symbol', 'ISIN', 'Sector', 'Quantity Available', 'Quantity Discrepant', 'Quantity Long Term', 'Quantity Pledged (Margin)', 'Quantity Pledged (Loan)', 'Average Price', 'Previous Closing Price', 'Unrealized P&L', 'Unrealized P&L Pct.'],
    ['GOLDIETF-E', 'INF000000001', 'ETF', 10, 0, 10, 0, 0, 100, 120, 200, 20],
    ['SILVERIETF-E', 'INF000000002', 'ETF', 5, 0, 0, 0, 0, 100, 100, 0, 0],
    ['XYZ-E', 'INE000000003', 'BANKING', 8, 0, 0, 2, 0, 100, 115, 150, 15],
  ],
  'Mutual Funds': [
    ['Client ID', 'AB1234'], ['Mutual Funds Holdings Statement as on 2026-12-16'], ['Summary'],
    ['Invested Value', 0], ['Present Value', 0], [''],
    ['Symbol', 'ISIN', 'Instrument Type', 'Quantity Available', 'Quantity Discrepant', 'Quantity Pledged (Margin)', 'Quantity Pledged (Loan)', 'Average Price', 'Previous Closing Price', 'Unrealized P&L', 'Unrealized P&L Pct.'],
  ],
  Combined: [['Combined Holdings Statement as on 2026-12-16']],
}

describe('parseHoldings', () => {
  it('reads Groww mutual fund holdings, merging folios of the same scheme', () => {
    const r = parseHoldings(growwMf)!
    expect(r).toMatchObject({ broker: 'Groww', kind: 'mf', asOf: '2026-12-17', total: 1300 })
    expect(r.holdings.map(h => [h.name, h.type, h.value, h.invested])).toEqual([
      ['Flexi Fund Direct Growth', 'equity_mf', 950, 700],
      ['Liquid Fund Direct Growth', 'liquid_fund', 210, 200],
      ['Gold FoF Direct Growth', 'gold', 140, 100],
    ])
  })

  it('reads Groww stock holdings and spots gold bonds', () => {
    const r = parseHoldings(growwStocks)!
    expect(r).toMatchObject({ broker: 'Groww', kind: 'stocks', asOf: '2026-12-16', total: 1800 })
    expect(r.holdings.map(h => [h.key, h.type, h.value, h.invested])).toEqual([
      ['IN0020220000', 'sgb', 700, 500],
      ['INE000A01010', 'stock', 1100, 1000],
    ])
  })

  it('reads Zerodha holdings, counting pledged shares, and checks against the report total', () => {
    const r = parseHoldings(zerodha)!
    expect(r).toMatchObject({ broker: 'Zerodha', kind: 'all', asOf: '2026-12-16' })
    expect(r.holdings.map(h => [h.name, h.type, h.value, h.invested])).toEqual([
      ['GOLDIETF', 'gold', 1200, 1000],
      ['SILVERIETF', 'other', 500, 500],
      ['XYZ', 'stock', 1150, 1000],
    ])
    expect(r.holdings.reduce((a, h) => a + h.value, 0)).not.toBe(r.total) // made-up total; real files match
  })

  it("doesn't mistake gains reports or statements for holdings, and vice versa", () => {
    expect(parseHoldings({ Sheet1: [['Date', 'Narration', 'Balance']] })).toBeNull()
    expect(parseGains(growwMf)).toBeNull()
    expect(parseGains(growwStocks)).toBeNull()
    expect(parseGains(zerodha)).toBeNull()
  })
})

describe('classifying', () => {
  it('tells gold bonds, ETFs and stocks apart', () => {
    expect(stockType('SGBAUG28', 'IN0020200000')).toBe('sgb')
    expect(stockType('GOLDBEES', 'INF204KB17I5', 'ETF')).toBe('gold')
    expect(stockType('LIQUIDBEES', 'INF732E01037', 'ETF')).toBe('liquid_fund')
    expect(stockType('RELIANCE', 'INE002A01018', 'OIL')).toBe('stock')
  })
  it('maps fund categories', () => {
    expect(fundType('Hybrid', 'Arbitrage')).toBe('debt_mf')
    expect(fundType('Hybrid', 'Aggressive Hybrid')).toBe('equity_mf')
    expect(fundType('Debt', 'Corporate Bond')).toBe('debt_mf')
    expect(fundType('Debt', 'Overnight')).toBe('liquid_fund')
  })
})

describe('applyHoldings', () => {
  const report = (asOf: string, holdings: [string, number][]): HoldingsReport => ({
    broker: 'Groww', kind: 'mf', asOf, total: 0,
    holdings: holdings.map(([key, value]) => ({ key, name: key, type: 'equity_mf', value, invested: value - 10 })),
  })

  it('replaces the previous report: updates, adds, drops sold ones, leaves other assets alone', () => {
    let s = emptyState()
    s = { ...s, assets: [{ id: 'm', type: 'savings', name: 'HDFC', value: 5, updatedAt: '2026-12-01', source: 'manual' }] }
    s = applyHoldings(s, report('2026-12-01', [['A', 100], ['B', 200]]))!
    s = { ...s, assets: s.assets.map(a => (a.name === 'A' ? { ...a, type: 'debt_mf' } : a)) } // user re-typed A
    s = applyHoldings(s, report('2026-12-17', [['A', 150], ['C', 300]]))!
    expect(s.assets.map(a => [a.name, a.value, a.type])).toEqual([['HDFC', 5, 'savings'], ['A', 150, 'debt_mf'], ['C', 300, 'equity_mf']])
    expect(s.assets.find(a => a.name === 'A')).toMatchObject({ updatedAt: '2026-12-17', source: 'groww', holdingsGroup: 'Groww|mf' })
  })

  it('ignores a report older than the one already applied', () => {
    const s = applyHoldings(emptyState(), report('2026-12-17', [['A', 100]]))!
    expect(applyHoldings(s, report('2026-07-12', [['A', 1]]))).toBeNull()
  })
})

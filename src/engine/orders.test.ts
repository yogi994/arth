import { describe, expect, it } from 'vitest'
import type { Asset } from '../types'
import type { Book } from './capgains'
import { fundHistories, lotsByScheme, mergeOrders, parseOrders, withOrderFlows } from './orders'
import { redeemSummary, redeemability } from './redeem'

const file = (from: string, to: string, rows: (string | number)[][]): Book => ({
  Transactions: [
    ['Personal Details'], ['Name', 'Test User'], ['PAN', 'ABCDE1234F'], [''], [''], [''],
    [`TRANSACTIONS FROM ${from} TO ${to}`], [''],
    ['Scheme Name', 'Transaction Type', 'Units', 'NAV', 'Amount', 'Date'], [''], [''],
    ...rows,
  ],
})
const ELSS = 'Mirae Asset ELSS Tax Saver Fund Direct Growth'
const FLEXI = 'Parag Parikh Flexi Cap Fund Direct Growth'

const y1 = file('Apr 01 2022', 'Mar 31 2023', [
  [ELSS, 'PURCHASE', '10', '100', '1,000', '10 Jan 2023'],
  [ELSS, 'PURCHASE', '10', '100', '1,000', '10 Feb 2023'],
])
const y2 = file('Apr 01 2025', 'Mar 31 2026', [
  [ELSS, 'PURCHASE', '20', '100', '2,000', '10 Jan 2026'],
  [ELSS, 'REDEEM', '5', '150', '750', '15 Feb 2026'],
  [FLEXI, 'PURCHASE', '30', '50', '1,500', '01 May 2025'],
  [FLEXI, 'PURCHASE', '10', '50', '500', '01 Mar 2026'],
])
const empty = file('Apr 01 2019', 'Mar 31 2020', [['NO TRANSACTIONS FOUND', '', '', '', '', '']])

describe('parseOrders', () => {
  it('reads a Groww order history file', () => {
    const r = parseOrders(y2)!
    expect(r).toMatchObject({ broker: 'Groww', from: '2025-04-01', to: '2026-03-31' })
    expect(r.orders[1]).toEqual({ scheme: ELSS, type: 'sell', units: 5, amount: 750, date: '2026-02-15' })
  })
  it('accepts a year with no transactions', () => {
    expect(parseOrders(empty)).toMatchObject({ from: '2019-04-01', orders: [] })
  })
})

describe('lots', () => {
  it('uses up the oldest units first and drops duplicates from overlapping files', () => {
    const orders = mergeOrders([parseOrders(y1)!, parseOrders(y2)!, parseOrders(y2)!])
    expect(orders).toHaveLength(6)
    const lots = lotsByScheme(orders).get('miraeassetelsstaxsaverfunddirectgrowth')!
    expect(lots.map(l => [l.date, l.units])).toEqual([['2023-01-10', 5], ['2023-02-10', 10], ['2026-01-10', 20]])
  })
})

describe('with holdings', () => {
  const asset = (name: string, value: number): Asset => ({ id: name, type: 'equity_mf', name, value, updatedAt: '2026-12-17', holdingsGroup: 'Groww|mf' })
  const s = {
    assets: [asset(ELSS, 7000), asset(FLEXI, 4000)],
    orders: [y1, y2].map((b, i) => ({ id: String(i), fileName: 'f', importedAt: '2026-12-17', report: parseOrders(b)! })),
  }
  const hist = fundHistories(s)

  it('splits ELSS into redeemable-now and locked, with dates', () => {
    const r = redeemability(s.assets[0], '2026-12-17', hist.get(ELSS))
    // 15 of 35 units unlocked (Jan/Feb 2023 lots): 15/35 × ₹7,000 = ₹3,000.
    expect(r).toMatchObject({ status: 'partly', date: '2029-01-10', nowValue: 3000 })
    expect(r.label).toMatch(/₹3,000 redeemable now · rest on 10 Jan 2029/)
    const sum = redeemSummary(s.assets, '2026-12-17', hist)
    expect(sum.anytime).toBe(3000 + 4000)
    expect(sum.later.map(l => l.value)).toEqual([4000])
  })

  it('flags units still inside the 12-month exit-load window', () => {
    expect(redeemability(s.assets[1], '2026-12-17', hist.get(FLEXI)).note).toMatch(/₹1,000 was bought in the last 12 months.*1 Mar 2027/)
    expect(redeemability(s.assets[1], '2027-06-01', hist.get(FLEXI)).note).toMatch(/no exit load/)
  })

  it('fills XIRR cash flows from the orders', () => {
    const flex = withOrderFlows(s).find(a => a.name === FLEXI)!
    expect(flex.flows).toEqual([{ date: '2025-05-01', amount: -1500 }, { date: '2026-03-01', amount: -500 }])
  })
})

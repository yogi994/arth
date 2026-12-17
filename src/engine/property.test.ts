import { describe, expect, it } from 'vitest'
import type { Asset, Loan } from '../types'
import { equity, linkLoan, linkedLoanIds, propertyOfLoan, monthsBetween, propertyCost, propertyValue, valueAgeMonths, withoutHome } from './property'

const flat: Asset = {
  id: 'flat', type: 'real_estate', name: 'Flat', value: 12_000_000, updatedAt: '2026-12-17',
  property: { areaSqft: 1250, ratePerSqft: 9600, rateDate: '2026-06-01', costs: { price: 9_000_000, registry: 800_000, interiors: 1_500_000 }, loanId: 'hl' },
}
const homeLoan: Loan = { id: 'hl', type: 'home', name: 'Home loan', outstanding: 5_000_000, rate: 7.6, emi: 45_000, monthsLeft: 200, updatedAt: '2026-12-17' }
const car: Loan = { id: 'car', type: 'car', name: 'Car loan', outstanding: 300_000, rate: 9, emi: 10_000, monthsLeft: 30, updatedAt: '2026-12-17' }
const fund: Asset = { id: 'mf', type: 'equity_mf', name: 'Fund', value: 1_000_000, updatedAt: '2026-12-17' }

describe('property', () => {
  it('values it as area × rate and totals the cost of ownership', () => {
    expect(propertyValue(flat.property)).toBe(12_000_000)
    expect(propertyValue({ areaSqft: 1000 })).toBeNull()
    expect(propertyCost(flat.property)).toBe(11_300_000)
    expect(propertyCost({})).toBeNull()
  })

  it('shows equity after the linked loan', () => {
    expect(equity(flat, [homeLoan, car])).toMatchObject({ equity: 7_000_000, owed: 5_000_000, loans: [{ id: 'hl' }] })
    const topUp: Loan = { ...car, id: 'tu', type: 'home', name: 'Top-up', outstanding: 1_000_000 }
    expect(equity({ ...flat, property: { loanIds: ['hl', 'tu'] } }, [homeLoan, car, topUp]).equity).toBe(6_000_000)
    expect(equity({ ...flat, property: { ...flat.property, loanId: undefined } }, [homeLoan]).equity).toBe(12_000_000)
  })

  it('works out net worth without the home you live in and its loan', () => {
    const r = withoutHome({ assets: [flat, fund], loans: [homeLoan, car] })
    // 13.0M − 5.3M = 7.7M with home; without: 1.0M − 0.3M = 0.7M
    expect(r).toMatchObject({ homes: 1, homeValue: 12_000_000, homeLoans: 5_000_000, netWorth: 700_000 })
    const rented = { ...flat, property: { ...flat.property, selfOccupied: false } }
    expect(withoutHome({ assets: [rented, fund], loans: [homeLoan, car] }).homes).toBe(0)
  })

  it('knows how old the price is', () => {
    expect(monthsBetween('2026-06-01', '2026-12-17')).toBe(6)
    expect(monthsBetween('2026-06-18', '2026-12-17')).toBe(5)
    expect(valueAgeMonths(flat, '2026-12-17')).toBe(6)
  })

  it('adds renovation to the cost', () => {
    const p = { ...flat.property, improvements: [{ id: 'r', date: '2028-05-01', desc: 'Kitchen', amount: 400_000 }] }
    expect(propertyCost(p)).toBe(11_700_000)
    expect(propertyCost({ improvements: [{ id: 'r', date: '2028-05-01', desc: 'Paint', amount: 50_000 }] })).toBe(50_000)
  })

  it('links a loan to one property from the loan side', () => {
    const other: Asset = { ...flat, id: 'plot', property: {} }
    let as = linkLoan([flat, other, fund], 'hl', 'plot')
    expect(linkedLoanIds(as[0].property)).toEqual([])
    expect(linkedLoanIds(as[1].property)).toEqual(['hl'])
    expect(propertyOfLoan(as, 'hl')?.id).toBe('plot')
    as = linkLoan(as, 'hl', undefined)
    expect(propertyOfLoan(as, 'hl')).toBeUndefined()
    expect(as[2]).toBe(fund)
  })
})

import { describe, expect, it } from 'vitest'
import type { Asset, AssetType } from '../types'
import { addYears, redeemSummary, redeemability, sgbMaturityYear } from './redeem'

const T = '2026-12-17'
const asset = (type: AssetType, name: string, extra: Partial<Asset> = {}): Asset =>
  ({ id: name, type, name, value: 1000, updatedAt: T, ...extra })

describe('redeemability', () => {
  it('lets savings, liquid funds, stocks and regular funds go anytime', () => {
    for (const t of ['savings', 'liquid_fund', 'stock', 'gold', 'debt_mf'] as AssetType[]) expect(redeemability(asset(t, 'x'), T).status).toBe('anytime')
    expect(redeemability(asset('equity_mf', 'Parag Parikh Flexi Cap Fund Direct Growth'), T).status).toBe('anytime')
  })

  it('applies the 3-year ELSS lock-in from purchase dates', () => {
    const elss = (extra: Partial<Asset>) => redeemability(asset('equity_mf', 'Mirae Asset ELSS Tax Saver Fund Direct Growth', extra), T)
    expect(elss({}).label).toMatch(/add purchase dates/)
    expect(elss({ firstBuy: '2025-01-10', lastBuy: '2026-11-10' })).toMatchObject({ status: 'locked', date: '2029-11-10' })
    expect(elss({ firstBuy: '2022-06-01', lastBuy: '2026-11-10' })).toMatchObject({ status: 'partly', date: '2029-11-10' })
    expect(elss({ firstBuy: '2020-01-01', lastBuy: '2023-12-01' }).status).toBe('anytime')
  })

  it('reads gold bond maturity from the name, with early redemption 3 years before', () => {
    expect(sgbMaturityYear('2.50%GOLDBONDS2031SR-IV')).toBe(2031)
    expect(sgbMaturityYear('SGBAUG28')).toBe(2028)
    const r = redeemability(asset('sgb', '2.50%GOLDBONDS2031SR-IV'), T)
    expect(r).toMatchObject({ status: 'maturity', label: 'Matures 2031 · early from 2028' })
    expect(redeemability(asset('sgb', 'x', { maturityDate: '2031-03-14' }), T).label).toMatch(/early from 14 Mar 2028/)
  })

  it('uses FD maturity, and keeps tax-saver FDs locked', () => {
    expect(redeemability(asset('fd', 'SBI FD', { maturityDate: '2027-06-01' }), T)).toMatchObject({ status: 'maturity', date: '2027-06-01' })
    expect(redeemability(asset('fd', 'HDFC Tax Saver FD', { maturityDate: '2029-06-01' }), T).status).toBe('locked')
    expect(redeemability(asset('fd', 'Old FD', { maturityDate: '2025-01-01' }), T).status).toBe('anytime')
  })

  it('honours a hand-set lock and treats property as sell-only', () => {
    expect(redeemability(asset('stock', 'ESOP shares', { lockedUntil: '2027-04-01' }), T)).toMatchObject({ status: 'locked', date: '2027-04-01' })
    expect(redeemability(asset('stock', 'Old ESOP', { lockedUntil: '2026-01-01' }), T).status).toBe('anytime')
    expect(redeemability(asset('real_estate', 'Flat'), T).status).toBe('sell')
  })
})

describe('redeemSummary', () => {
  it('splits value into anytime / later / sell, soonest unlock first', () => {
    const r = redeemSummary([
      asset('savings', 'HDFC'),
      asset('fd', 'FD', { maturityDate: '2028-01-01' }),
      asset('equity_mf', 'Axis ELSS Tax Saver', { lastBuy: '2025-02-01' }),
      asset('real_estate', 'Flat'),
    ], T)
    expect(r.anytime).toBe(1000)
    expect(r.sell).toBe(1000)
    expect(r.later.map(l => l.asset.name)).toEqual(['FD', 'Axis ELSS Tax Saver'])
  })
  it('adds years safely across leap days', () => {
    expect(addYears('2024-02-29', 3)).toBe('2027-02-28')
    expect(addYears('2031-03-14', -3)).toBe('2028-03-14')
  })
})

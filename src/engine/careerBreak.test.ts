import { describe, expect, it } from 'vitest'
import { emptyState } from '../types'
import type { AppState, Asset } from '../types'
import { breakPlan, checklist, parkingAdvice, pots, BREAK_DEFAULTS } from './careerBreak'

const today = '2026-12-18'
const asset = (id: string, type: Asset['type'], value: number, extra: Partial<Asset> = {}): Asset => ({ id, type, name: id, value, updatedAt: today, ...extra })

function state(assets: Asset[], extra: Partial<AppState> = {}): AppState {
  const s = emptyState()
  return { ...s, ...extra, assets, profile: { ...s.profile, monthlyIncome: 300000, essentialExpenses: 60000, otherExpenses: 90000 } }
}

describe('career break', () => {
  it('orders money safest first and keeps locked money for later', () => {
    const s = state([
      asset('eq', 'equity_mf', 500000), asset('sav', 'savings', 200000), asset('fd', 'fd', 300000, { maturityDate: '2027-06-01' }),
      asset('elss', 'equity_mf', 100000, { name: 'Axis ELSS Tax Saver', lastBuy: '2025-06-01', firstBuy: '2025-06-01' }),
      asset('home', 'real_estate', 9000000),
    ])
    const p = pots(s, today)
    expect(p.map(x => x.asset.id)).toEqual(['sav', 'fd', 'eq', 'elss'])
    expect(p.find(x => x.asset.id === 'elss')!.from).toBeGreaterThan(0)
  })

  it('works out the target, the saving needed and how long the money lasts', () => {
    const s = state([asset('sav', 'savings', 600000), asset('eq', 'equity_mf', 1000000, { invested: 600000 })], {
      loans: [{ id: 'h', type: 'home', name: 'Home', outstanding: 5e6, rate: 8.5, emi: 50000, monthsLeft: 200, updatedAt: today }],
    })
    const p = breakPlan(s, { leaveIn: 6, breakMonths: 6, healthPerYear: 24000 }, today)
    // burn 60k + 90k + 2k health; need 152k + 50k EMI = 202k a month
    expect(p.burn).toBe(152000)
    expect(p.needPerMonth).toBe(202000)
    expect(p.target).toBe(202000 * 9)
    // working: 300k − 150k − 50k = 100k saved a month → 600k + 600k = 1.2M safe at leaving
    expect(p.safeAtLeave).toBe(1200000)
    expect(p.gap).toBe(202000 * 9 - 1200000)
    // 1.2M safe + 1M equity = 2.2M at 202k a month → 10 full months
    expect(p.runway).toBe(10)
    expect(p.safeRunway).toBe(6)
    expect(p.months[6].phase).toBe('break')
    expect(p.cuts.map(c => c.pct)).toEqual([25, 50])
    expect(p.cuts[1].runway!).toBeGreaterThan(p.runway!)
  })

  it('counts severance and income during the break', () => {
    const s = state([asset('sav', 'savings', 1000000)])
    const without = breakPlan(s, { leaveIn: 0, breakMonths: 6 }, today)
    const withExtra = breakPlan(s, { leaveIn: 0, breakMonths: 6, severance: 300000, incomeDuring: 50000 }, today)
    expect(withExtra.runway!).toBeGreaterThan(without.runway!)
  })

  it('gives parking advice and a dated checklist', () => {
    expect(parkingAdvice(3)).toMatch(/savings/i)
    expect(parkingAdvice(12)).toMatch(/equity/i)
    const c = checklist({ ...BREAK_DEFAULTS, leaveIn: 6 }, today, true)
    expect(c[0].month).toBe('Now')
    expect(c.some(i => /EPF/.test(i.text))).toBe(true)
  })
})

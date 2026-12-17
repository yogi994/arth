import { describe, expect, it } from 'vitest'
import { amortize, effectiveRate, emergencyFund, goalPlan, prepaymentImpact, rankLoans, surplusPlan, xirr } from './finance'
import { emptyState } from '../types'
import type { AppState, Loan } from '../types'

const loan = (o: Partial<Loan>): Loan => ({ id: Math.random().toString(), type: 'personal', name: 'L', outstanding: 100000, rate: 12, emi: 5000, monthsLeft: 24, updatedAt: '2026-01-01', ...o })

function base(): AppState {
  const s = emptyState()
  s.profile = { ...s.profile, age: 30, monthlyIncome: 100000, essentialExpenses: 40000, otherExpenses: 10000, taxRegime: 'old', taxSlabPct: 30 }
  return s
}

describe('xirr', () => {
  it('10% for a 1-year doubling-ish case', () => {
    expect(xirr([{ date: '2025-01-01', amount: -1000 }, { date: '2026-01-01', amount: 1100 }])!).toBeCloseTo(10, 0)
  })
  it('null without both signs', () => {
    expect(xirr([{ date: '2025-01-01', amount: -1000 }])).toBeNull()
  })
})

describe('amortize', () => {
  it('10L at 9% with 12,668 EMI closes in ~120 months', () => {
    const r = amortize(1000000, 9, 12668)
    expect(r.months).toBeGreaterThanOrEqual(119)
    expect(r.months).toBeLessThanOrEqual(121)
  })
  it('prepayment saves interest and months', () => {
    const r = prepaymentImpact(loan({ outstanding: 1000000, rate: 9, emi: 12668 }), 200000)
    expect(r.interestSaved).toBeGreaterThan(100000)
    expect(r.monthsSaved).toBeGreaterThan(20)
  })
})

describe('emergency fund', () => {
  it('6 months of expenses + EMIs by default', () => {
    const s = base()
    s.loans = [loan({ emi: 10000 })]
    const ef = emergencyFund(s)
    expect(ef.months).toBe(6)
    expect(ef.target).toBe(6 * 50000)
  })
  it('more months for variable income, dependents, no insurance', () => {
    const s = base()
    s.profile.incomeStable = false; s.profile.dependents = 3; s.profile.hasHealthInsurance = false
    expect(emergencyFund(s).months).toBe(12)
  })
})

describe('loans', () => {
  it('home loan in old regime gets lower effective rate', () => {
    const s = base()
    const r = effectiveRate(loan({ type: 'home', outstanding: 2000000, rate: 8.5 }), s.profile)
    expect(r.rate).toBeLessThan(8.5)
  })
  it('credit card ranked first, cheap home loan kept', () => {
    const s = base()
    s.loans = [loan({ type: 'home', name: 'Home', outstanding: 3000000, rate: 8.5, emi: 30000 }), loan({ type: 'credit_card', name: 'CC', outstanding: 50000, rate: 40, emi: 5000 })]
    const r = rankLoans(s)
    expect(r[0].loan.name).toBe('CC')
    expect(r[0].verdict).toBe('close_first')
    expect(r[1].verdict).toBe('keep')
  })
})

describe('surplus plan', () => {
  it('fills emergency fund, then kills expensive debt, then invests', () => {
    const s = base()
    s.assets = [{ id: 'a', type: 'savings', name: 'SB', value: 100000, updatedAt: '' }]
    s.loans = [loan({ type: 'personal', name: 'PL', outstanding: 100000, rate: 14, emi: 0 })]
    const { steps } = surplusPlan(s, 500000)
    expect(steps[0].kind).toBe('emergency')
    expect(steps[1].kind).toBe('loan')
    expect(steps.at(-1)!.kind).toBe('invest')
    expect(steps.reduce((a, b) => a + b.amount, 0)).toBeCloseTo(500000, 0)
  })
})

describe('goals', () => {
  it('needs a SIP when nothing is saved', () => {
    const p = goalPlan({ id: 'g', name: 'Car', target: 1000000, targetDate: '2031-11-27', saved: 0 }, new Date('2026-11-27'))
    expect(p.sip).toBeGreaterThan(10000)
    expect(p.where).toMatch(/equity/)
  })
})

describe('loan tenure labels', () => {
  it('shows months as years and months', async () => {
    const { yearsMonths, endMonth } = await import('./finance')
    expect(yearsMonths(234)).toBe('19 yr 6 mo')
    expect(yearsMonths(24)).toBe('2 yr')
    expect(yearsMonths(8)).toBe('8 mo')
    expect(yearsMonths(0)).toBe('0 mo')
    expect(endMonth(18, new Date(2026, 11, 17))).toMatch(/Jun.*2028/)
  })
})

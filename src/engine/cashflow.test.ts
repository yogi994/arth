import { describe, expect, it } from 'vitest'
import type { Txn, TxnCategory } from './statement'
import { average, fullMonths, monthly, notes, payee, topPayees } from './cashflow'

let n = 0
const t = (date: string, amount: number, category: TxnCategory, desc = 'X'): Txn => ({ id: String(n++), date, desc, amount, category, account: 'HDFC' })

const txns: Txn[] = [
  // Oct (full)
  t('2026-10-01', 150000, 'salary'), t('2026-10-02', -30000, 'rent'), t('2026-10-05', -45000, 'emi'),
  t('2026-10-06', -20000, 'investment'), t('2026-10-10', -4000, 'food', 'UPI-SWIGGY-swiggy@icici-1'),
  t('2026-10-12', -50000, 'self'), t('2026-10-20', 500, 'refund'), t('2026-10-30', -1000, 'groceries', 'UPI-BLINKIT-blinkit@hdfc'),
  // Nov (full)
  t('2026-11-01', 150000, 'salary'), t('2026-11-02', -30000, 'rent'), t('2026-11-05', -45000, 'emi'),
  t('2026-11-06', -20000, 'investment'), t('2026-11-10', -12000, 'food', 'UPI-SWIGGY-swiggy@icici-2'), t('2026-11-28', 2000, 'transfer_in'),
  // Dec (partial: ends on the 10th)
  t('2026-12-01', 150000, 'salary'), t('2026-12-10', -3000, 'food', 'UPI-ZOMATO-zomato@hdfc'),
]

describe('cash flow', () => {
  it('adds up each month, leaving out own transfers and refunds', () => {
    const [oct, nov] = monthly(txns)
    expect(oct).toMatchObject({ month: '2026-10', salary: 150000, earned: 150000, essential: 31000, other: 4000, spent: 35000, emi: 45000, invested: 20000, net: 70000 })
    expect(oct.rate).toBeCloseTo(46.67, 1)
    expect(nov).toMatchObject({ earned: 152000, otherIn: 2000, spent: 42000, net: 65000 })
  })

  it('drops a month only partly covered by statements', () => {
    expect(fullMonths(monthly(txns), txns).map(m => m.month)).toEqual(['2026-10', '2026-11'])
  })

  it('averages months', () => {
    const a = average(monthly(txns).slice(0, 2))!
    expect(a.earned).toBe(151000)
    expect(a.byCategory.food).toBe(8000)
  })

  it('finds payees and biggest spends', () => {
    expect(payee('UPI-SWIGGY-swiggy@icici-ORDER')).toBe('SWIGGY')
    expect(payee('ACH D- HDFC BANK LTD-HOME LOAN EMI')).toBe('HDFC BANK LTD')
    expect(topPayees(txns)[0]).toMatchObject({ total: 60000, category: 'rent' })
    expect(topPayees(txns).find(p => p.name === 'SWIGGY')).toMatchObject({ total: 16000, count: 2 })
  })

  it('writes notes about savings rate and jumps', () => {
    const ms = [...monthly([...txns.slice(0, 8)]), ...monthly(txns.slice(8, 14))]
    const three = [ms[0], { ...ms[0], month: '2026-09' }, ms[1]].sort((a, b) => a.month.localeCompare(b.month))
    const out = notes(three).join(' ')
    expect(out).toMatch(/You keep \d+% of what you earn/)
    expect(out).toMatch(/Eating out & delivery was ₹12,000 in November, 200% above your usual ₹4,000/)
  })
})

describe('filters and chart order', () => {
  it('narrows months by account and range, and keeps category order from all data', async () => {
    const { monthsFor, categoryOrder, byPayee, accountsOf } = await import('./cashflow')
    const two = [...txns, t('2026-10-15', -9000, 'shopping', 'UPI-AMAZON-x'), { ...t('2026-11-15', -700, 'food', 'UPI-SWIGGY-y'), account: 'HSBC' }]
    expect(accountsOf(two)).toEqual(['HDFC', 'HSBC'])
    expect(monthsFor(two, { account: 'HDFC', from: '2026-11' }).months.map(m => m.month)).toEqual(['2026-11'])
    expect(monthsFor(two, {}).months.map(m => m.month)).toEqual(['2026-10', '2026-11'])
    expect(categoryOrder(two).slice(0, 3)).toEqual(['rent', 'food', 'shopping'])
    const g = byPayee(two, x => x.category === 'food')
    expect(g[0]).toMatchObject({ name: 'SWIGGY', total: 16700 })
  })
})

describe('day-to-day top-ups', () => {
  it('works out how long each top-up lasted and the daily rate', async () => {
    const { topUps } = await import('./cashflow')
    const d = (date: string, amount: number) => t(date, amount, 'daily', 'UPI-JOHN DOE-john@sbi')
    const r = topUps([d('2026-10-01', -10000), d('2026-10-11', -6000), d('2026-10-11', -4000), d('2026-10-31', -15000), t('2026-10-05', -500, 'food', 'UPI-SWIGGY-x')])
    expect(r.list.map(x => [x.date, x.amount, x.days])).toEqual([['2026-10-01', 10000, 10], ['2026-10-11', 10000, 20], ['2026-10-31', 15000, null]])
    expect(r.count).toBe(3)
    expect(r.avgDays).toBe(15)
    expect(r.perDay).toBe(20000 / 30)
    expect(r.list[0].to).toBe('JOHN DOE')
    expect(r.perMonth).toEqual([{ month: '2026-10', total: 35000 }])
  })
})

describe('one-off payments', () => {
  it('are kept out of monthly spending and counted on their own', () => {
    const t = (id: string, amount: number, category: Txn['category']) => ({ id, date: '2026-08-10', desc: id, amount, category, account: 'A' })
    const [m] = monthly([t('sal', 300000, 'salary'), t('house', -330000, 'oneoff'), t('food', -5000, 'food')])
    expect(m.spent).toBe(5000)
    expect(m.oneoff).toBe(330000)
    expect(m.net).toBe(295000)
  })
})

describe('profile from statements', () => {
  it('fills blank income and expenses from full months, and a typed number wins', async () => {
    const { profileOf } = await import('./cashflow')
    const tx = (date: string, amount: number, category: TxnCategory): Txn => ({ id: date + amount, date, desc: 'X', amount, category, account: 'A' })
    const transactions = ['2026-08', '2026-09'].flatMap(m => [tx(`${m}-01`, 300000, 'salary'), tx(`${m}-02`, -30000, 'rent'), tx(`${m}-10`, -40000, 'daily'), tx(`${m}-28`, -80000, 'emi')])
    const profile = { age: 32, monthlyIncome: 0, essentialExpenses: 0, otherExpenses: 50000, dependents: 0, incomeStable: true, hasHealthInsurance: true, hasTermInsurance: true, taxRegime: 'new' as const, taxSlabPct: 30 }
    const p = profileOf({ profile, transactions })
    expect(p.monthlyIncome).toBe(300000)
    expect(p.essentialExpenses).toBe(30000)
    expect(p.otherExpenses).toBe(50000)
  })
})

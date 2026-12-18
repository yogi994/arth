import { describe, expect, it } from 'vitest'
import { emptyState } from '../types'
import type { Txn } from './statement'
import { average, monthly } from './cashflow'
import { applyCategories, pairTransfers } from './transfers'

const t = (id: string, account: string, date: string, amount: number, desc: string): Txn => ({ id, account, date, amount, desc, category: 'other' })

const txns: Txn[] = [
  t('sal', 'HSBC ••9006', '2026-11-02', 150000, 'TRANSFER FROM ACME TECHNOLOGIES PVT LTD'),
  t('h1', 'HSBC ••9006', '2026-11-04', -50000, 'IB HDFC BANK LTD REF 123'),
  t('d1', 'HDFC ••5170', '2026-11-05', 50000, 'NEFT CR-HSBC0400002-JOHN DOE-REF'),       // the other side, next day
  t('h2', 'HSBC ••9006', '2026-11-12', -20000, 'IB HDFC BANK LTD REF 456'),
  t('d2', 'HDFC ••5170', '2026-11-12', 20000, 'IMPS-HSBC-JOHN DOE'),
  t('x', 'HDFC ••5170', '2026-11-12', 20000, 'UPI-FRIEND-REPAID'),                     // same amount, but only one debit to pair
  t('rent', 'HDFC ••5170', '2026-11-06', -30000, 'UPI-LANDLORD-RENT'),
  t('far', 'HDFC ••5170', '2026-11-20', 50000, 'NEFT CR-SOMEONE'),                     // same amount as h1 but 16 days later
]

describe('transfers between your own accounts', () => {
  it('pairs a debit with a same-amount credit in another account within 4 days, once', () => {
    const p = pairTransfers(txns)
    expect([...p].sort()).toEqual(['d1', 'd2', 'h1', 'h2'])
  })

  it('never pairs within one account', () => {
    expect(pairTransfers([t('a', 'A', '2026-11-01', -100, 'x'), t('b', 'A', '2026-11-01', 100, 'y')]).size).toBe(0)
  })

  it('leaves transfers out of earning and spending, and shows them as moved', () => {
    const s = applyCategories({ ...emptyState(), prefs: { autoLockMin: 5, employers: ['Acme'] }, transactions: txns })
    const cat = Object.fromEntries(s.transactions.map(x => [x.id, x.category]))
    expect(cat).toMatchObject({ sal: 'salary', h1: 'self', d1: 'self', h2: 'self', d2: 'self', x: 'transfer_in', rent: 'rent' })
    const nov = average(monthly(s.transactions))!
    expect(nov.salary).toBe(150000)
    expect(nov.earned).toBe(150000 + 20000 + 50000)   // salary + friend + the unmatched far credit
    expect(nov.spent).toBe(30000)                      // rent only; the 70,000 moved to HDFC isn't spending
    expect(nov.moved).toBe(70000)
  })
})

describe('payee corrections', () => {
  it('re-files every payment to a payee, only where the direction fits', () => {
    const tx: Txn[] = [
      t('a', 'HDFC', '2026-10-03', -800, 'UPI-RAMESH KUMAR-ramesh@okicici-1'),
      t('b', 'HDFC', '2026-11-03', -650, 'UPI-RAMESH KUMAR-ramesh@okicici-2'),
      t('c', 'HDFC', '2026-11-09', 300, 'UPI-RAMESH KUMAR-ramesh@okicici-3'),   // he paid back: a credit
      t('d', 'HDFC', '2026-11-10', -5000, 'UPI-MOM-mom@okaxis'),
    ]
    let s = applyCategories({ ...emptyState(), transactions: tx })
    expect(s.transactions.map(x => x.category)).toEqual(['transfer_out', 'transfer_out', 'transfer_in', 'transfer_out'])
    s = applyCategories({ ...s, prefs: { ...s.prefs, payeeRules: { 'RAMESH KUMAR': 'groceries', MOM: 'self' } } })
    expect(s.transactions.map(x => x.category)).toEqual(['groceries', 'groceries', 'transfer_in', 'self'])
    expect(average(monthly(s.transactions.filter(x => x.date >= '2026-11')))!.spent).toBe(650)
  })
})

import { describe, expect, it } from 'vitest'
import { emptyState } from '../types'
import type { Txn } from './statement'
import { categoryWith, fromEmployer, salaryGuesses, senderOf, shortEmployer } from './salary'
import { applyCategories } from './transfers'

const t = (id: string, date: string, amount: number, desc: string, category: Txn['category'] = 'transfer_in'): Txn => ({ id, date, desc, amount, category, account: 'HDFC' })
const A = 'NEFT CR-ICIC0000104-ACME TECHNOLOGIES PRIVATE LIMITED-JOHN DOE-ICICN52026110100123'
const B = 'NEFT CR-YESB0000001-BETA MARKETPLACES PVT LTD-JOHN DOE-YESBN12026080100999'

describe('salary from employers', () => {
  it('matches employer names ignoring spaces, case and punctuation', () => {
    expect(fromEmployer(A, ['Acme Technologies'])).toBe(true)
    expect(fromEmployer(A, ['acmetechnologies'])).toBe(true)
    expect(fromEmployer(A, ['Beta'])).toBe(false)
    expect(fromEmployer(A, ['ac'])).toBe(false) // too short to trust
  })

  it('files employer credits as salary, never debits', () => {
    expect(categoryWith({ desc: A, amount: 150000 }, ['Acme'])).toBe('salary')
    expect(categoryWith({ desc: A, amount: -500 }, ['Acme'])).not.toBe('salary')
    expect(categoryWith({ desc: A, amount: 150000 }, [])).toBe('transfer_in')
  })

  it('re-files stored transactions when the list changes, both ways', () => {
    let s = { ...emptyState(), transactions: [t('1', '2026-10-01', 150000, A), t('2', '2026-08-01', 90000, B), t('3', '2026-10-05', -400, 'UPI-SWIGGY', 'food')] }
    s = applyCategories({ ...s, prefs: { ...s.prefs, employers: ['Acme', 'Beta Marketplaces'] } })
    expect(s.transactions.map(x => x.category)).toEqual(['salary', 'salary', 'food'])
    s = applyCategories({ ...s, prefs: { ...s.prefs, employers: ['Acme'] } })
    expect(s.transactions.map(x => x.category)).toEqual(['salary', 'transfer_in', 'food'])
  })

  it('finds the sender of a NEFT credit and guesses salary from repeats', () => {
    expect(senderOf(A)).toBe('ACME TECHNOLOGIES PRIVATE LIMITED')
    expect(senderOf('UPI-SWIGGY-swiggy@icici')).toBeNull()
    const txns = [t('1', '2026-09-01', 150000, A), t('2', '2026-10-01', 150000, A), t('3', '2026-10-15', 20000, 'NEFT CR-HDFC0000001-FRIEND NAME-X'), t('4', '2026-11-01', 152000, A)]
    expect(salaryGuesses(txns, [])).toEqual([{ name: 'ACME TECHNOLOGIES PRIVATE LIMITED', months: 3, typical: 150000, last: '2026-11-01' }])
    expect(salaryGuesses(txns, ['Acme'])).toEqual([])
    expect(shortEmployer('ACME TECHNOLOGIES PRIVATE LIMITED')).toBe('ACME TECHNOLOGIES')
  })
})

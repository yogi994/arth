// Salary from your employers: credits whose narration names a company you've worked for are
// counted as salary, even when the bank doesn't write "SALARY" (e.g. "NEFT CR-…-ACME PVT LTD-…").
import type { AppState } from '../types'
import type { Txn, TxnCategory } from './statement'
import { categorize } from './statement'

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** True when a credit's narration names one of your employers (spaces and punctuation ignored). */
export function fromEmployer(desc: string, employers: string[]): boolean {
  const d = norm(desc)
  return employers.some(e => { const k = norm(e); return k.length >= 3 && d.includes(k) })
}

export function categoryWith(t: Pick<Txn, 'desc' | 'amount'>, employers: string[]): TxnCategory {
  if (t.amount > 0 && employers.length && fromEmployer(t.desc, employers)) return 'salary'
  return categorize(t.desc, t.amount)
}

/** Re-files every credit after the employer list changes. Debits are left as they are. */
export function applyEmployers(s: AppState): AppState {
  const employers = s.prefs.employers ?? []
  let changed = false
  const transactions = s.transactions.map(t => {
    if (t.amount <= 0) return t
    const category = categoryWith(t, employers)
    if (category === t.category) return t
    changed = true
    return { ...t, category }
  })
  return changed ? { ...s, transactions } : s
}

const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/

/** The sender's name in an incoming NEFT / RTGS / IMPS narration, if it can be found. */
export function senderOf(desc: string): string | null {
  const d = desc.toUpperCase().replace(/\s+/g, ' ').trim()
  if (!/\b(NEFT|RTGS|IMPS|NACH|ACH)\b/.test(d)) return null
  const parts = d.split(/[-/]/).map(p => p.trim()).filter(Boolean)
  const i = parts.findIndex(p => IFSC.test(p))
  const pick = i >= 0 ? parts[i + 1] : parts.find(p => /\b(PVT|PRIVATE|LTD|LIMITED|LLP|TECHNOLOGIES|SOLUTIONS|SERVICES|INDIA)\b/.test(p))
  if (!pick || pick.length < 3 || /^\d+$/.test(pick)) return null
  return pick.replace(/\s+/g, ' ').trim()
}

export interface SalaryGuess { name: string; months: number; typical: number; last: string }

/**
 * Companies that look like they pay you a salary: the same sender crediting you at least
 * ₹15,000 in two or more different months. Ones already in your employer list are skipped.
 */
export function salaryGuesses(txns: Txn[], employers: string[]): SalaryGuess[] {
  const by = new Map<string, Txn[]>()
  for (const t of txns) {
    if (t.amount < 15000 || t.category === 'self' || t.category === 'refund') continue
    const name = senderOf(t.desc)
    if (!name || fromEmployer(name, employers)) continue
    by.set(name, [...(by.get(name) ?? []), t])
  }
  return [...by].map(([name, ts]) => {
    const amts = ts.map(t => t.amount).sort((a, b) => a - b)
    return { name, months: new Set(ts.map(t => t.date.slice(0, 7))).size, typical: amts[Math.floor(amts.length / 2)], last: ts.map(t => t.date).sort().at(-1)! }
  }).filter(g => g.months >= 2 && !/\b(SELF|OWN)\b/.test(g.name))
    .sort((a, b) => b.months - a.months || b.typical - a.typical)
}

/** Short name to save for matching: drops "PVT LTD", "PRIVATE LIMITED" and the like. */
export const shortEmployer = (name: string) =>
  name.replace(/\b(PVT|PRIVATE|LTD|LIMITED|LLP|INDIA|CO|COMPANY|THE)\b\.?/gi, '').replace(/\s+/g, ' ').trim() || name

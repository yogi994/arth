// Money moved between your own accounts (e.g. salary account → spending account) is neither
// earning nor spending. Narrations rarely say so, so the two sides are matched instead: a debit
// in one of your accounts and a credit of exactly the same amount in another, within 4 days.
import type { AppState } from '../types'
import type { Txn } from './statement'
import { categoryWith } from './salary'

const DAY = 86400000

/** Ids of transactions that are one side of a transfer between two of your accounts. */
export function pairTransfers(txns: Txn[]): Set<string> {
  const paired = new Set<string>()
  const credits = txns.filter(t => t.amount > 0).sort((a, b) => a.date.localeCompare(b.date))
  const debits = txns.filter(t => t.amount < 0).sort((a, b) => a.date.localeCompare(b.date))
  for (const d of debits) {
    const when = Date.parse(d.date)
    const match = credits.find(c => !paired.has(c.id) && c.account !== d.account
      && Math.abs(c.amount + d.amount) < 0.005
      && Date.parse(c.date) >= when - DAY && Date.parse(c.date) <= when + 4 * DAY)
    if (match) { paired.add(d.id); paired.add(match.id) }
  }
  return paired
}

/**
 * Files every transaction afresh: employer credits as salary, then both sides of a transfer
 * between your own accounts as "Own-account transfer", which no total counts.
 */
export function applyCategories(s: AppState): AppState {
  const employers = s.prefs?.employers ?? []
  const base = s.transactions.map(t => ({ t, category: categoryWith(t, employers) }))
  const own = pairTransfers(base.filter(x => x.category !== 'self').map(x => ({ ...x.t, category: x.category })))
  let changed = false
  const transactions = base.map(({ t, category }) => {
    const c = own.has(t.id) ? 'self' : category
    if (c === t.category) return t
    changed = true
    return { ...t, category: c }
  })
  return changed ? { ...s, transactions } : s
}

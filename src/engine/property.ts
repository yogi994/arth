// Real estate: value from area × today's rate, full cost of ownership, equity after the
// home loan, and net worth with and without the home you live in.
import type { AppState, Asset, Loan } from '../types'

export interface PropertyCosts { price?: number; registry?: number; interiors?: number; other?: number }

/** Work done after buying: renovation, extension, modular kitchen… adds to cost (and to tax cost when sold). */
export interface Improvement { id: string; date: string; desc: string; amount: number }

export interface Property {
  areaSqft?: number
  ratePerSqft?: number
  rateDate?: string          // when the rate was last updated
  purchaseDate?: string      // registry / possession date, for capital gains when selling
  costs?: PropertyCosts
  selfOccupied?: boolean     // the home you live in (default true)
  loanId?: string            // older single link; loanIds replaces it
  loanIds?: string[]         // loans taken for it: home loan, top-up for renovation…
  improvements?: Improvement[]
}

export const COST_LABEL: Record<keyof PropertyCosts, string> = {
  price: 'Purchase price (agreement value)',
  registry: 'Registry, stamp duty & legal',
  interiors: 'Interiors & furnishing',
  other: 'Other (brokerage, parking, club, GST…)',
}

/** Area × rate, when both are known. */
export const propertyValue = (p?: Property) =>
  p?.areaSqft && p.ratePerSqft ? Math.round(p.areaSqft * p.ratePerSqft) : null

/** Total cost of ownership, when any cost is entered. */
export function propertyCost(p?: Property): number | null {
  const c = p?.costs ?? {}
  const parts = [c.price, c.registry, c.interiors, c.other, ...(p?.improvements ?? []).map(i => i.amount)].filter((x): x is number => !!x)
  return parts.length ? parts.reduce((a, b) => a + b, 0) : null
}

export const improvementsTotal = (p?: Property) => (p?.improvements ?? []).reduce((s, i) => s + (i.amount || 0), 0)

/** Loans linked to a property (new list, or the older single link). */
export const linkedLoanIds = (p?: Property): string[] => p?.loanIds ?? (p?.loanId ? [p.loanId] : [])

/** The property a loan is linked to, if any. */
export const propertyOfLoan = (assets: Asset[], loanId: string) =>
  assets.find(a => a.type === 'real_estate' && linkedLoanIds(a.property).includes(loanId))

/** Links (or unlinks, with propertyId undefined) a loan to exactly one property. */
export function linkLoan(assets: Asset[], loanId: string, propertyId?: string): Asset[] {
  return assets.map(a => {
    if (a.type !== 'real_estate') return a
    const ids = linkedLoanIds(a.property).filter(id => id !== loanId)
    if (a.id === propertyId) ids.push(loanId)
    const before = linkedLoanIds(a.property)
    if (ids.length === before.length && ids.every((x, i) => x === before[i])) return a
    return { ...a, property: { ...a.property, loanId: undefined, loanIds: ids.length ? ids : undefined } }
  })
}

export const isHome = (a: Asset) => a.type === 'real_estate' && (a.property?.selfOccupied ?? true)

/** Whole months between two ISO dates. */
export function monthsBetween(from: string, to: string) {
  const [y1, m1, d1] = from.split('-').map(Number), [y2, m2, d2] = to.split('-').map(Number)
  return (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0)
}

/** Age of the rate (or of the value, if no rate) in months: prompts a refresh after 6. */
export function valueAgeMonths(a: Asset, today: string) {
  return monthsBetween(a.property?.rateDate ?? a.updatedAt, today)
}

/** Value minus what's still owed on the linked loan. */
export function equity(a: Asset, loans: Loan[]): { loans: Loan[]; owed: number; equity: number } {
  const ids = linkedLoanIds(a.property)
  const linked = loans.filter(l => ids.includes(l.id))
  const owed = linked.reduce((s, l) => s + l.outstanding, 0)
  return { loans: linked, owed, equity: a.value - owed }
}

/**
 * Net worth without the home(s) you live in and the loans taken for them: the money you
 * could actually put to work. Rented-out property stays in.
 */
export function withoutHome(s: Pick<AppState, 'assets' | 'loans'>) {
  const homes = s.assets.filter(isHome)
  const homeValue = homes.reduce((x, a) => x + a.value, 0)
  const loanIds = new Set(homes.flatMap(a => linkedLoanIds(a.property)))
  const homeLoans = s.loans.filter(l => loanIds.has(l.id)).reduce((x, l) => x + l.outstanding, 0)
  const assets = s.assets.reduce((x, a) => x + a.value, 0)
  const loans = s.loans.reduce((x, l) => x + l.outstanding, 0)
  return { homes: homes.length, homeValue, homeLoans, netWorth: assets - homeValue - (loans - homeLoans) }
}

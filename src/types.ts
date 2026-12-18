import type { GainsSource } from './engine/capgains'
import type { OrdersReport } from './engine/orders'
import type { Property } from './engine/property'
import type { BreakSettings } from './engine/careerBreak'
import type { TxnCategory } from './engine/statement'
import type { Txn } from './engine/statement'

export type AssetType =
  | 'savings' | 'fd' | 'rd' | 'liquid_fund'
  | 'stock' | 'equity_mf' | 'debt_mf'
  | 'gold' | 'sgb'
  | 'real_estate' | 'crypto' | 'other'

export type AssetClass = 'cash' | 'debt' | 'equity' | 'gold' | 'real_estate' | 'crypto' | 'other'

export interface CashFlow { date: string; amount: number } // amount < 0 = money invested, > 0 = money withdrawn

export interface Asset {
  id: string
  type: AssetType
  name: string
  value: number               // current value in INR
  invested?: number           // total invested (for simple gain)
  rate?: number               // annual interest % (FD/RD/savings)
  maturityDate?: string
  lockedUntil?: string        // can't be redeemed before this (set by hand)
  firstBuy?: string           // ELSS: first and last purchase dates, for the 3-year lock-in
  lastBuy?: string
  property?: Property         // real estate: area × rate, costs, home loan
  flows?: CashFlow[]          // dated investments/withdrawals, used for XIRR
  updatedAt: string
  source?: 'manual' | 'zerodha' | 'groww' | 'cas' | 'statement'
  /** Set on assets from a broker holdings report ("Groww|mf"); the next report of that group replaces them. */
  holdingsGroup?: string
}

export type LoanType = 'home' | 'car' | 'personal' | 'education' | 'credit_card' | 'gold' | 'other'

export interface Loan {
  id: string
  type: LoanType
  name: string
  outstanding: number
  rate: number                // annual %
  emi: number
  monthsLeft: number
  prepayPenaltyPct?: number   // % of prepaid amount
  updatedAt: string
}

export interface Goal {
  id: string
  name: string
  target: number              // in today's rupees
  targetDate: string
  saved: number               // amount already earmarked
}

export interface Profile {
  age: number
  monthlyIncome: number       // take-home
  essentialExpenses: number   // rent, food, bills, insurance premiums (excl. EMIs)
  otherExpenses: number       // discretionary
  dependents: number
  incomeStable: boolean
  hasHealthInsurance: boolean
  hasTermInsurance: boolean
  taxRegime: 'new' | 'old'
  taxSlabPct: number          // marginal slab, e.g. 30
}

export interface Snapshot { date: string; netWorth: number; assets: number; loans: number }

export interface AppState {
  version: 1
  profile: Profile
  assets: Asset[]
  loans: Loan[]
  goals: Goal[]
  snapshots: Snapshot[]
  transactions: Txn[]          // imported from bank statements
  statements: StatementImport[]
  /** Drive files Sync has already handled, by Drive file id. */
  driveFiles: Record<string, DriveFileState>
  /** Bank accounts seen in statements, keyed by accountKey(bank, last 4 digits). */
  accounts: Record<string, BankAccount>
  /** PDF passwords the user chose to remember; Sync tries them on locked statements. */
  pdfPasswords: string[]
  /** Capital gains reports (Groww / Zerodha) read from Drive. */
  gains: GainsImport[]
  /** Mutual fund order history files (Groww), for lots, lock-ins and XIRR. */
  orders: OrdersImport[]
  prefs: Prefs
}

export interface OrdersImport { id: string; driveFileId?: string; fileName: string; importedAt: string; report: OrdersReport }

export interface Prefs {
  /** Minutes without taps (or in the background) before Arth asks for the passcode again. */
  autoLockMin: number
  /** Companies you've worked for: their credits count as salary. */
  employers?: string[]
  /** Your corrections, by payee name (as payee() reads it): "RAMESH KUMAR" → groceries, "MOM" → self… */
  payeeRules?: Record<string, TxnCategory>
  /** Career break planner settings (Plan tab). */
  careerBreak?: BreakSettings
}
export const AUTO_LOCK_CHOICES = [5, 15, 30] as const

export interface GainsImport extends GainsSource { driveFileId?: string }

export interface DriveFileState {
  modifiedTime: string
  status: 'imported' | 'failed'
  importId?: string
  note?: string
  /** Version of Arth's file readers that last looked at it; failed files are retried once readers improve. */
  reader?: number
}

export interface BankAccount { name: string; assetId?: string }

export const accountKey = (bank: string | null, accountNo: string | null) => `${bank ?? 'Unknown bank'}|${accountNo ?? ''}`

export interface StatementImport {
  id: string
  account: string             // e.g. "HDFC Bank"
  fileName: string
  driveFileId?: string
  from: string; to: string
  count: number
  importedAt: string
}

/** Fills fields added after version 1 shipped, so older vaults and backups keep working. */
export const migrate = (s: AppState): AppState => ({
  ...s, transactions: s.transactions ?? [], statements: s.statements ?? [],
  driveFiles: s.driveFiles ?? {}, accounts: s.accounts ?? {}, pdfPasswords: s.pdfPasswords ?? [],
  gains: s.gains ?? [], orders: s.orders ?? [], prefs: s.prefs ?? { autoLockMin: 5 },
})

export const ASSET_META: Record<AssetType, { label: string; cls: AssetClass; liquid: boolean }> = {
  savings: { label: 'Savings account', cls: 'cash', liquid: true },
  fd: { label: 'Fixed deposit', cls: 'debt', liquid: true },
  rd: { label: 'Recurring deposit', cls: 'debt', liquid: false },
  liquid_fund: { label: 'Liquid fund', cls: 'cash', liquid: true },
  stock: { label: 'Stocks / ETF', cls: 'equity', liquid: false },
  equity_mf: { label: 'Equity mutual fund', cls: 'equity', liquid: false },
  debt_mf: { label: 'Debt mutual fund', cls: 'debt', liquid: false },
  gold: { label: 'Gold (physical / digital)', cls: 'gold', liquid: false },
  sgb: { label: 'Sovereign Gold Bond', cls: 'gold', liquid: false },
  real_estate: { label: 'Real estate', cls: 'real_estate', liquid: false },
  crypto: { label: 'Crypto', cls: 'crypto', liquid: false },
  other: { label: 'Other', cls: 'other', liquid: false },
}

export const CLASS_LABEL: Record<AssetClass, string> = {
  cash: 'Cash', debt: 'Debt', equity: 'Equity', gold: 'Gold',
  real_estate: 'Real estate', crypto: 'Crypto', other: 'Other',
}

export const LOAN_LABEL: Record<LoanType, string> = {
  home: 'Home loan', car: 'Car loan', personal: 'Personal loan', education: 'Education loan',
  credit_card: 'Credit card', gold: 'Gold loan', other: 'Other loan',
}

export const emptyState = (): AppState => ({
  version: 1,
  profile: {
    age: 30, monthlyIncome: 0, essentialExpenses: 0, otherExpenses: 0, dependents: 0,
    incomeStable: true, hasHealthInsurance: true, hasTermInsurance: false,
    taxRegime: 'new', taxSlabPct: 30,
  },
  assets: [], loans: [], goals: [], snapshots: [], transactions: [], statements: [],
  driveFiles: {}, accounts: {}, pdfPasswords: [], gains: [], orders: [], prefs: { autoLockMin: 5 },
})

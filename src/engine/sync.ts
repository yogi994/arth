// Pure helpers for "Sync from Drive": which files need reading, and how a parsed
// statement is applied to the app state. No network or UI here, so it's easy to test.
import type { AppState, Asset, BankAccount } from '../types'
import { accountKey } from '../types'
import type { Parsed } from './statement'
import { summarize } from './statement'

export interface SyncFile { id: string; name: string; mimeType: string; modifiedTime: string }

const SUPPORTED = /\.(pdf|csv|xlsx?|xlsm|ods)$/i
export const isStatementFile = (f: SyncFile) =>
  SUPPORTED.test(f.name) || f.mimeType === 'application/pdf' || f.mimeType === 'text/csv' ||
  f.mimeType === 'application/vnd.google-apps.spreadsheet'

/** Files that are new, or were replaced since the last sync. Oldest first. */
export function pendingFiles(files: SyncFile[], s: AppState): SyncFile[] {
  return files
    .filter(isStatementFile)
    .filter(f => s.driveFiles[f.id]?.modifiedTime !== f.modifiedTime)
    .sort((a, b) => a.modifiedTime.localeCompare(b.modifiedTime))
}

export const keyOf = (p: Parsed) => accountKey(p.bank, p.accountNo)

/** A friendly default name for a newly seen account, e.g. "HDFC Bank ••1234". */
export const defaultAccountName = (p: Parsed) => `${p.bank ?? 'Bank account'}${p.accountNo ? ` ••${p.accountNo}` : ''}`

/**
 * Adds a statement's transactions to the state (skipping ones already imported), records
 * the file as synced, and updates the linked savings account's balance if this statement
 * is newer than what we have. A replaced file's old transactions are removed first.
 */
export function applyStatement(s: AppState, file: SyncFile, parsed: Parsed, account: BankAccount, importId: string, today: string): AppState {
  const key = keyOf(parsed)
  const prev = s.driveFiles[file.id]?.importId
  let transactions = prev ? s.transactions.filter(t => t.importId !== prev) : s.transactions
  let statements = prev ? s.statements.filter(x => x.id !== prev) : s.statements

  const known = new Set(transactions.map(t => t.id))
  const fresh = parsed.txns.filter(t => !known.has(t.id)).map(t => ({ ...t, account: account.name, importId }))
  transactions = [...transactions, ...fresh].sort((a, b) => a.date.localeCompare(b.date))

  let assets = s.assets
  let assetId = account.assetId && assets.some(a => a.id === account.assetId) ? account.assetId : undefined
  const closing = parsed.closing
  if (closing) {
    if (!assetId) {
      const a: Asset = { id: importId, type: 'savings', name: account.name, value: closing.balance, updatedAt: closing.date, source: 'statement' }
      assets = [...assets, a]
      assetId = a.id
    } else {
      assets = assets.map(a => (a.id === assetId && closing.date >= (a.updatedAt ?? '') ? { ...a, value: closing.balance, updatedAt: closing.date, source: 'statement' } : a))
    }
  }

  const sum = summarize(parsed.txns)
  statements = [...statements, {
    id: importId, account: account.name, fileName: file.name, driveFileId: file.id,
    from: sum?.from ?? '', to: sum?.to ?? '', count: fresh.length, importedAt: today,
  }]

  return {
    ...s, transactions, statements, assets,
    accounts: { ...s.accounts, [key]: { name: account.name, assetId } },
    driveFiles: { ...s.driveFiles, [file.id]: { modifiedTime: file.modifiedTime, status: 'imported', importId } },
  }
}

/** Records a file that couldn't be read, so Sync doesn't retry it until it changes. */
export function markFailed(s: AppState, file: SyncFile, note: string): AppState {
  return { ...s, driveFiles: { ...s.driveFiles, [file.id]: { modifiedTime: file.modifiedTime, status: 'failed', note } } }
}

/** Monthly averages over the most recent `months` of imported transactions. */
export function recentAverages(s: AppState, months = 3) {
  if (!s.transactions.length) return null
  const last = s.transactions.at(-1)!.date
  const d = new Date(last); d.setMonth(d.getMonth() - months)
  const from = d.toISOString().slice(0, 10)
  return summarize(s.transactions.filter(t => t.date > from))
}

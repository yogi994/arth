import { describe, expect, it } from 'vitest'
import { emptyState } from '../types'
import type { Parsed, Txn } from './statement'
import { applyStatement, defaultAccountName, keyOf, markFailed, markHandled, pendingFiles } from './sync'
import type { SyncFile } from './sync'

const txn = (id: string, date: string, amount: number, balance: number): Txn =>
  ({ id, date, desc: `T${id}`, amount, balance, category: 'other', account: 'Bank account' })
const parsed = (txns: Txn[]): Parsed => ({
  txns, bank: 'HDFC Bank', accountNo: '1234', warnings: [],
  closing: { date: txns.at(-1)!.date, balance: txns.at(-1)!.balance! },
})
const file = (id: string, modifiedTime = '2026-12-01T10:00:00Z', name = `${id}.pdf`): SyncFile =>
  ({ id, name, mimeType: 'application/pdf', modifiedTime })

describe('pendingFiles', () => {
  it('returns new and replaced statement files, oldest first, and skips other types', () => {
    let s = emptyState()
    s = markFailed(s, file('done', '2026-11-01T00:00:00Z'), 'x')
    const files = [
      file('done', '2026-11-01T00:00:00Z'),            // unchanged → skip
      file('b', '2026-12-02T00:00:00Z'),
      file('a', '2026-12-01T00:00:00Z'),
      { ...file('img'), name: 'photo.jpg', mimeType: 'image/jpeg' },
      { ...file('sheet'), name: 'April', mimeType: 'application/vnd.google-apps.spreadsheet', modifiedTime: '2026-12-03T00:00:00Z' },
    ]
    expect(pendingFiles(files, s).map(f => f.id)).toEqual(['a', 'b', 'sheet'])
    expect(pendingFiles([file('done', '2026-12-05T00:00:00Z')], s).map(f => f.id)).toEqual(['done'])
  })
  it('reads bank statements from the older reader once more, then not again', () => {
    let s = applyStatement(emptyState(), file('st'), parsed([txn('1', '2026-10-01', -100, 900)]), { name: 'A' }, 'imp1', 'd')
    s = { ...s, driveFiles: { ...s.driveFiles, st: { ...s.driveFiles.st, reader: undefined } } } // as saved by the old reader
    s = markHandled(s, file('old-holdings'), 'older report')
    expect(pendingFiles([file('st'), { ...file('old-holdings'), name: 'h.xlsx' }], s).map(f => f.id)).toEqual(['st'])
    s = applyStatement(s, file('st'), parsed([txn('1', '2026-10-01', -100, 900), txn('2', '2026-11-03', -50, 850)]), s.accounts['HDFC Bank|1234'], 'imp2', 'd')
    expect(s.transactions.map(t => t.id)).toEqual(['1', '2'])
    expect(pendingFiles([file('st')], s)).toEqual([])
  })
})

describe('applyStatement', () => {
  it('creates the account + savings asset, then dedupes and moves the balance forward', () => {
    const p1 = parsed([txn('1', '2026-10-01', -100, 900), txn('2', '2026-10-15', 50, 950)])
    expect(defaultAccountName(p1)).toBe('HDFC Bank ••1234')
    let s = applyStatement(emptyState(), file('f1'), p1, { name: 'HDFC Savings' }, 'imp1', '2026-12-06')
    expect(s.transactions).toHaveLength(2)
    expect(s.assets).toEqual([expect.objectContaining({ id: 'imp1', name: 'HDFC Savings', value: 950, updatedAt: '2026-10-15' })])
    expect(s.accounts[keyOf(p1)]).toEqual({ name: 'HDFC Savings', assetId: 'imp1' })
    expect(s.driveFiles.f1).toEqual(expect.objectContaining({ status: 'imported', importId: 'imp1' }))

    // Overlapping newer statement: only txn 3 is new; balance updates on the same asset.
    const p2 = parsed([txn('2', '2026-10-15', 50, 950), txn('3', '2026-11-02', -200, 750)])
    s = applyStatement(s, file('f2'), p2, s.accounts[keyOf(p2)], 'imp2', '2026-12-06')
    expect(s.transactions.map(t => t.id)).toEqual(['1', '2', '3'])
    expect(s.assets).toHaveLength(1)
    expect(s.assets[0].value).toBe(750)
    expect(s.statements.find(x => x.id === 'imp2')!.count).toBe(1)

    // An older statement must not roll the balance back.
    const p0 = parsed([txn('0', '2026-09-01', -10, 1000)])
    s = applyStatement(s, file('f0'), p0, s.accounts[keyOf(p0)], 'imp0', '2026-12-06')
    expect(s.assets[0].value).toBe(750)
  })

  it('replaces the transactions of a file that was re-uploaded', () => {
    let s = applyStatement(emptyState(), file('f1'), parsed([txn('1', '2026-10-01', -100, 900)]), { name: 'A' }, 'imp1', 'd')
    s = applyStatement(s, file('f1', '2026-12-09T00:00:00Z'), parsed([txn('9', '2026-10-02', -5, 895)]), s.accounts['HDFC Bank|1234'], 'imp9', 'd')
    expect(s.transactions.map(t => t.id)).toEqual(['9'])
    expect(s.statements.map(x => x.id)).toEqual(['imp9'])
  })
})

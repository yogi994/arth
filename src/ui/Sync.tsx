import { useEffect, useRef, useState } from 'react'
import { inr } from '../engine/finance'
import { BUCKET_LABEL, parseGains } from '../engine/capgains'
import type { Buckets, GainsReport } from '../engine/capgains'
import { NeedPassword, isSpreadsheetName, largestSheet, readStatement, readWorkbook } from '../engine/readStatement'
import { parseRows } from '../engine/statement'
import type { Parsed } from '../engine/statement'
import { applyHoldings, parseHoldings } from '../engine/holdings'
import type { HoldingsReport } from '../engine/holdings'
import { parseOrders } from '../engine/orders'
import type { OrdersReport } from '../engine/orders'
import { applyGains, applyOrders, applyStatement, defaultAccountName, isSpreadsheetFile, keyOf, markFailed, markHandled, pendingFiles, recentAverages } from '../engine/sync'
import { AuthNeeded, FOLDERS, download, listFiles, listFolders, signIn } from '../store/drive'
import type { DriveFile, Layout } from '../store/drive'
import type { AppState, BankAccount } from '../types'
import { Field, Sheet, Toggle, today, uid } from './common'

type Update = (fn: (s: AppState) => AppState) => void
export const STATEMENT_FOLDER = 'Bank Statements' as const
/** Folders where Sync looks for capital gains reports (Excel), besides Bank Statements. */
export const GAINS_FOLDERS = ['Zerodha', 'Mutual Funds & Demat (CAS)', 'Other'] as const
type Found = { file: DriveFile; folder: string }
/** Bank Statements or any folder inside it. */
const inStatements = (folder: string) => folder === STATEMENT_FOLDER || folder.startsWith(`${STATEMENT_FOLDER}/`)

type Ask =
  | { kind: 'password'; file: DriveFile; wrong: boolean; resolve: (r: { pw: string; remember: boolean } | null) => void }
  | { kind: 'account'; file: DriveFile; parsed: Parsed; resolve: (a: BankAccount | null) => void }

interface Result { file: string; ok: boolean; note: string }

export function SyncSheet({ s, update, layout, onClose }: { s: AppState; update: Update; layout: Layout; onClose: () => void }) {
  const work = useRef(s)
  const [status, setStatus] = useState('Looking for new statements in Drive…')
  const [ask, setAsk] = useState<Ask | null>(null)
  const [results, setResults] = useState<Result[]>([])
  const [done, setDone] = useState(false)
  const [fatal, setFatal] = useState<Error | null>(null)
  const started = useRef(false)

  const commit = (next: AppState) => { work.current = next; update(() => next) }

  /**
   * Bank Statements, the broker folders and any folder you made yourself directly in Arth/
   * (e.g. "Groww MF Order History"), plus sub-folders inside them up to 3 levels deep
   * (e.g. "Bank Statements/HDFC/statements").
   */
  async function foldersToRead(): Promise<{ id: string; name: string }[]> {
    const known = new Set<string>(FOLDERS)
    const extra = (await listFolders(layout.root)).filter(f => !known.has(f.name))
    const tops = [
      { id: layout.folders[STATEMENT_FOLDER], name: STATEMENT_FOLDER as string },
      ...GAINS_FOLDERS.map(n => ({ id: layout.folders[n], name: n as string })),
      ...extra.map(f => ({ id: f.id, name: f.name })),
    ]
    const out = [...tops]
    let level = tops
    for (let depth = 0; depth < 3 && level.length; depth++) {
      level = (await Promise.all(level.map(async t => (await listFolders(t.id)).map(f => ({ id: f.id, name: `${t.name}/${f.name}` }))))).flat()
      out.push(...level)
    }
    return out
  }

  async function run() {
    setFatal(null); setDone(false)
    try {
      const found: Found[] = []
      for (const { id, name } of await foldersToRead()) {
        const files = await listFiles(id)
        // Outside Bank Statements only spreadsheets are read for now (CAS PDFs come later).
        const usable = inStatements(name) ? files : files.filter(isSpreadsheetFile)
        found.push(...pendingFiles(usable, work.current).map(file => ({ file, folder: name })))
      }
      if (!found.length) { setStatus('No new files.'); setDone(true); return }
      for (const [i, f] of found.entries()) {
        setStatus(`Reading ${i + 1} of ${found.length}: ${f.file.name}`)
        const r = await syncOne(f)
        setResults(rs => [...rs, r])
      }
      setStatus('Sync finished.')
      setDone(true)
    } catch (e) { setFatal(e as Error) }
  }

  async function syncOne({ file: f, folder }: Found): Promise<Result> {
    const file = await download(f)
    let rows: (string | number)[][] | null
    if (isSpreadsheetName(file.name)) {
      const book = await readWorkbook(file)
      const report = parseGains(book)
      if (report) {
        commit(applyGains(work.current, f, report, uid(), today()))
        return { file: f.name, ok: true, note: gainsNote(report) }
      }
      const orders = parseOrders(book)
      if (orders) {
        commit(applyOrders(work.current, f, orders, uid(), today()))
        return { file: f.name, ok: true, note: ordersNote(orders) }
      }
      const held = parseHoldings(book)
      if (held) {
        const next = applyHoldings(work.current, held)
        if (!next) { commit(markHandled(work.current, f, 'Older than the holdings already in Arth')); return { file: f.name, ok: false, note: `Skipped: Arth already has newer ${held.broker} holdings` } }
        commit(markHandled(next, f, 'Holdings'))
        return { file: f.name, ok: true, note: holdingsNote(held) }
      }
      if (!inStatements(folder)) return { file: f.name, ok: false, note: 'Not a Groww / Zerodha report Arth can read yet' }
      rows = largestSheet(book)
    } else {
      rows = await openWithPasswords(f, file)
    }
    if (!rows) { commit(markFailed(work.current, f, 'Skipped: PDF password not given')); return { file: f.name, ok: false, note: 'Skipped (no password)' } }
    const parsed = parseRows(rows)
    if (!parsed.txns.length) {
      const note = parsed.warnings[0] ?? 'No transactions found'
      commit(markFailed(work.current, f, note))
      return { file: f.name, ok: false, note }
    }
    let account = work.current.accounts[keyOf(parsed)]
    if (!account) {
      const chosen = await new Promise<BankAccount | null>(resolve => setAsk({ kind: 'account', file: f, parsed, resolve }))
      setAsk(null)
      if (!chosen) return { file: f.name, ok: false, note: 'Skipped for now' }
      account = chosen
    }
    const before = work.current.transactions.length
    commit(applyStatement(work.current, f, parsed, account, uid(), today()))
    const added = work.current.transactions.length - before
    return { file: f.name, ok: true, note: `${account.name}: ${added >= 0 ? added : 0} new transactions` }
  }

  /** Opens a file, trying remembered PDF passwords, then asking. Null = user skipped. */
  async function openWithPasswords(f: DriveFile, file: File) {
    try { return await readStatement(file) } catch (e) { if (!(e instanceof NeedPassword)) throw e }
    for (const pw of work.current.pdfPasswords) {
      try { return await readStatement(file, pw) } catch (e) { if (!(e instanceof NeedPassword)) throw e }
    }
    let wrong = false
    for (;;) {
      const a = await new Promise<{ pw: string; remember: boolean } | null>(resolve => setAsk({ kind: 'password', file: f, wrong, resolve }))
      setAsk(null)
      if (!a) return null
      try {
        const rows = await readStatement(file, a.pw)
        if (a.remember && !work.current.pdfPasswords.includes(a.pw)) commit({ ...work.current, pdfPasswords: [...work.current.pdfPasswords, a.pw] })
        return rows
      } catch (e) { if (!(e instanceof NeedPassword)) throw e; wrong = true }
    }
  }

  useEffect(() => {
    if (started.current) return
    started.current = true
    run()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const avg = done ? recentAverages(s) : null

  return (
    <Sheet title="Sync from Google Drive" onClose={onClose}>
      <div className="form">
        <p className="small muted">Reads bank statements in <b>Arth/{STATEMENT_FOLDER}</b> (PDF, Excel, CSV or Google Sheets), and Groww / Zerodha capital gains, holdings and order history reports (Excel) in <b>Arth/Zerodha</b>, <b>Arth/Mutual Funds & Demat (CAS)</b> or <b>Arth/Other</b>, or any folder you add inside Arth. Sub-folders (e.g. Bank Statements/HDFC) are read too. Files are read on this phone and are never sent anywhere else.</p>
        <p className="small"><b>{status}</b></p>

        {fatal && (
          <div className="notice">
            <p className="small error">{fatal.message}</p>
            {fatal instanceof AuthNeeded
              ? <button className="primary sm" onClick={async () => { try { await signIn(); run() } catch (e) { setFatal(e as Error) } }}>Reconnect & continue</button>
              : <button className="sm" onClick={run}>Try again</button>}
          </div>
        )}

        {ask?.kind === 'password' && <PasswordAsk key={ask.file.id + ask.wrong} ask={ask} />}
        {ask?.kind === 'account' && <AccountAsk key={ask.file.id} ask={ask} s={s} />}

        {results.length > 0 && (
          <ul className="sync-list">
            {results.map((r, i) => <li key={i}><span className="trunc">{r.file}</span><span className={r.ok ? 'good' : 'warn'}>{r.note}</span></li>)}
          </ul>
        )}

        {done && avg && avg.months >= 0.8 && (
          <section className="card form">
            <h3>Your last {avg.months.toFixed(1)} months</h3>
            <ul className="kv">
              <li><span>Money in</span><b className="good">{inr(avg.monthlyIncome)}</b></li>
              <li><span>Essentials</span><b>{inr(avg.essential)}</b></li>
              <li><span>Other spending</span><b>{inr(avg.other)}</b></li>
            </ul>
            <button onClick={() => {
              const r = (n: number) => Math.round(n / 100) * 100
              commit({ ...work.current, profile: { ...work.current.profile, monthlyIncome: r(avg.monthlyIncome), essentialExpenses: r(avg.essential), otherExpenses: r(avg.other) } })
              onClose()
            }}>Use these as my monthly income & expenses</button>
          </section>
        )}
        {done && <button className="primary" onClick={onClose}>Done</button>}
      </div>
    </Sheet>
  )
}

function PasswordAsk({ ask }: { ask: Extract<Ask, { kind: 'password' }> }) {
  const [pw, setPw] = useState('')
  const [remember, setRemember] = useState(true)
  return (
    <form className="card form" onSubmit={e => { e.preventDefault(); ask.resolve({ pw, remember }) }}>
      <h3>{ask.file.name} is password-protected</h3>
      <Field label="PDF password" hint="Banks often use your customer ID, date of birth (DDMMYYYY) or a mix of name and DOB. Check the email the statement came with.">
        <input type="password" autoComplete="off" value={pw} onChange={e => setPw(e.target.value)} autoFocus />
      </Field>
      {ask.wrong && <p className="error">That password didn't work.</p>}
      <Toggle label="Remember it (saved encrypted in your vault)" checked={remember} onChange={setRemember} />
      <button className="primary" disabled={!pw}>Open</button>
      <button type="button" className="link" onClick={() => ask.resolve(null)}>Skip this file</button>
    </form>
  )
}

function AccountAsk({ ask, s }: { ask: Extract<Ask, { kind: 'account' }>; s: AppState }) {
  const { parsed } = ask
  const savings = s.assets.filter(a => a.type === 'savings')
  const [name, setName] = useState(defaultAccountName(parsed))
  const [assetId, setAssetId] = useState('new')
  return (
    <form className="card form" onSubmit={e => { e.preventDefault(); ask.resolve({ name: name.trim() || defaultAccountName(parsed), assetId: assetId === 'new' ? undefined : assetId }) }}>
      <h3>New account found</h3>
      <p className="small muted">
        {ask.file.name}: {parsed.bank ?? 'Unknown bank'}{parsed.accountNo ? `, account ending ${parsed.accountNo}` : ''} · {parsed.txns.length} transactions
        {parsed.closing && <> · balance {inr(parsed.closing.balance)} on {parsed.closing.date}</>}
      </p>
      {!parsed.accountNo && <p className="small warn">No account number found in this file, so all {parsed.bank ?? 'unknown-bank'} statements without one will go to this account.</p>}
      <Field label="Name this account"><input value={name} onChange={e => setName(e.target.value)} /></Field>
      {parsed.closing && (
        <Field label="Balance goes to">
          <select value={assetId} onChange={e => setAssetId(e.target.value)}>
            <option value="new">A new savings account in Holdings</option>
            {savings.map(a => <option key={a.id} value={a.id}>{a.name} ({inr(a.value)})</option>)}
          </select>
        </Field>
      )}
      <button className="primary">Import</button>
      <button type="button" className="link" onClick={() => ask.resolve(null)}>Skip for now</button>
    </form>
  )
}

/** "Groww mutual funds FY 2025-26: LTCG ₹1,234 · STCG ₹56" — the two or three biggest buckets. */
function gainsNote(r: GainsReport) {
  const what = r.kind === 'mf' ? 'mutual funds' : r.kind === 'stocks' ? 'stocks' : 'tax P&L'
  const top = (Object.keys(r.buckets) as (keyof Buckets)[])
    .filter(k => r.buckets[k]).sort((a, b) => Math.abs(r.buckets[b]) - Math.abs(r.buckets[a])).slice(0, 2)
    .map(k => `${BUCKET_LABEL[k].replace(/ \(.*\)$/, '')} ${inr(r.buckets[k])}`)
  return `${r.broker} ${what} FY ${r.fy}${top.length ? ': ' + top.join(' · ') : ': no realised gains'}`
}

/** "Zerodha holdings on 2026-12-16: 3 holdings, ₹1,23,456". */
function holdingsNote(r: HoldingsReport) {
  const sum = r.holdings.reduce((a, h) => a + h.value, 0)
  const off = r.total && Math.abs(sum - r.total) > Math.max(1, r.total * 0.01) ? ` (report says ${inr(r.total)}; check it)` : ''
  return `${r.broker} ${r.kind === 'mf' ? 'mutual fund ' : r.kind === 'stocks' ? 'stock ' : ''}holdings on ${r.asOf}: ${r.holdings.length} holding${r.holdings.length === 1 ? '' : 's'}, ${inr(sum)}${off}`
}

/** "Groww MF orders Apr 2023 – Mar 2024: 14 purchases, 2 redemptions". */
function ordersNote(r: OrdersReport) {
  const m = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })
  const buys = r.orders.filter(o => o.type === 'buy').length, sells = r.orders.length - buys
  return `${r.broker} MF orders ${m(r.from)} – ${m(r.to)}: ${r.orders.length ? `${buys} purchase${buys === 1 ? '' : 's'}${sells ? `, ${sells} redemption${sells === 1 ? '' : 's'}` : ''}` : 'no orders'}`
}

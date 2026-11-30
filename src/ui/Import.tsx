import { useMemo, useState } from 'react'
import { inr } from '../engine/finance'
import { NeedPassword, readStatement } from '../engine/readStatement'
import { CATEGORY_META, normDesc, parseRows, summarize } from '../engine/statement'
import type { Parsed, Txn, TxnCategory } from '../engine/statement'
import type { AppState, Asset } from '../types'
import { Field, Num, Sheet, Toggle, today, uid } from './common'

type Update = (fn: (s: AppState) => AppState) => void
const CATS = Object.keys(CATEGORY_META) as TxnCategory[]

export function ImportStatement({ s, update, onClose }: { s: AppState; update: Update; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [pw, setPw] = useState('')
  const [needPw, setNeedPw] = useState<null | 'need' | 'wrong'>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [parsed, setParsed] = useState<Parsed | null>(null)

  async function read(f: File, password?: string) {
    setBusy(true); setErr('')
    try {
      const rows = await readStatement(f, password)
      const p = parseRows(rows)
      if (!p.txns.length) setErr(p.warnings[0] ?? 'No transactions found in this file.')
      else { setParsed(p); setNeedPw(null) }
    } catch (e) {
      if (e instanceof NeedPassword) setNeedPw(e.wrong ? 'wrong' : 'need')
      else setErr((e as Error).message)
    } finally { setBusy(false) }
  }

  return (
    <Sheet title="Import bank statement" onClose={onClose}>
      {!parsed ? (
        <form className="form" onSubmit={e => { e.preventDefault(); if (file) read(file, pw || undefined) }}>
          <p className="small muted">
            Download a statement from your bank's net banking or app (PDF, Excel or CSV, ideally the last 3–6 months).
            The file is read on this phone only and is never uploaded.
          </p>
          <input type="file" accept=".pdf,.csv,.xls,.xlsx,application/pdf,text/csv" aria-label="Statement file"
            onChange={e => { const f = e.target.files?.[0] ?? null; setFile(f); setNeedPw(null); setPw(''); setErr(''); if (f) read(f) }} />
          {needPw && (
            <Field label="PDF password" hint="Banks often use your customer ID, date of birth (DDMMYYYY) or a mix of name and DOB. Check the email the statement came with.">
              <input type="password" autoComplete="off" value={pw} onChange={e => setPw(e.target.value)} autoFocus />
            </Field>
          )}
          {needPw === 'wrong' && <p className="error">That password didn't work.</p>}
          {err && <p className="error">{err}</p>}
          {busy && <p className="small muted">Reading…</p>}
          {needPw && <button className="primary" disabled={!pw || busy}>Open</button>}
        </form>
      ) : (
        <Review s={s} parsed={parsed} fileName={file?.name ?? 'statement'} onDone={(fn) => { update(fn); onClose() }} />
      )}
    </Sheet>
  )
}

function Review({ s, parsed, fileName, onDone }: { s: AppState; parsed: Parsed; fileName: string; onDone: (fn: (s: AppState) => AppState) => void }) {
  const [account, setAccount] = useState(parsed.bank ?? 'Bank account')
  const [txns, setTxns] = useState<Txn[]>(parsed.txns)
  const known = useMemo(() => new Set(s.transactions.map(t => t.id)), [s.transactions])
  const fresh = txns.filter(t => !known.has(t.id))
  const sum = useMemo(() => summarize(txns), [txns])!

  const savings = s.assets.filter(a => a.type === 'savings')
  const guess = savings.find(a => parsed.bank && a.name.toLowerCase().includes(parsed.bank.split(' ')[0].toLowerCase()))
  const [assetId, setAssetId] = useState<string>(guess?.id ?? (savings.length ? savings[0].id : 'new'))
  const [setBalance, setSetBalance] = useState(!!parsed.closing)
  const enoughData = sum.months >= 0.8
  const [setProfile, setSetProfile] = useState(enoughData)
  const [income, setIncome] = useState(Math.round(sum.monthlyIncome / 100) * 100)
  const [essential, setEssential] = useState(Math.round(sum.essential / 100) * 100)
  const [other, setOther] = useState(Math.round(sum.other / 100) * 100)

  const recurringEmis = sum.recurring.filter(r => r.category === 'emi')
  const unmatchedEmis = recurringEmis.filter(r => !s.loans.some(l => Math.abs(l.emi - r.amount) <= r.amount * 0.02))

  /** Re-categorise a transaction and every other one paid to the same payee. */
  const recat = (t: Txn, c: TxnCategory) => {
    const key = normDesc(t.desc), dir = Math.sign(t.amount)
    setTxns(xs => xs.map(x => (x.id === t.id || (key && normDesc(x.desc) === key && Math.sign(x.amount) === dir) ? { ...x, category: c } : x)))
  }

  function apply() {
    const importId = uid()
    const withAcct = fresh.map(t => ({ ...t, account, importId }))
    onDone(st => {
      let assets = st.assets
      if (setBalance && parsed.closing) {
        const bal = parsed.closing.balance
        if (assetId === 'new') {
          const a: Asset = { id: uid(), type: 'savings', name: `${account} Savings`, value: bal, updatedAt: parsed.closing.date, source: 'statement' }
          assets = [...assets, a]
        } else assets = assets.map(a => (a.id === assetId ? { ...a, value: bal, updatedAt: parsed.closing!.date, source: 'statement' } : a))
      }
      return {
        ...st, assets,
        profile: setProfile ? { ...st.profile, monthlyIncome: income, essentialExpenses: essential, otherExpenses: other } : st.profile,
        transactions: [...st.transactions, ...withAcct].sort((a, b) => a.date.localeCompare(b.date)),
        statements: [...st.statements, { id: importId, account, fileName, from: sum.from, to: sum.to, count: withAcct.length, importedAt: today() }],
      }
    })
  }

  const kinds: [string, number, string][] = [
    ['Money in', sum.monthlyIncome, 'good'], ['Essentials', sum.essential, ''], ['Other spending', sum.other, ''],
    ['EMIs', sum.emi, 'bad'], ['Invested', sum.invest, 'good'],
  ]

  return (
    <div className="form">
      <div className="notice small">
        Found <b>{txns.length}</b> transactions from {sum.from} to {sum.to} ({sum.months.toFixed(1)} months).
        {txns.length !== fresh.length && <> {txns.length - fresh.length} were already imported and will be skipped.</>}
      </div>
      {parsed.warnings.map(w => <p key={w} className="small warn">{w}</p>)}
      <Field label="Account name"><input value={account} onChange={e => setAccount(e.target.value)} /></Field>

      <section>
        <h3>Average per month</h3>
        <ul className="kv">{kinds.map(([l, v, c]) => <li key={l}><span>{l}</span><b className={c}>{inr(v)}</b></li>)}</ul>
        <details className="cats">
          <summary>By category</summary>
          <ul className="kv">
            {sum.byCategory.map(c => (
              <li key={c.category}><span>{CATEGORY_META[c.category].label} <span className="muted small">×{c.count}</span></span><b>{inr(c.monthly)}</b></li>
            ))}
          </ul>
        </details>
      </section>

      {sum.recurring.length > 0 && (
        <section>
          <h3>Repeats every month</h3>
          <ul className="kv small">
            {sum.recurring.slice(0, 8).map(r => (
              <li key={r.desc + r.amount}><span className="grow trunc">{r.desc}</span><span className="muted">{CATEGORY_META[r.category].label}</span><b>{inr(r.amount)}</b></li>
            ))}
          </ul>
          {unmatchedEmis.length > 0 && (
            <p className="small warn">EMI of {unmatchedEmis.map(r => inr(r.amount)).join(', ')} doesn't match any loan you've added. Add it in Holdings → Loans so the loan advice includes it.</p>
          )}
        </section>
      )}

      <details>
        <summary>Check categories ({txns.length})</summary>
        <p className="field-hint">Changing one also changes others paid to the same person or shop.</p>
        <ul className="txns">
          {[...txns].reverse().map(t => (
            <li key={t.id}>
              <div className="grow"><span className="trunc">{t.desc || '—'}</span><span className="muted small">{t.date}</span></div>
              <div className="right">
                <b className={t.amount > 0 ? 'good' : ''}>{t.amount > 0 ? '+' : '−'}{inr(Math.abs(t.amount))}</b>
                <select value={t.category} onChange={e => recat(t, e.target.value as TxnCategory)} aria-label="Category">
                  {CATS.map(c => <option key={c} value={c}>{CATEGORY_META[c].label}</option>)}
                </select>
              </div>
            </li>
          ))}
        </ul>
      </details>

      <section className="form">
        <h3>Apply</h3>
        {parsed.closing && (
          <>
            <Toggle label={`Set balance to ${inr(parsed.closing.balance)} (on ${parsed.closing.date})`} checked={setBalance} onChange={setSetBalance} />
            {setBalance && (
              <select value={assetId} onChange={e => setAssetId(e.target.value)} aria-label="Account to update">
                {savings.map(a => <option key={a.id} value={a.id}>Update {a.name} ({inr(a.value)})</option>)}
                <option value="new">Add as new savings account</option>
              </select>
            )}
          </>
        )}
        <Toggle label="Use these for income & expenses" checked={setProfile} onChange={setSetProfile} />
        {!enoughData && <p className="small warn">This statement covers less than a month, so averages may be off.</p>}
        {setProfile && (
          <>
            <Field label="Monthly take-home income (₹)" hint="Total money in, excluding refunds and own-account transfers. Adjust if it includes one-offs.">
              <Num value={income} onChange={setIncome} />
            </Field>
            <Field label="Essential monthly expenses (₹)"><Num value={essential} onChange={setEssential} /></Field>
            <Field label="Other monthly spending (₹)" hint="Includes money sent by UPI and credit card bills. Recategorise above if some of it is essential.">
              <Num value={other} onChange={setOther} />
            </Field>
          </>
        )}
        <button className="primary" onClick={apply}>Import {fresh.length} transactions</button>
      </section>
    </div>
  )
}

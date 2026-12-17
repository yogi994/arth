import { useState } from 'react'
import { AUTO_LOCK_CHOICES } from '../types'
import type { AppState, Profile } from '../types'
import { Field, Num, Toggle } from './common'

type Update = (fn: (s: AppState) => AppState) => void

export function Settings({ s, update, onLock, onExport, onChangePass, onDisconnect, driveUrl }: {
  s: AppState; update: Update; onLock: () => void; onExport: () => void
  onChangePass: (p: string) => Promise<void>; onDisconnect: () => void; driveUrl: string
}) {
  const p = s.profile
  const set = (x: Partial<Profile>) => update(st => ({ ...st, profile: { ...st.profile, ...x } }))
  const [np, setNp] = useState('')
  const [msg, setMsg] = useState('')

  return (
    <div className="stack">
      <section className="card form">
        <h3>About you</h3>
        <Field label="Age"><Num value={p.age} onChange={v => set({ age: v })} /></Field>
        <Field label="Monthly take-home income (₹)"><Num value={p.monthlyIncome} onChange={v => set({ monthlyIncome: v })} /></Field>
        <Field label="Essential monthly expenses (₹)" hint="Rent, groceries, bills, school fees, insurance premiums. Exclude EMIs (added from your loans).">
          <Num value={p.essentialExpenses} onChange={v => set({ essentialExpenses: v })} />
        </Field>
        <Field label="Other monthly spending (₹)" hint="Eating out, shopping, travel, subscriptions."><Num value={p.otherExpenses} onChange={v => set({ otherExpenses: v })} /></Field>
        <Field label="People who depend on your income"><Num value={p.dependents} onChange={v => set({ dependents: v })} /></Field>
        <Toggle label="Income is stable (salaried)" checked={p.incomeStable} onChange={v => set({ incomeStable: v })} />
        <Toggle label="Have health insurance" checked={p.hasHealthInsurance} onChange={v => set({ hasHealthInsurance: v })} />
        <Toggle label="Have term life insurance" checked={p.hasTermInsurance} onChange={v => set({ hasTermInsurance: v })} />
        <Field label="Tax regime">
          <select value={p.taxRegime} onChange={e => set({ taxRegime: e.target.value as Profile['taxRegime'] })}>
            <option value="new">New regime</option><option value="old">Old regime</option>
          </select>
        </Field>
        <Field label="Tax slab (marginal)">
          <select value={p.taxSlabPct} onChange={e => set({ taxSlabPct: Number(e.target.value) })}>
            {[0, 5, 10, 15, 20, 25, 30].map(n => <option key={n} value={n}>{n}%</option>)}
          </select>
        </Field>
      </section>

      <section className="card form">
        <h3>Security & backup</h3>
        <p className="small muted">Your data is encrypted (AES-256) with your passcode and saved as <b>Arth/_Arth app/vault.arth</b> in your Google Drive. Only a Google sign-in pass is kept on this phone, for up to an hour, so reopening Arth doesn't ask you to sign in again. Sign out of Google below to remove it.</p>
        <Field label="Lock after" hint="Minutes without taps, or with Arth in the background, before the passcode is needed again.">
          <select value={s.prefs.autoLockMin} onChange={e => update(st => ({ ...st, prefs: { ...st.prefs, autoLockMin: Number(e.target.value) } }))}>
            {AUTO_LOCK_CHOICES.map(m => <option key={m} value={m}>{m} minutes</option>)}
          </select>
        </Field>
        <a className="button" href={driveUrl} target="_blank" rel="noreferrer">Open Arth folder in Drive</a>
        <button onClick={onLock}>Lock now</button>
        <button onClick={onExport}>Download an encrypted backup</button>
        <Field label="New passcode">
          <input type="password" autoComplete="new-password" value={np} onChange={e => setNp(e.target.value)} />
        </Field>
        <button disabled={np.length < 10} onClick={async () => {
          try { await onChangePass(np); setNp(''); setMsg('Passcode changed. Old backups still use the old passcode.') } catch (e) { setMsg((e as Error).message) }
        }}>Change passcode</button>
        {msg && <p className="small good">{msg}</p>}
        {s.pdfPasswords.length > 0 && (
          <button onClick={() => update(st => ({ ...st, pdfPasswords: [] }))}>Forget {s.pdfPasswords.length} saved PDF password{s.pdfPasswords.length > 1 ? 's' : ''}</button>
        )}
        <button onClick={onDisconnect}>Sign out of Google</button>
      </section>
      <p className="fine center">Arth · your data in your Google Drive · no Arth servers</p>
    </div>
  )
}

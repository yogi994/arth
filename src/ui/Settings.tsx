import { useState } from 'react'
import type { AppState, Profile } from '../types'
import { Field, Num, Toggle } from './common'

type Update = (fn: (s: AppState) => AppState) => void

export function Settings({ s, update, onLock, onExport, onChangePass, onWipe }: {
  s: AppState; update: Update; onLock: () => void; onExport: () => void
  onChangePass: (p: string) => Promise<void>; onWipe: () => void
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
        <p className="small muted">Your data is encrypted (AES-256) with your passcode and stored only on this device. Make a backup regularly. It is encrypted with the same passcode.</p>
        <button onClick={onExport}>Export encrypted backup</button>
        <button onClick={onLock}>Lock now</button>
        <Field label="New passcode">
          <input type="password" autoComplete="new-password" value={np} onChange={e => setNp(e.target.value)} />
        </Field>
        <button disabled={np.length < 6} onClick={async () => { await onChangePass(np); setNp(''); setMsg('Passcode changed. Export a fresh backup, because old backups still use the old passcode.') }}>Change passcode</button>
        {msg && <p className="small good">{msg}</p>}
        <button className="danger" onClick={onWipe}>Erase all data on this device</button>
      </section>
      <p className="fine center">Arth · local-first · no accounts, no servers</p>
    </div>
  )
}

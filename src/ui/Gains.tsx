import { useState } from 'react'
import { BUCKET_LABEL, addBuckets, currentFy, estimateTax, fyEnd, reportsForFy, rulesFor } from '../engine/capgains'
import type { Buckets } from '../engine/capgains'
import { inr } from '../engine/finance'
import type { Layout } from '../store/drive'
import type { AppState } from '../types'
import { Bar } from './common'
import { SyncSheet } from './Sync'

type Update = (fn: (s: AppState) => AppState) => void

const KIND_LABEL = { mf: 'Mutual funds', stocks: 'Stocks', all: 'Tax P&L (stocks, MFs, F&O)' } as const
const longDate = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })

/** Realised capital gains for a financial year, from Groww / Zerodha reports, with a tax estimate. */
export function GainsCard({ s, update, layout, n }: { s: AppState; update: Update; layout: Layout; n: number }) {
  const fys = [...new Set(s.gains.map(g => g.report.fy))].sort().reverse()
  const [picked, setPicked] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)
  const fy = picked && fys.includes(picked) ? picked : fys[0]

  const sync = <button className="primary sm" onClick={() => setSyncing(true)}>Sync from Drive</button>
  const sheet = syncing && <SyncSheet s={s} update={update} layout={layout} onClose={() => setSyncing(false)} />

  if (!fy) return (
    <section className="card">
      <div className="row split"><h3>{n} · Capital gains & tax</h3>{sync}</div>
      <p className="small muted">Put your <b>Groww</b> capital gains reports (mutual funds and stocks) or <b>Zerodha</b> Tax P&L (Excel) in <b>Arth/Zerodha</b>, <b>Arth/Mutual Funds & Demat (CAS)</b> or <b>Arth/Other</b> in Google Drive, then tap Sync.</p>
      <p className="fine">Groww: Reports → Capital gains. Zerodha: Console → Reports → Tax P&L → download Excel for the financial year.</p>
      {sheet}
    </section>
  )

  const { used, superseded } = reportsForFy(s.gains, fy)
  const b = addBuckets(used.map(g => g.report.buckets))
  const est = estimateTax(b, fy, s.profile.taxSlabPct)
  const rules = rulesFor(fy)
  const isCurrent = fy === currentFy()
  const brokers = new Set(used.map(g => g.report.broker))
  const remove = (id: string) => update(x => {
    const g = x.gains.find(y => y.id === id)
    const driveFiles = { ...x.driveFiles }
    if (g?.driveFileId) delete driveFiles[g.driveFileId] // so the next Sync re-reads it if it's still in Drive
    return { ...x, driveFiles, gains: x.gains.filter(y => y.id !== id) }
  })

  return (
    <section className="card">
      <div className="row split">
        <h3>{n} · Capital gains & tax</h3>
        {fys.length > 1
          ? <select value={fy} onChange={e => setPicked(e.target.value)} aria-label="Financial year">{fys.map(f => <option key={f} value={f}>FY {f}</option>)}</select>
          : <span className="pill">FY {fy}</span>}
      </div>

      <ul className="kv">
        {(Object.keys(BUCKET_LABEL) as (keyof Buckets)[]).filter(k => Math.round(b[k])).map(k => (
          <li key={k}><span>{BUCKET_LABEL[k]}</span><b className={b[k] < 0 ? 'bad' : ''}>{inr(b[k])}</b></li>
        ))}
        {!(Object.keys(BUCKET_LABEL) as (keyof Buckets)[]).some(k => Math.round(b[k])) && <li><span>No realised gains or losses</span><b>{inr(0)}</b></li>}
      </ul>

      <h4 className="small">Long-term equity gains: {inr(est.ltcgUsed)} of {inr(rules.exempt)} tax-free</h4>
      <Bar pct={(est.ltcgUsed / rules.exempt) * 100} tone={est.exemptionLeft ? 'good' : 'warn'} />
      {isCurrent && est.exemptionLeft > 0 && (
        <p className="small">You can still book about <b className="good">{inr(est.exemptionLeft)}</b> of long-term equity gains tax-free before {longDate(fyEnd(fy))}, by selling units held over a year and buying them back (this raises your cost price, so less tax later).{brokers.size < 2 ? ' Add reports from every broker first: the limit is shared.' : ''}</p>
      )}

      <details>
        <summary className="small"><b>Estimated tax on these: {inr(est.total)}</b></summary>
        <ul className="kv small">
          {est.lines.filter(l => l.base > 0).map(l => <li key={l.label}><span>{l.label}: {inr(l.base)} × {l.rate}%</span><b>{inr(l.tax)}</b></li>)}
          <li><span>Health & education cess 4%</span><b>{inr(est.cess)}</b></li>
        </ul>
        <p className="fine">Rough estimate at your {s.profile.taxSlabPct}% slab (set in Settings). Ignores surcharge, the Sec 87A rebate, unused basic exemption and losses brought forward from earlier years. Check with your CA or the pre-filled ITR before paying.</p>
      </details>
      {est.notes.map(t => <p key={t} className="notice small">{t}</p>)}
      {isCurrent && est.total > 10_000 && (
        <p className="notice small">More than ₹10,000 of tax on this year's gains: pay advance tax by the next due date (15 Jun / 15 Sep / 15 Dec / 15 Mar) to avoid interest under Sec 234B/234C.</p>
      )}

      <h4 className="small">Reports</h4>
      <ul className="list">
        {[...used, ...superseded].map(g => (
          <li key={g.id}>
            <div>
              <b>{g.report.broker} · {KIND_LABEL[g.report.kind]}</b>
              <span className="muted small">{g.fileName}{g.report.from && g.report.to ? ` · ${g.report.from} → ${g.report.to}` : ''}{superseded.includes(g) ? ' · not counted (a longer report covers it)' : ''}</span>
            </div>
            <div className="right"><button className="link bad small" aria-label={`Remove ${g.fileName}`} onClick={() => remove(g.id)}>Remove</button></div>
          </li>
        ))}
      </ul>
      <div className="row split">{sync}</div>
      {sheet}
    </section>
  )
}

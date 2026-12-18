import { useState } from 'react'
import { average, fullMonths, monthly, notes, topPayees } from '../engine/cashflow'
import type { Month } from '../engine/cashflow'
import { inr } from '../engine/finance'
import { CATEGORY_META } from '../engine/statement'
import type { TxnCategory } from '../engine/statement'
import type { AppState } from '../types'
import { Bar, Sheet } from './common'

const RANGES = [{ id: 3, label: '3 months' }, { id: 6, label: '6 months' }, { id: 12, label: '12 months' }, { id: 0, label: 'All' }] as const
const mon = (ym: string) => new Date(ym + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short', year: '2-digit' })

/** Home card: this period's net earning, spending and saving, opening the full analysis. */
export function CashflowCard({ s }: { s: AppState }) {
  const [open, setOpen] = useState(false)
  const all = monthly(s.transactions)
  const ms = fullMonths(all, s.transactions).slice(-3)
  const avg = average(ms.length ? ms : all.slice(-3))
  if (!avg) return null
  return (
    <section className="card tap" onClick={() => setOpen(true)}>
      <div className="row split"><h3>Money in & out</h3><span className="small muted">avg / month · {ms.length || all.slice(-3).length} mo</span></div>
      <ul className="kv">
        <li><span>Net earning</span><b className="good">{inr(avg.earned)}</b></li>
        <li><span>Net spending</span><b className="bad">{inr(avg.spent)}</b></li>
        {avg.emi > 0 && <li><span>EMIs</span><b>{inr(avg.emi)}</b></li>}
        <li><span>Left to save</span><b className={avg.net >= 0 ? 'good' : 'bad'}>{inr(avg.net)}{avg.rate !== null ? ` · ${avg.rate.toFixed(0)}%` : ''}</b></li>
      </ul>
      {avg.salary === 0 && avg.earned > 0 && <p className="notice small">No salary found in these months. Add the companies you've worked for under Settings → Salary comes from.</p>}
      <p className="small muted">Tap for month by month, categories and where it goes →</p>
      {open && <CashflowSheet s={s} onClose={() => setOpen(false)} />}
    </section>
  )
}

function CashflowSheet({ s, onClose }: { s: AppState; onClose: () => void }) {
  const [range, setRange] = useState<number>(6)
  const all = fullMonths(monthly(s.transactions), s.transactions)
  const ms = range ? all.slice(-range) : all
  const avg = average(ms)
  const from = ms[0]?.month, to = ms.at(-1)?.month
  const txns = from && to ? s.transactions.filter(t => t.date.slice(0, 7) >= from && t.date.slice(0, 7) <= to) : []
  const payees = topPayees(txns)
  const top = Math.max(1, ...ms.map(m => Math.max(m.earned, m.spent + m.emi)))
  const cats = avg ? (Object.entries(avg.byCategory) as [TxnCategory, number][])
    .filter(([c]) => ['essential', 'other'].includes(CATEGORY_META[c].kind)).sort((a, b) => b[1] - a[1]) : []

  return (
    <div onClick={e => e.stopPropagation()}>
      <Sheet title="Money in & out" onClose={onClose}>
        <div className="form">
          <div className="row gap wrap">
            {RANGES.map(r => <button key={r.id} className={`sm ${range === r.id ? 'primary' : ''}`} onClick={() => setRange(r.id)}>{r.label}</button>)}
          </div>
          {!avg ? <p className="muted">Not enough full months of bank statements yet. Sync statements covering at least one whole month.</p> : (
            <>
              <p className="small muted">{ms.length} full month{ms.length === 1 ? '' : 's'}, {mon(from!)} – {mon(to!)}. Averages per month; own-account transfers and refunds left out.</p>
              <ul className="kv">
                <li><span>Net earning</span><b className="good">{inr(avg.earned)}</b></li>
                <li className="small muted"><span>· Salary</span><span>{inr(avg.salary)}</span></li>
                <li className="small muted"><span>· Interest, other income, money received</span><span>{inr(avg.otherIn)}</span></li>
                <li><span>Net spending</span><b className="bad">{inr(avg.spent)}</b></li>
                <li className="small muted"><span>· Essentials</span><span>{inr(avg.essential)}</span></li>
                <li className="small muted"><span>· Everything else</span><span>{inr(avg.other)}</span></li>
                <li><span>Loan EMIs</span><b>{inr(avg.emi)}</b></li>
                <li><span>Left after spending & EMIs</span><b className={avg.net >= 0 ? 'good' : 'bad'}>{inr(avg.net)}{avg.rate !== null ? ` (${avg.rate.toFixed(0)}% of earning)` : ''}</b></li>
                <li><span>Of which went into SIPs / investments</span><b>{inr(avg.invested)}</b></li>
                {avg.moved > 0 && <li className="small muted"><span>Moved between your own accounts (not counted)</span><span>{inr(avg.moved)}</span></li>}
              </ul>

              {notes(ms).map(n => <p key={n} className="notice small">{n}</p>)}

              <h3>Month by month</h3>
              <ul className="months">
                {[...ms].reverse().map(m => <MonthRow key={m.month} m={m} top={top} />)}
              </ul>

              <h3>Where it goes</h3>
              <ul className="spend">
                {cats.map(([c, v]) => (
                  <li key={c}><span>{CATEGORY_META[c].label}</span><b>{inr(v)}/mo</b>
                    <Bar pct={(v / cats[0][1]) * 100} tone={CATEGORY_META[c].kind === 'essential' ? 'accent' : 'warn'} /></li>
                ))}
              </ul>

              {payees.length > 0 && (
                <>
                  <h3>Top payees</h3>
                  <ul className="list">
                    {payees.map(p => (
                      <li key={p.name}>
                        <div><b>{p.name}</b><span className="muted small">{CATEGORY_META[p.category].label} · {p.count} payment{p.count === 1 ? '' : 's'}</span></div>
                        <div className="right"><b>{inr(p.total)}</b><span className="muted small">{inr(p.total / ms.length)}/mo</span></div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <p className="fine">Based only on bank accounts you've synced. A transfer between two of your accounts (e.g. salary account → spending account) is matched by amount and date and left out, so sync both accounts for the same months. Spending on a credit card shows up as one "Credit card bill" payment; money moved between your own accounts is left out when Arth can tell.</p>
            </>
          )}
        </div>
      </Sheet>
    </div>
  )
}

function MonthRow({ m, top }: { m: Month; top: number }) {
  return (
    <li>
      <div className="row split small"><b>{mon(m.month)}</b><span>in <b className="good">{inr(m.earned)}</b> · out <b className="bad">{inr(m.spent + m.emi)}</b> · left <b className={m.net >= 0 ? 'good' : 'bad'}>{inr(m.net)}</b></span></div>
      <div className="mbar"><i className="in" style={{ width: `${(m.earned / top) * 100}%` }} /></div>
      <div className="mbar"><i className="out" style={{ width: `${(m.spent / top) * 100}%` }} /><i className="emi" style={{ width: `${(m.emi / top) * 100}%` }} /></div>
    </li>
  )
}

import { useMemo, useState } from 'react'
import { BREAK_DEFAULTS, BUFFER_MONTHS, TIERS, breakPlan, checklist, parkingAdvice } from '../engine/careerBreak'
import type { BreakMonth, BreakSettings } from '../engine/careerBreak'
import { inr, yearsMonths } from '../engine/finance'
import type { AppState } from '../types'
import { barPath, mon, niceStep, short, slot } from './chart'
import { Bar, Num, Toggle } from './common'

type Update = (fn: (s: AppState) => AppState) => void
const LEAVE = [0, 3, 6, 12]
const BREAK = [3, 6, 12, 18]
const today = () => new Date().toISOString().slice(0, 10)
const lasts = (n: number | null) => n === null ? 'more than 5 years' : n <= 0 ? 'not even a month' : yearsMonths(n)

/** "If I leave my job in N months and have no job for M months": what to do before, during and after. */
export function CareerBreak({ s, update }: { s: AppState; update: Update }) {
  const set = (x: Partial<BreakSettings>) => update(st => ({ ...st, prefs: { ...st.prefs, careerBreak: { ...(st.prefs.careerBreak ?? {}), ...x } } }))
  const p = useMemo(() => breakPlan(s, s.prefs.careerBreak ?? {}, today()), [s])
  const st = p.settings
  const [table, setTable] = useState(false)

  if (!p.income || !p.essential) {
    return (
      <section className="card">
        <h3>4 · If you take a career break</h3>
        <p className="muted">Sync your bank statements (or fill in income and expenses in Settings) to plan a break.</p>
      </section>
    )
  }

  const covered = p.gap <= 0
  const leaveMonth = p.months[st.leaveIn]?.month
  const endMonth = p.months[st.leaveIn + st.breakMonths - 1]?.month
  const saveRoom = p.surplus - (st.pauseSips ? 0 : p.sip)

  return (
    <section className="card">
      <h3>4 · If you take a career break</h3>
      <p className="small muted">Plan for leaving your job and living without a salary for a while. Uses your statements{p.stats ? ` (${p.stats.months} months, ${mon(p.stats.from)} – ${mon(p.stats.to)})` : ''}, holdings and loans.</p>

      <div className="filters">
        <div className="field"><span className="field-label">I leave my job</span>
          <div className="row gap wrap">
            <div className="seg" role="group" aria-label="Leave in">
              {LEAVE.map(n => <button key={n} className={st.leaveIn === n ? 'on' : ''} onClick={() => set({ leaveIn: n })}>{n ? `${n} mo` : 'Now'}</button>)}
            </div>
            <span className="small muted">or in</span><div style={{ width: 80 }}><Num value={st.leaveIn} label="Months until I leave" suffix="mo" onChange={v => set({ leaveIn: Math.max(0, Math.min(36, Math.round(v))) })} /></div>
          </div>
        </div>
        <div className="field"><span className="field-label">Without a job for</span>
          <div className="row gap wrap">
            <div className="seg" role="group" aria-label="Break length">
              {BREAK.map(n => <button key={n} className={st.breakMonths === n ? 'on' : ''} onClick={() => set({ breakMonths: n })}>{n} mo</button>)}
            </div>
            <span className="small muted">or</span><div style={{ width: 80 }}><Num value={st.breakMonths} label="Months without a job" suffix="mo" onChange={v => set({ breakMonths: Math.max(1, Math.min(36, Math.round(v))) })} /></div>
          </div>
        </div>
      </div>

      <details>
        <summary className="small">More: final settlement, income during the break, health cover, cuts</summary>
        <div className="form">
          <label className="field"><span className="field-label">Final settlement when you leave (₹)</span><Num value={st.severance} onChange={v => set({ severance: v })} /><span className="field-hint">Notice pay, leave encashment, gratuity, bonus.</span></label>
          <label className="field"><span className="field-label">Income during the break (₹/month)</span><Num value={st.incomeDuring} onChange={v => set({ incomeDuring: v })} /><span className="field-hint">Freelance work, rent received, interest you'll take out.</span></label>
          <label className="field"><span className="field-label">Your own health cover (₹/year)</span><Num value={st.healthPerYear} placeholder={String(BREAK_DEFAULTS.healthPerYear)} onChange={v => set({ healthPerYear: v })} /><span className="field-hint">Company cover ends on your last day.</span></label>
          <label className="field"><span className="field-label">Cut non-essential spending during the break (%)</span><Num value={st.cutPct} onChange={v => set({ cutPct: Math.max(0, Math.min(90, v)) })} /><span className="field-hint">Day-to-day top-ups, card bills, eating out, shopping. Rent, bills and EMIs stay.</span></label>
          <Toggle label="Pause SIPs until I leave" checked={st.pauseSips} onChange={b => set({ pauseSips: b })} />
        </div>
      </details>

      <div className="kv-hero">
        <div className="big-sm">{inr(p.target)}</div>
        <p className="small muted">needed: {st.breakMonths} months × {inr(p.needPerMonth)} a month + {BUFFER_MONTHS} months' buffer for the job search running long</p>
        <Bar pct={p.target ? (p.safeAtLeave / p.target) * 100 : 0} tone={covered ? 'good' : p.safeAtLeave >= p.target * 0.6 ? 'warn' : 'bad'} />
        <div className="row split small">
          <span>Safe money when you leave{leaveMonth && st.leaveIn ? ` (${mon(leaveMonth)})` : ''}: <b>{inr(p.safeAtLeave)}</b></span>
          <b className={covered ? 'good' : 'bad'}>{covered ? 'Covered' : `Short ${inr(p.gap)}`}</b>
        </div>
        <p className="small">Without a job, your money lasts <b>{lasts(p.runway)}</b> ({lasts(p.safeRunway)} on safe money alone, before touching investments).</p>
      </div>

      <RunwayChart months={p.months} leaveIn={st.leaveIn} breakMonths={st.breakMonths} runway={p.runway} />

      <h4>Before you leave{st.leaveIn ? ` · next ${st.leaveIn} month${st.leaveIn === 1 ? '' : 's'}` : ''}</h4>
      <ul className="why">
        {st.leaveIn > 0 && (p.savePerMonth > 0
          ? <li>Put <b>{inr(p.savePerMonth)}/month</b> into safe money to reach {inr(p.target)} by {mon(leaveMonth!)}. You have about {inr(Math.max(0, saveRoom))} a month left after spending, EMIs{!st.pauseSips && p.sip > 0 ? ' and SIPs' : ''}{saveRoom >= p.savePerMonth ? ': enough.' : `: ${inr(p.savePerMonth - Math.max(0, saveRoom))} short.`}</li>
          : <li>Your safe money already covers the break. Keep it where it is; don't spend it on a big purchase before you leave.</li>)}
        {st.leaveIn > 0 && !st.pauseSips && p.sip > 0 && saveRoom < p.savePerMonth && <li>Pause or cut your SIPs (about {inr(p.sip)}/month) until you leave: that frees {inr(p.sip * st.leaveIn)} for the break fund. Restart them with the next job.</li>}
        <li>{parkingAdvice(st.leaveIn)}</li>
        {p.locked.length > 0 && <li>Locked until after you leave: {p.locked.slice(0, 4).map(l => `${l.asset.name} (${inr(l.value)}, ${mon(l.date)})`).join(', ')}. Don't count on it for the break.</li>}
        {p.emiNow > 0 && <li>Don't prepay loans before the break: cash in hand matters more. Your EMIs ({inr(p.emiNow)}/month) continue without a salary.</li>}
      </ul>

      <h4>During the break{endMonth && leaveMonth ? ` · ${mon(leaveMonth)} – ${mon(endMonth)}` : ''}</h4>
      <ul className="kv">
        <li><span>Essentials (rent, bills, groceries, insurance)</span><b>{inr(p.essential)}</b></li>
        <li><span>Other spending{st.cutPct ? ` (cut ${st.cutPct}%)` : ''}</span><b>{inr(Math.round(p.other * (1 - st.cutPct / 100)))}</b></li>
        <li><span>Health cover</span><b>{inr(Math.round(st.healthPerYear / 12))}</b></li>
        {p.emiNow > 0 && <li><span>Loan EMIs</span><b>{inr(p.needPerMonth - p.burn + st.incomeDuring)}</b></li>}
        {st.incomeDuring > 0 && <li><span>Income during the break</span><b className="good">−{inr(st.incomeDuring)}</b></li>}
        <li><span>Needed each month</span><b className="bad">{inr(p.needPerMonth)}</b></li>
      </ul>
      {p.emiShare > 40 && <p className="notice small">EMIs are {p.emiShare.toFixed(0)}% of what you'd need each month. Ask your lender about a moratorium or longer tenure before leaving, and keep at least 3 EMIs aside.</p>}
      {p.sells.length > 0 && (
        <>
          <p className="small">Use money in this order (safest first, equity last):</p>
          <ol className="small">
            {p.sells.map(x => <li key={x.tier}>{TIERS[x.tier]}: <b>{inr(x.amount)}</b>{x.estTax ? ` · about ${inr(x.estTax)} tax on gains` : ''}{x.tier === 1 ? ' · break FDs that mature last first; expect a small penalty' : ''}{x.tier === 4 ? ' · sell units held over a year first; ₹1.25 lakh of long-term gains a year is tax-free' : ''}</li>)}
          </ol>
        </>
      )}

      <h4>{covered ? 'After the break' : 'If the money runs short'}</h4>
      <ul className="why">
        {covered
          ? <li>The break is covered with {inr(Math.max(0, p.safeAtLeave - p.target))} of safe money to spare. Leave equity invested for the long run (3+ years). Restart SIPs with the first salary.</li>
          : <li>You'd need {inr(p.gap)} more safe money, a shorter break, or cuts.</li>}
        {p.cuts.filter(c => c.runway === null || (p.runway !== null && c.runway > p.runway)).map(c => <li key={c.pct}>Cut non-essential spending by {c.pct}% during the break: money lasts {lasts(c.runway)} instead of {lasts(p.runway)}.</li>)}
        {p.runway !== null && p.runway < st.breakMonths && <li className="bad">At this rate the money runs out {st.breakMonths - p.runway} month{st.breakMonths - p.runway === 1 ? '' : 's'} before the break ends, even after selling investments.</li>}
      </ul>

      <h4>Checklist</h4>
      <ul className="why">{checklist(st, today(), s.loans.length > 0).map(c => <li key={c.text}><b>{c.month === 'Now' ? 'Now' : mon(c.month)}</b> · {c.text}</li>)}</ul>

      <button className="link small" onClick={() => setTable(t => !t)}>{table ? 'Hide' : 'Show'} month by month</button>
      {table && (
        <table className="tbl">
          <thead><tr><th>Month</th><th>In</th><th>Out</th><th>Left</th></tr></thead>
          <tbody>
            {p.months.slice(0, Math.min(p.months.length, st.leaveIn + Math.max(st.breakMonths, p.runway ?? 0) + 2)).map(m => (
              <tr key={m.index} className={m.phase === 'work' ? '' : 'muted-row'}>
                <td>{mon(m.month)}{m.phase === 'break' ? ' ·' : ''}</td><td>{inr(m.income)}</td><td>{inr(m.spend + m.emi)}</td><td className={m.end > 0 ? '' : 'bad'}>{inr(m.end)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="fine">Rough plan. Uses today's values with no market growth, your average spending, and EMIs until each loan ends. "Safe money" is savings, FDs, liquid and debt funds; investments are gold and equity. Property is not counted. Months marked · are without a job.</p>
    </section>
  )
}

/** Money left at the end of each month: safe money and investments stacked; the break is shaded. */
function RunwayChart({ months, leaveIn, breakMonths, runway }: { months: BreakMonth[]; leaveIn: number; breakMonths: number; runway: number | null }) {
  const [hover, setHover] = useState<number | null>(null)
  const n = Math.min(months.length, Math.max(leaveIn + breakMonths + 3, leaveIn + (runway ?? breakMonths) + 2), 48)
  const ms = months.slice(0, n)
  const W = 340, H = 180, L = 44, R = 6, T = 10, B = 24
  const pw = W - L - R, ph = H - T - B
  const max = Math.max(1, ...ms.map(m => m.end))
  const step = niceStep(max / 4), yMax = Math.ceil(max / step) * step
  const y = (v: number) => T + ph - (v / yMax) * ph
  const col = pw / Math.max(1, ms.length)
  const bw = Math.max(3, Math.min(18, col * 0.6))
  const labelEvery = Math.ceil(ms.length / 6)
  const x0 = L + col * Math.min(leaveIn, ms.length), x1 = L + col * Math.min(leaveIn + breakMonths, ms.length)
  return (
    <div className="chart" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Money left each month">
        <rect x={x0} y={T} width={Math.max(0, x1 - x0)} height={ph} className="band" />
        <text x={(x0 + x1) / 2} y={T + 10} className="tick" textAnchor="middle">no job</text>
        {Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => i * step).map(v => (
          <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="grid" /><text x={L - 6} y={y(v) + 3} className="tick" textAnchor="end">{short(v)}</text></g>
        ))}
        {ms.map((m, i) => {
          const cx = L + col * i + col / 2
          const safe = Math.max(0, m.safeEnd), inv = Math.max(0, m.end - m.safeEnd)
          const hs = y(0) - y(safe), hi = y(safe) - y(safe + inv)
          return (
            <g key={m.index} opacity={hover === null || hover === i ? 1 : 0.45}>
              {safe > 0 && <path d={barPath(cx - bw / 2, y(safe), bw, hs, inv <= 0)} fill={slot(0)} />}
              {inv > 0 && <path d={barPath(cx - bw / 2, y(safe + inv), bw, Math.max(0, hi - (safe > 0 ? 2 : 0)), true)} fill={slot(1)} />}
              {(i % labelEvery === 0) && <text x={cx} y={H - 8} className="tick" textAnchor="middle">{mon(m.month)}</text>}
              <rect x={L + col * i} y={T} width={col} height={ph} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(h => h === i ? null : i)} />
            </g>
          )
        })}
        <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} className="axis" />
      </svg>
      {hover !== null && (
        <div className="tip" style={{ left: `${Math.min(70, Math.max(30, ((L + col * hover + col / 2) / W) * 100))}%` }}>
          <b>{mon(ms[hover].month)} · {ms[hover].phase === 'work' ? 'working' : 'no job'}</b>
          <div className="row split"><span>In</span><span>{inr(ms[hover].income)}</span></div>
          <div className="row split"><span>Out (spending + EMIs)</span><span>{inr(ms[hover].spend + ms[hover].emi)}</span></div>
          <div className="row split"><span><i className="swatch" style={{ background: slot(0) }} />Safe money</span><span>{inr(ms[hover].safeEnd)}</span></div>
          <div className="row split"><span><i className="swatch" style={{ background: slot(1) }} />Investments</span><span>{inr(ms[hover].end - ms[hover].safeEnd)}</span></div>
        </div>
      )}
      <div className="legend-row"><span><i className="swatch" style={{ background: slot(0) }} />Safe money</span><span><i className="swatch" style={{ background: slot(1) }} />Investments</span><span><i className="swatch band-swatch" />No job</span></div>
    </div>
  )
}

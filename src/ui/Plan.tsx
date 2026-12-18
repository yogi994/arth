import { profileOf } from '../engine/cashflow'
import { useState } from 'react'
import { ASSUME, emergencyFund, inr, monthlySurplus, rankLoans, surplusPlan, yearsMonths } from '../engine/finance'
import type { Layout } from '../store/drive'
import type { AppState } from '../types'
import { Bar, Empty, Num } from './common'
import { GainsCard } from './Gains'
import { CareerBreak } from './CareerBreak'

const VERDICT = {
  close_first: { label: 'Close first', tone: 'bad' },
  prepay: { label: 'Prepay', tone: 'warn' },
  split: { label: 'Split: prepay + invest', tone: 'accent' },
  keep: { label: 'Keep, invest instead', tone: 'good' },
} as const

export function Plan({ s, update, layout }: { s: AppState; update: (fn: (s: AppState) => AppState) => void; layout: Layout }) {
  const ef = emergencyFund(s)
  const loans = rankLoans(s)
  const cash = monthlySurplus(s)
  const [extra, setExtra] = useState(Math.max(0, Math.round(cash.surplus)))
  const plan = surplusPlan(s, extra)

  return (
    <div className="stack">
      <section className="card">
        <h3>1 · Emergency fund</h3>
        {!profileOf(s).essentialExpenses ? (
          <p className="muted">Add your essential monthly expenses in Settings to calculate this.</p>
        ) : (
          <>
            <div className="big-sm">{inr(ef.target)}</div>
            <p className="small muted">{ef.months} months × {inr(ef.monthlyNeed)} (essential expenses + EMIs)</p>
            <Bar pct={ef.target ? (ef.available / ef.target) * 100 : 0} tone={ef.status === 'ok' ? 'good' : ef.status === 'partial' ? 'warn' : 'bad'} />
            <div className="row split small"><span>You have {inr(ef.available)} in savings, FDs and liquid funds</span><b className={ef.gap ? 'bad' : 'good'}>{ef.gap ? `Short ${inr(ef.gap)}` : 'Covered'}</b></div>
            <ul className="why">{ef.reasons.map(r => <li key={r}>{r}</li>)}</ul>
            <p className="small muted">Keep it in a savings account, auto-sweep FD or liquid fund, so you can reach it within a day. Don't count stocks, equity funds or gold.</p>
          </>
        )}
      </section>

      <section className="card">
        <h3>2 · Which loan to close</h3>
        {loans.length === 0 ? <p className="muted">No loans. Nice!</p> : (
          <ol className="loans">
            {loans.map(r => (
              <li key={r.loan.id}>
                <div className="row split">
                  <b>{r.loan.name}</b>
                  <span className={`pill ${VERDICT[r.verdict].tone}`}>{VERDICT[r.verdict].label}</span>
                </div>
                <div className="small">
                  {r.loan.rate}%{r.effNote ? <> → <b>{r.effRate.toFixed(1)}%</b> {r.effNote}</> : ''} · {inr(r.loan.outstanding)} outstanding{r.loan.monthsLeft ? ` · ${yearsMonths(r.loan.monthsLeft)} left` : ''}
                </div>
                <p className="small muted">{r.why}</p>
                {r.impact100k.prepay > 0 && isFinite(r.impact100k.interestSaved) && (
                  <p className="small">Prepaying {inr(r.impact100k.prepay)} saves <b className="good">{inr(r.impact100k.interestSaved)}</b> interest{r.impact100k.monthsSaved ? ` and ${r.impact100k.monthsSaved} EMIs (${yearsMonths(r.impact100k.monthsSaved)} sooner)` : ''}.</p>
                )}
              </li>
            ))}
          </ol>
        )}
        {loans.length > 0 && (
          <p className="fine">Ranked by effective interest after tax benefits. When prepaying, ask the bank to reduce the tenure and keep the EMI the same: it saves the most interest.</p>
        )}
      </section>

      <section className="card">
        <h3>3 · What to do with extra money</h3>
        <label className="field">
          <span className="field-label">Amount you have to put to work</span>
          <Num value={extra} onChange={setExtra} />
          <span className="field-hint">
            {cash.surplus > 0 ? <>Your monthly surplus is {inr(cash.surplus)}. <button className="link" onClick={() => setExtra(Math.round(cash.surplus))}>Use it</button> · <button className="link" onClick={() => setExtra(Math.round(cash.surplus * 12))}>Use 1 year</button></> : 'Enter a bonus, savings or any lump sum.'}
          </span>
        </label>
        {plan.notes.map(n => <p key={n} className="notice small">{n}</p>)}
        {extra <= 0 ? <Empty title="Enter an amount" body="Arth will split it step by step." /> : (
          <ol className="steps">
            {plan.steps.map((st, i) => (
              <li key={i} className={st.kind}>
                <div className="row split"><b>{st.title}</b><b>{inr(st.amount)}</b></div>
                <p className="small muted">{st.detail}</p>
              </li>
            ))}
          </ol>
        )}
      </section>

      <CareerBreak s={s} update={update} />

      <GainsCard s={s} update={update} layout={layout} n={5} />

      <details className="card assumptions">
        <summary>Assumptions used</summary>
        <ul className="kv small">
          <li><span>Equity long-run return</span><b>{ASSUME.equityReturn}%</b></li>
          <li><span>Debt / FD return</span><b>{ASSUME.debtReturn}%</b></li>
          <li><span>Inflation</span><b>{ASSUME.inflation}%</b></li>
          <li><span>Always clear loans above</span><b>{ASSUME.highInterest}%</b></li>
          <li><span>Prepay rather than invest above</span><b>{ASSUME.prepayIfAbove}%</b></li>
          <li><span>Split between</span><b>{ASSUME.splitIfAbove}–{ASSUME.prepayIfAbove}%</b></li>
        </ul>
        <p className="fine">General guidance based on common Indian personal-finance rules, not personalised financial advice.</p>
      </details>
    </div>
  )
}

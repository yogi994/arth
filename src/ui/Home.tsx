import { profileOf } from '../engine/cashflow'
import { emergencyFund, inr, monthlySurplus, portfolioXirr, rankLoans, totals } from '../engine/finance'
import { withOrderFlows } from '../engine/orders'
import { withoutHome } from '../engine/property'
import { CashflowCard } from './Cashflow'
import { CATEGORY_META, summarize } from '../engine/statement'
import type { AppState } from '../types'
import { Bar, colorAt, Donut, Empty } from './common'

export type Tab = 'home' | 'holdings' | 'plan' | 'goals' | 'settings'

function Trend({ s }: { s: AppState }) {
  const pts = s.snapshots.slice(-24)
  if (pts.length < 2) return null
  const vals = pts.map(p => p.netWorth)
  const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1
  const d = vals.map((v, i) => `${(i / (vals.length - 1)) * 100},${30 - ((v - min) / span) * 28}`).join(' ')
  const change = vals.at(-1)! - vals[0]
  return (
    <div className="trend">
      <svg viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden><polyline points={d} fill="none" stroke="var(--accent)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" /></svg>
      <span className={change >= 0 ? 'good' : 'bad'}>{change >= 0 ? '▲' : '▼'} {inr(Math.abs(change))} since {pts[0].date}</span>
    </div>
  )
}

/** Average monthly spending by category over the last 90 days of imported transactions. */
function Spending({ s }: { s: AppState }) {
  const last = s.transactions.at(-1)?.date
  if (!last) return null
  const since = new Date(Date.parse(last) - 90 * 86400000).toISOString().slice(0, 10)
  const sum = summarize(s.transactions.filter(t => t.date >= since))
  if (!sum) return null
  const spend = sum.byCategory.filter(c => ['essential', 'other'].includes(CATEGORY_META[c.category].kind))
  const total = spend.reduce((a, c) => a + c.monthly, 0)
  const top = spend.slice(0, 6)
  return (
    <section className="card">
      <h3>Spending · {inr(total)}/month</h3>
      <p className="small muted">Average from bank statements, {sum.from} to {sum.to}</p>
      <ul className="spend">
        {top.map(c => (
          <li key={c.category}>
            <span>{CATEGORY_META[c.category].label}</span><b>{inr(c.monthly)}</b>
            <Bar pct={total ? (c.monthly / top[0].monthly) * 100 : 0} tone={CATEGORY_META[c.category].kind === 'essential' ? 'accent' : 'warn'} />
          </li>
        ))}
      </ul>
    </section>
  )
}

export function Home({ s, go, update }: { s: AppState; go: (t: Tab) => void; update: (fn: (s: AppState) => AppState) => void }) {
  const t = totals(s)
  const ef = emergencyFund(s)
  const cash = monthlySurplus(s)
  const loans = rankLoans(s)
  const xr = portfolioXirr(withOrderFlows(s))
  const nh = withoutHome(s)
  const topLoan = loans.find(l => l.verdict === 'close_first' || l.verdict === 'prepay')
  const prof = profileOf(s)
  const profileMissing = !prof.monthlyIncome || !prof.essentialExpenses

  if (!s.assets.length && !s.loans.length) {
    return (
      <Empty title="Welcome to Arth"
        body="Start by adding your income and expenses, then your assets and loans. Arth will work out your emergency fund, which loan to close and what to do with spare money."
        action={<div className="row gap"><button className="primary" onClick={() => go('settings')}>Add income & expenses</button><button onClick={() => go('holdings')}>Add assets</button></div>} />
    )
  }

  return (
    <div className="stack">
      <section className="card hero">
        <span className="muted small">Net worth</span>
        <div className="big">{inr(t.netWorth)}</div>
        <div className="row split small">
          <span>Assets <b>{inr(t.assets)}</b></span>
          <span>Loans <b className="bad">{inr(t.loans)}</b></span>
          {xr !== null && <span>XIRR <b className={xr >= 0 ? 'good' : 'bad'}>{xr.toFixed(1)}%</b></span>}
        </div>
        {nh.homes > 0 && (
          <div className="row split small">
            <span className="muted">Without your home{nh.homeLoans ? ' & its loan' : ''}</span>
            <b>{inr(nh.netWorth)}</b>
          </div>
        )}
        <Trend s={s} />
      </section>

      {profileMissing && (
        <button className="card notice" onClick={() => go('settings')}>
          Add your monthly income and expenses in Settings to get emergency-fund and surplus advice →
        </button>
      )}

      <section className="card">
        <h3>Allocation</h3>
        <div className="alloc">
          <Donut parts={t.allocation.map(a => ({ label: a.label, value: a.value }))} center={<span className="small muted">{t.allocation.length} {t.allocation.length === 1 ? 'class' : 'classes'}</span>} />
          <ul className="legend">
            {t.allocation.map((a, i) => (
              <li key={a.cls}><i style={{ background: colorAt(i) }} /> <span>{a.label}</span> <b>{a.pct.toFixed(0)}%</b> <span className="muted">{inr(a.value)}</span></li>
            ))}
          </ul>
        </div>
      </section>

      {!profileMissing && (
        <section className="card tap" onClick={() => go('plan')}>
          <h3>Emergency fund</h3>
          <div className="row split">
            <span>{inr(ef.available)} of {inr(ef.target)}</span>
            <b className={ef.status === 'ok' ? 'good' : ef.status === 'partial' ? 'warn' : 'bad'}>{ef.coveredMonths.toFixed(1)} / {ef.months} months</b>
          </div>
          <Bar pct={ef.target ? (ef.available / ef.target) * 100 : 0} tone={ef.status === 'ok' ? 'good' : ef.status === 'partial' ? 'warn' : 'bad'} />
          <p className="small muted">{ef.gap > 0 ? `Short by ${inr(ef.gap)}.` : 'Fully funded.'}</p>
        </section>
      )}

      {topLoan && (
        <section className="card tap" onClick={() => go('plan')}>
          <h3>Close this loan first</h3>
          <div className="row split"><b>{topLoan.loan.name}</b><b className="bad">{topLoan.effRate.toFixed(1)}%</b></div>
          <p className="small muted">{topLoan.why}</p>
        </section>
      )}

      {!profileMissing && (
        <section className="card tap" onClick={() => go('plan')}>
          <h3>Monthly cash flow</h3>
          <ul className="kv">
            <li><span>Take-home income</span><b>{inr(prof.monthlyIncome)}</b></li>
            <li><span>Expenses</span><b>−{inr(prof.essentialExpenses + prof.otherExpenses)}</b></li>
            <li><span>EMIs</span><b>−{inr(cash.emis)}</b></li>
            <li className="total"><span>Left to invest</span><b className={cash.surplus >= 0 ? 'good' : 'bad'}>{inr(cash.surplus)}</b></li>
          </ul>
          <p className="small muted">
            Savings rate {cash.savingsRate.toFixed(0)}%{cash.emiRatio > 40 ? ` · EMIs are ${cash.emiRatio.toFixed(0)}% of income (keep under 40%)` : ''}. Tap for what to do with it.
          </p>
        </section>
      )}

      <CashflowCard s={s} update={update} />
      <Spending s={s} />
    </div>
  )
}

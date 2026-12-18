import { profileOf } from '../engine/cashflow'
import { useState } from 'react'
import { goalPlan, inr, monthlySurplus, sum } from '../engine/finance'
import type { AppState, Goal } from '../types'
import { Bar, Empty, Field, Num, Sheet, uid } from './common'

type Update = (fn: (s: AppState) => AppState) => void

function GoalForm({ initial, onSave, onDelete, onClose }: { initial: Goal; onSave: (g: Goal) => void; onDelete?: () => void; onClose: () => void }) {
  const [g, setG] = useState(initial)
  const set = (p: Partial<Goal>) => setG(x => ({ ...x, ...p }))
  return (
    <Sheet title={initial.name ? 'Edit goal' : 'Add goal'} onClose={onClose}>
      <form className="form" onSubmit={e => { e.preventDefault(); if (g.name.trim() && g.targetDate) onSave(g) }}>
        <Field label="Goal" hint="e.g. Retirement, Child's education, Car, Home down payment"><input value={g.name} onChange={e => set({ name: e.target.value })} required /></Field>
        <Field label="Cost in today's money (₹)" hint="Arth adds 6% inflation automatically."><Num value={g.target} onChange={v => set({ target: v })} /></Field>
        <Field label="Target date"><input type="date" value={g.targetDate} onChange={e => set({ targetDate: e.target.value })} required /></Field>
        <Field label="Already saved for it (₹)"><Num value={g.saved} onChange={v => set({ saved: v })} /></Field>
        <div className="row gap end">
          {onDelete && <button type="button" className="danger" onClick={onDelete}>Delete</button>}
          <button className="primary">Save</button>
        </div>
      </form>
    </Sheet>
  )
}

export function Goals({ s, update }: { s: AppState; update: Update }) {
  const [edit, setEdit] = useState<Goal | null>(null)
  const plans = s.goals.map(g => ({ g, p: goalPlan(g) })).sort((a, b) => a.p.years - b.p.years)
  const totalSip = sum(plans.map(x => x.p.sip))
  const cash = monthlySurplus(s)
  const inYears = (y: number) => { const d = new Date(); d.setFullYear(d.getFullYear() + y); return d.toISOString().slice(0, 10) }

  return (
    <div className="stack">
      <section className="card">
        <div className="row split"><h3>Goals</h3><button className="primary sm" onClick={() => setEdit({ id: uid(), name: '', target: 0, targetDate: inYears(5), saved: 0 })}>+ Add</button></div>
        {plans.length === 0 ? <Empty title="No goals yet" body="Add goals like retirement, a car or a home down payment. Arth works out the monthly SIP and where to invest." /> : (
          <>
            <p className="small">You need <b>{inr(totalSip)}/month</b> across all goals.{' '}
              {profileOf(s).monthlyIncome > 0 && (totalSip <= cash.surplus
                ? <span className="good">Your surplus of {inr(cash.surplus)} covers it.</span>
                : <span className="bad">That's {inr(totalSip - cash.surplus)} more than your monthly surplus: extend dates or trim targets.</span>)}
            </p>
            <ul className="list goals">
              {plans.map(({ g, p }) => (
                <li key={g.id} className="tap" onClick={() => setEdit(g)}>
                  <div className="grow">
                    <div className="row split"><b>{g.name}</b><b>{p.sip > 0 ? `${inr(p.sip)}/mo` : <span className="good">On track</span>}</b></div>
                    <span className="muted small">{inr(p.futureTarget)} needed in {p.years.toFixed(1)} yrs ({inr(g.target)} today) · {p.where} @ {p.ret}%</span>
                    <Bar pct={p.futureTarget ? ((g.saved * Math.pow(1 + p.ret / 100, p.years)) / p.futureTarget) * 100 : 0} tone={p.onTrack ? 'good' : 'accent'} />
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      {edit && <GoalForm initial={edit} onClose={() => setEdit(null)}
        onSave={g => { update(x => ({ ...x, goals: x.goals.some(y => y.id === g.id) ? x.goals.map(y => (y.id === g.id ? g : y)) : [...x.goals, g] })); setEdit(null) }}
        onDelete={s.goals.some(x => x.id === edit.id) ? () => { update(x => ({ ...x, goals: x.goals.filter(y => y.id !== edit.id) })); setEdit(null) } : undefined} />}
    </div>
  )
}

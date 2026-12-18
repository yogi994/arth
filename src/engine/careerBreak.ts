// Career break planner: if you leave your job in N months and are without one for M months,
// how much you need, how much you'll have, which money to use first, and how long it lasts.
// Pure functions: everything comes from the app state, so it is easy to test.
import type { AppState, Asset } from '../types'
import { average, fromStatements, fullMonths, monthly, profileOf } from './cashflow'
import { fundHistories } from './orders'
import { redeemability } from './redeem'

export interface BreakSettings {
  leaveIn?: number         // months from now until the last salary
  breakMonths?: number     // months without a job
  severance?: number       // notice pay, leave encashment, gratuity: lump sum at leaving
  incomeDuring?: number    // freelance / rent / interest per month during the break
  healthPerYear?: number   // your own health cover once the company's ends
  cutPct?: number          // % you'd cut from non-essential spending during the break
  pauseSips?: boolean      // stop SIPs until you leave, to build the break fund faster
}

export const BREAK_DEFAULTS: Required<BreakSettings> = {
  leaveIn: 6, breakMonths: 6, severance: 0, incomeDuring: 0, healthPerYear: 25000, cutPct: 0, pauseSips: false,
}
export const BUFFER_MONTHS = 3

/** The order money is used in: safest and cheapest to touch first, equity last. */
export const TIERS = ['Savings & liquid funds', 'Fixed deposits', 'Debt funds & RDs', 'Gold', 'Stocks & equity funds'] as const
export type Tier = 0 | 1 | 2 | 3 | 4
const TIER_OF: Partial<Record<Asset['type'], Tier>> = {
  savings: 0, liquid_fund: 0, fd: 1, debt_mf: 2, rd: 2, gold: 3, sgb: 3, stock: 4, equity_mf: 4, crypto: 4,
}
/** Tiers 0–2 are "safe" money: its value doesn't swing, so a break fund should sit there. */
export const SAFE = (t: Tier) => t <= 2

export interface Pot { asset: Asset; tier: Tier; value: number; from: number /* month index it can be used from */; gainShare: number }

export interface BreakMonth {
  index: number; month: string; phase: 'work' | 'break' | 'after'
  start: number; income: number; spend: number; emi: number; end: number
  safeEnd: number; drawn: Partial<Record<Tier, number>>
}

export interface BreakPlan {
  settings: Required<BreakSettings>
  income: number; essential: number; other: number; sip: number; surplus: number
  emiNow: number; burn: number          // monthly spend during the break (after cuts, with health cover)
  needPerMonth: number                  // burn + EMIs − income during the break
  target: number                        // what the break needs + a buffer
  safeNow: number; totalNow: number
  safeAtLeave: number; totalAtLeave: number
  gap: number                           // target − safe money at leaving
  savePerMonth: number                  // to close the gap before leaving
  runway: number | null                 // months from leaving until all usable money is gone (null: lasts past the horizon)
  safeRunway: number | null             // the same, with safe money only
  months: BreakMonth[]
  locked: { asset: Asset; date: string; value: number }[]  // money that frees up only after you leave
  sells: { tier: Tier; amount: number; estTax: number }[]    // what the break draws from each tier
  cuts: { pct: number; runway: number | null }[]
  emiShare: number                      // EMIs as % of the monthly need
  stats: { months: number; from: string; to: string } | null
}

const HORIZON = 60
const addMonths = (ym: string, n: number) => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }
const monthsUntil = (today: string, iso: string) => {
  const [y1, m1, d1] = today.split('-').map(Number), [y2, m2, d2] = iso.split('-').map(Number)
  return Math.max(0, (y2 - y1) * 12 + (m2 - m1) + (d2 > d1 ? 1 : 0))
}

/** Every holding you could live on, with the month it becomes usable. Property is left out. */
export function pots(s: AppState, today: string): Pot[] {
  const hist = fundHistories(s)
  const out: Pot[] = []
  for (const a of s.assets) {
    const tier = TIER_OF[a.type]
    if (tier === undefined || a.value <= 0) continue
    const r = redeemability(a, today, hist.get(a.id))
    const gainShare = a.invested && a.value > a.invested ? (a.value - a.invested) / a.value : 0
    const at = (v: number, from: number) => { if (v > 0) out.push({ asset: a, tier, value: v, from, gainShare }) }
    if (r.status === 'anytime') at(a.value, 0)
    else if (r.status === 'partly') { at(r.nowValue ?? 0, 0); at(a.value - (r.nowValue ?? 0), r.date ? monthsUntil(today, r.date) : HORIZON) }
    else if (r.status === 'locked') at(a.value, r.date ? monthsUntil(today, r.date) : HORIZON)
    // FDs can be broken early (small penalty); RDs and SGBs are used at maturity.
    else if (r.status === 'maturity') at(a.value, a.type === 'fd' ? 0 : r.date ? monthsUntil(today, r.date) : HORIZON)
  }
  return out.sort((a, b) => a.tier - b.tier || a.from - b.from)
}

const emiAt = (s: AppState, m: number) => s.loans.filter(l => l.type !== 'credit_card' && (!l.monthsLeft || l.monthsLeft > m)).reduce((t, l) => t + l.emi, 0)

function simulate(s: AppState, st: Required<BreakSettings>, base: { income: number; essential: number; other: number; sip: number }, today: string, cutPct = st.cutPct) {
  const ps = pots(s, today).map(p => ({ ...p }))
  const extraCash: Pot = { asset: { id: '_saved', type: 'savings', name: 'Saved before leaving', value: 0, updatedAt: today }, tier: 0, value: 0, from: 0, gainShare: 0 }
  ps.unshift(extraCash)
  const leave = st.leaveIn, end = st.leaveIn + st.breakMonths
  const burn = base.essential + base.other * (1 - cutPct / 100) + st.healthPerYear / 12
  const start0 = today.slice(0, 7)
  const months: BreakMonth[] = []
  const drawnTotal: Partial<Record<Tier, { amount: number; gain: number }>> = {}
  let runway: number | null = null, safeRunway: number | null = null
  const usable = (m: number, safeOnly = false) => ps.filter(p => p.from <= m && (!safeOnly || SAFE(p.tier))).reduce((t, p) => t + p.value, 0)
  const total = () => ps.reduce((t, p) => t + p.value, 0)

  for (let m = 0; m < HORIZON; m++) {
    const phase: BreakMonth['phase'] = m < leave ? 'work' : m < end ? 'break' : 'after'
    const start = total()
    const emi = emiAt(s, m)
    const drawn: Partial<Record<Tier, number>> = {}
    let income = 0, spend = 0
    if (phase === 'work') {
      // Working: salary in, usual spending and EMIs out. SIPs keep going unless paused.
      income = base.income
      spend = base.essential + base.other
      const toCash = base.income - spend - emi - (st.pauseSips ? 0 : base.sip)
      extraCash.value += toCash
      if (!st.pauseSips && base.sip > 0) ps.push({ asset: { id: '_sip', type: 'equity_mf', name: 'SIPs', value: 0, updatedAt: today }, tier: 4, value: base.sip, from: m, gainShare: 0 })
      if (m === leave - 1) extraCash.value += st.severance
    } else {
      // No salary: live on income during the break, then on savings, safest first. "After" assumes still no job.
      income = st.incomeDuring
      spend = burn
      let need = spend + emi - income
      if (leave === 0 && m === 0) extraCash.value += st.severance
      for (const p of ps) {
        if (need <= 0) break
        if (p.from > m || p.value <= 0) continue
        const take = Math.min(p.value, need)
        p.value -= take; need -= take
        drawn[p.tier] = (drawn[p.tier] ?? 0) + take
        if (phase === 'break') { const d = drawnTotal[p.tier] ?? { amount: 0, gain: 0 }; d.amount += take; d.gain += take * p.gainShare; drawnTotal[p.tier] = d }
      }
      if (need > 0 && runway === null) runway = m - leave
    }
    // Overspending while working eats savings too (cash can go negative: shown as a shortfall).
    if (extraCash.value < 0) {
      let owe = -extraCash.value; extraCash.value = 0
      for (const p of ps) { if (owe <= 0) break; if (p === extraCash || p.from > m) continue; const t = Math.min(p.value, owe); p.value -= t; owe -= t }
    }
    if (phase !== 'work' && safeRunway === null && usable(m + 1, true) <= 0) safeRunway = m - leave + 1
    months.push({ index: m, month: addMonths(start0, m + 1), phase, start, income, spend, emi, end: total(), safeEnd: usable(m + 1, true), drawn })
    if (runway !== null && m > end + 1) break
  }
  return { months, runway, safeRunway, burn, drawnTotal }
}

export function breakPlan(s: AppState, input: BreakSettings, today: string): BreakPlan {
  const st: Required<BreakSettings> = { ...BREAK_DEFAULTS, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) }
  const p = profileOf(s)
  const stats = fromStatements(s.transactions)
  const sip = stats ? Math.round(averageSip(s)) : 0
  const base = { income: p.monthlyIncome, essential: p.essentialExpenses, other: p.otherExpenses, sip }
  const emiNow = emiAt(s, 0)
  const surplus = base.income - base.essential - base.other - emiNow
  const sim = simulate(s, st, base, today)
  const leaveEmi = emiAt(s, st.leaveIn)
  const needPerMonth = Math.max(0, sim.burn + leaveEmi - st.incomeDuring)
  let breakNeed = 0
  for (let m = st.leaveIn; m < st.leaveIn + st.breakMonths; m++) breakNeed += Math.max(0, sim.burn + emiAt(s, m) - st.incomeDuring)
  const target = Math.round(breakNeed + BUFFER_MONTHS * needPerMonth)

  const all = pots(s, today)
  const safeNow = all.filter(x => SAFE(x.tier) && x.from === 0).reduce((t, x) => t + x.value, 0)
  const totalNow = all.filter(x => x.from === 0).reduce((t, x) => t + x.value, 0)
  const atLeave = st.leaveIn > 0 ? sim.months[st.leaveIn - 1] : null
  const safeAtLeave = atLeave ? atLeave.safeEnd : safeNow + st.severance
  const totalAtLeave = atLeave ? atLeave.end : totalNow + st.severance
  const gap = Math.max(0, target - safeAtLeave)
  // What must go into safe money each month before leaving (on top of what's already planned) to cover the target.
  const savePerMonth = st.leaveIn > 0 ? Math.max(0, Math.round((target - safeNow - st.severance) / st.leaveIn)) : 0

  const locked = all.filter(x => x.from > st.leaveIn).map(x => ({ asset: x.asset, date: addMonths(today.slice(0, 7), x.from), value: x.value }))
  // Rough tax on equity sold during the break: 12.5% LTCG above the ₹1.25 lakh yearly exemption.
  const sells = (Object.entries(sim.drawnTotal) as [string, { amount: number; gain: number }][]).map(([t, d]) => ({
    tier: Number(t) as Tier, amount: Math.round(d.amount),
    estTax: Number(t) === 4 ? Math.round(Math.max(0, d.gain - 125000) * 0.125) : 0,
  }))
  const cuts = [25, 50].filter(c => c > st.cutPct).map(pct => ({ pct, runway: simulate(s, st, base, today, pct).runway }))

  return {
    settings: st, ...base, surplus, emiNow, burn: Math.round(sim.burn), needPerMonth: Math.round(needPerMonth), target,
    safeNow, totalNow, safeAtLeave: Math.round(safeAtLeave), totalAtLeave: Math.round(totalAtLeave), gap: Math.round(gap), savePerMonth,
    runway: sim.runway, safeRunway: sim.safeRunway, months: sim.months, locked, sells, cuts,
    emiShare: needPerMonth ? (leaveEmi / needPerMonth) * 100 : 0,
    stats: stats ? { months: stats.months, from: stats.from, to: stats.to } : null,
  }
}

/** Monthly SIPs / investments from bank statements (last six full months). */
function averageSip(s: AppState): number {
  return average(fullMonths(monthly(s.transactions), s.transactions).slice(-6))?.invested ?? 0
}

/** Where to keep the break fund, by how long until you need it. */
export function parkingAdvice(leaveIn: number): string {
  if (leaveIn <= 3) return 'Keep it in your savings account or an auto-sweep FD. Too little time for anything that can fall in value.'
  if (leaveIn <= 6) return 'Savings account, auto-sweep FD or a liquid fund: you can reach it in a day and it earns a little more.'
  if (leaveIn <= 12) return 'Liquid or arbitrage funds and FDs that mature around your leaving month. Put no new money for the break into equity.'
  return 'Short-term debt funds or FDs laddered to mature from your leaving month. Long-term money can stay in equity.'
}

/** Things to sort out before and after leaving, with the month to do them. */
export function checklist(st: Required<BreakSettings>, today: string, hasLoans: boolean): { month: string; text: string }[] {
  const ym = today.slice(0, 7)
  const items = [
    { at: 0, text: `Buy your own health insurance now (about ₹${Math.round(st.healthPerYear / 1000)}k/yr). Waiting periods start from purchase, and the company cover ends on your last day.` },
    { at: 0, text: 'Check your term life cover: a company group cover ends with the job.' },
    { at: Math.max(0, st.leaveIn - 2), text: 'Find out your notice period, leave encashment and gratuity (due after 5 years of service) for the final settlement.' },
    { at: Math.max(0, st.leaveIn - 1), text: 'Download 6 months of salary slips and bank statements: lenders and landlords ask for them.' },
    { at: st.leaveIn + 1, text: 'EPF: leave it (it keeps earning) or transfer it to the next employer. You may withdraw 75% after 1 month without a job, the rest after 2 months.' },
    { at: st.leaveIn, text: 'Ask the employer for Form 16 for this year. It comes by 15 June; you need it to file your return.' },
  ]
  if (hasLoans) items.push({ at: Math.max(0, st.leaveIn - 1), text: "Don't prepay loans before the break: cash in hand matters more. Make sure EMIs auto-debit from the account you'll keep funded." })
  return items.sort((a, b) => a.at - b.at).map(i => ({ month: i.at === 0 ? 'Now' : addMonths(ym, i.at), text: i.text }))
}

import { ASSET_META, CLASS_LABEL, LOAN_LABEL } from '../types'
import { profileOf } from './cashflow'
import type { AppState, Asset, AssetClass, CashFlow, Goal, Loan, Profile } from '../types'

// ---- Assumptions (shown in the app so the advice is transparent) ----
export const ASSUME = {
  equityReturn: 11,       // long-run nominal % for diversified equity
  debtReturn: 7,          // FD / debt fund %
  hybridReturn: 9,
  inflation: 6,
  ltcgTax: 12.5,          // equity LTCG %
  prepayIfAbove: 10,      // effective loan rate above which prepaying beats investing
  splitIfAbove: 8,        // between splitIfAbove and prepayIfAbove: split
  highInterest: 12,       // always clear first
  homeLoanInterestCap: 200000, // Sec 24(b), old regime, self-occupied
}

const DAY = 86400000
const yearsBetween = (a: Date, b: Date) => (b.getTime() - a.getTime()) / (365.25 * DAY)
export const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0)

// ---------------- Net worth & allocation ----------------
export function totals(s: AppState) {
  const assets = sum(s.assets.map(a => a.value))
  const loans = sum(s.loans.map(l => l.outstanding))
  const byClass = {} as Record<AssetClass, number>
  for (const a of s.assets) {
    const c = ASSET_META[a.type].cls
    byClass[c] = (byClass[c] ?? 0) + a.value
  }
  const allocation = (Object.keys(byClass) as AssetClass[])
    .map(c => ({ cls: c, label: CLASS_LABEL[c], value: byClass[c], pct: assets ? (byClass[c] / assets) * 100 : 0 }))
    .sort((x, y) => y.value - x.value)
  return { assets, loans, netWorth: assets - loans, allocation, byClass }
}

// ---------------- XIRR ----------------
/** flows: negative = invested, positive = received. Returns annual rate as %, or null. */
export function xirr(flows: CashFlow[]): number | null {
  const fs = flows.filter(f => f.amount !== 0).map(f => ({ t: new Date(f.date), a: f.amount }))
  if (fs.length < 2 || !fs.some(f => f.a < 0) || !fs.some(f => f.a > 0)) return null
  const t0 = fs.reduce((m, f) => (f.t < m ? f.t : m), fs[0].t)
  const npv = (r: number) => sum(fs.map(f => f.a / Math.pow(1 + r, yearsBetween(t0, f.t))))
  let lo = -0.9999, hi = 10
  let flo = npv(lo), fhi = npv(hi)
  if (flo * fhi > 0) return null
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2, fm = npv(mid)
    if (Math.abs(fm) < 1e-7) return mid * 100
    if (flo * fm < 0) { hi = mid; fhi = fm } else { lo = mid; flo = fm }
  }
  return ((lo + hi) / 2) * 100
}

export function assetXirr(a: Asset, today = new Date()): number | null {
  if (!a.flows?.length) return null
  return xirr([...a.flows, { date: today.toISOString().slice(0, 10), amount: a.value }])
}

export function portfolioXirr(assets: Asset[], today = new Date()): number | null {
  const withFlows = assets.filter(a => a.flows?.length)
  if (!withFlows.length) return null
  const flows = withFlows.flatMap(a => a.flows!)
  flows.push({ date: today.toISOString().slice(0, 10), amount: sum(withFlows.map(a => a.value)) })
  return xirr(flows)
}

// ---------------- Emergency fund ----------------
export function emergencyFund(s: AppState) {
  const p = profileOf(s)
  const emis = sum(s.loans.filter(l => l.type !== 'credit_card').map(l => l.emi))
  const monthlyNeed = p.essentialExpenses + emis
  const reasons: string[] = ['6 months is the base for a salaried person']
  let months = 6
  if (!p.incomeStable) { months += 3; reasons.push('+3 months: income is variable') }
  const dep = Math.min(p.dependents, 2)
  if (dep) { months += dep; reasons.push(`+${dep} month${dep > 1 ? 's' : ''}: ${p.dependents} dependent${p.dependents > 1 ? 's' : ''}`) }
  if (!p.hasHealthInsurance) { months += 2; reasons.push('+2 months: no health insurance') }
  months = Math.min(months, 12)
  const target = months * monthlyNeed
  const liquidAssets = s.assets.filter(a => ASSET_META[a.type].liquid)
  const available = sum(liquidAssets.map(a => a.value))
  const gap = Math.max(0, target - available)
  return {
    months, monthlyNeed, target, available, gap, reasons,
    coveredMonths: monthlyNeed ? available / monthlyNeed : 0,
    status: gap === 0 ? 'ok' as const : available >= target * 0.5 ? 'partial' as const : 'low' as const,
  }
}

// ---------------- Loans ----------------
/** Rough annual interest in the coming year (on current outstanding). */
const annualInterest = (l: Loan) => l.outstanding * (l.rate / 100)

export function effectiveRate(l: Loan, p: Profile): { rate: number; note?: string } {
  const slab = p.taxSlabPct / 100
  if (p.taxRegime === 'old' && l.type === 'home') {
    const interest = annualInterest(l)
    if (interest <= 0) return { rate: l.rate }
    const deductible = Math.min(interest, ASSUME.homeLoanInterestCap)
    const saved = deductible * slab
    return { rate: ((interest - saved) / l.outstanding) * 100, note: `after Sec 24(b) tax benefit at ${p.taxSlabPct}% slab` }
  }
  if (p.taxRegime === 'old' && l.type === 'education') {
    return { rate: l.rate * (1 - slab), note: `after Sec 80E tax benefit at ${p.taxSlabPct}% slab` }
  }
  return { rate: l.rate }
}

/** Months to close and total interest, paying `emi` monthly. */
export function amortize(principal: number, ratePct: number, emi: number) {
  const r = ratePct / 1200
  let bal = principal, months = 0, interest = 0
  while (bal > 0.5 && months < 1200) {
    const i = bal * r
    if (emi <= i) return { months: Infinity, interest: Infinity }
    interest += i
    bal = bal + i - emi
    months++
  }
  return { months, interest }
}

export function prepaymentImpact(l: Loan, amount: number) {
  const pay = Math.min(amount, l.outstanding)
  const penalty = pay * ((l.prepayPenaltyPct ?? 0) / 100)
  const before = amortize(l.outstanding, l.rate, l.emi)
  const after = amortize(l.outstanding - pay, l.rate, l.emi)
  return {
    prepay: pay,
    interestSaved: Math.max(0, before.interest - after.interest - penalty),
    monthsSaved: Math.max(0, before.months - after.months),
    penalty,
  }
}

export type LoanVerdict = 'close_first' | 'prepay' | 'split' | 'keep'

export function rankLoans(s: AppState) {
  const postTaxEquity = ASSUME.equityReturn * (1 - ASSUME.ltcgTax / 100)
  return s.loans
    .map(l => {
      const eff = effectiveRate(l, s.profile)
      let verdict: LoanVerdict
      let why: string
      if (l.type === 'credit_card' || eff.rate >= ASSUME.highInterest) {
        verdict = 'close_first'
        why = `${eff.rate.toFixed(1)}% is far above what investments reliably earn. Clearing it is a guaranteed ${eff.rate.toFixed(1)}% return.`
      } else if (eff.rate >= ASSUME.prepayIfAbove) {
        verdict = 'prepay'
        why = `${eff.rate.toFixed(1)}% beats equity's expected ~${postTaxEquity.toFixed(1)}% post-tax, without the risk.`
      } else if (eff.rate >= ASSUME.splitIfAbove) {
        verdict = 'split'
        why = `${eff.rate.toFixed(1)}% is close to expected investment returns. Split extra money between prepaying and investing.`
      } else {
        verdict = 'keep'
        why = `${eff.rate.toFixed(1)}% is cheap money. Investing extra cash should earn more over 5+ years.`
      }
      const impact = prepaymentImpact(l, Math.min(l.outstanding, 100000))
      return { loan: l, label: LOAN_LABEL[l.type], effRate: eff.rate, effNote: eff.note, verdict, why, impact100k: impact }
    })
    .sort((a, b) => b.effRate - a.effRate)
}

// ---------------- Goals ----------------
export function goalPlan(g: Goal, today = new Date()) {
  const months = Math.max(0, Math.round(yearsBetween(today, new Date(g.targetDate)) * 12))
  const years = months / 12
  const ret = years < 3 ? ASSUME.debtReturn : years < 5 ? ASSUME.hybridReturn : ASSUME.equityReturn
  const where = years < 3 ? 'FD / debt fund' : years < 5 ? 'hybrid / balanced fund' : 'equity index fund'
  const futureTarget = g.target * Math.pow(1 + ASSUME.inflation / 100, years)
  const savedGrows = g.saved * Math.pow(1 + ret / 100, years)
  const shortfall = Math.max(0, futureTarget - savedGrows)
  const rm = ret / 1200
  const sip = shortfall === 0 ? 0 : months <= 0 ? shortfall : (shortfall * rm) / (Math.pow(1 + rm, months) - 1)
  return { years, ret, where, futureTarget, shortfall, sip, onTrack: shortfall === 0 }
}

// ---------------- Target allocation ----------------
export function targetAllocation(age: number) {
  const equity = Math.max(40, Math.min(75, 100 - age))
  const gold = 10
  const debt = 100 - equity - gold
  return { equity, debt, gold }
}

// ---------------- What to do with extra money ----------------
export interface PlanStep { title: string; amount: number; detail: string; kind: 'emergency' | 'loan' | 'goal' | 'invest' | 'insure' }

export function surplusPlan(s: AppState, extra: number): { steps: PlanStep[]; notes: string[] } {
  const steps: PlanStep[] = []
  const notes: string[] = []
  let left = Math.max(0, extra)
  const take = (amt: number) => { const t = Math.min(left, Math.max(0, amt)); left -= t; return t }

  if (!s.profile.hasHealthInsurance) notes.push('Buy health insurance (at least ₹5–10 lakh family floater) before investing. One hospital stay can wipe out savings.')
  if (!s.profile.hasTermInsurance && (s.profile.dependents > 0 || s.loans.length > 0))
    notes.push('Get a term life cover of about 10–15× your annual income, since others depend on you or you have loans.')

  // 1. Emergency fund
  const ef = emergencyFund(s)
  if (ef.gap > 0 && left > 0) {
    const t = take(ef.gap)
    steps.push({ kind: 'emergency', title: 'Top up emergency fund', amount: t,
      detail: `Keep in a savings account, sweep FD or liquid fund. Target ₹${fmt(ef.target)} (${ef.months} months).` })
  }

  const ranked = rankLoans(s)
  // 2. Expensive debt
  for (const r of ranked.filter(r => r.verdict === 'close_first' || r.verdict === 'prepay')) {
    if (left <= 0) break
    const t = take(r.loan.outstanding)
    const imp = prepaymentImpact(r.loan, t)
    steps.push({ kind: 'loan', title: `Prepay ${r.loan.name}`, amount: t,
      detail: `${r.effRate.toFixed(1)}% effective. Saves about ₹${fmt(imp.interestSaved)} interest${isFinite(imp.monthsSaved) && imp.monthsSaved ? ` and ${imp.monthsSaved} EMIs (${yearsMonths(imp.monthsSaved)} sooner)` : ''}.` })
  }

  // 3. Near-term goals (< 3 yrs)
  const goals = s.goals.map(g => ({ g, p: goalPlan(g) })).sort((a, b) => a.p.years - b.p.years)
  for (const { g, p } of goals.filter(x => x.p.years < 3 && x.p.shortfall > 0)) {
    if (left <= 0) break
    const t = take(p.shortfall / Math.pow(1 + p.ret / 100, p.years))
    steps.push({ kind: 'goal', title: `Fund "${g.name}"`, amount: t, detail: `Due in ${p.years.toFixed(1)} yrs. Keep it safe in an ${p.where}.` })
  }

  // 4. Medium-rate loans: half the remainder
  const mid = ranked.filter(r => r.verdict === 'split')
  if (mid.length && left > 0) {
    let half = left / 2
    for (const r of mid) {
      if (half <= 0) break
      const amt = Math.min(half, r.loan.outstanding)
      half -= amt
      const t = take(amt)
      const imp = prepaymentImpact(r.loan, t)
      steps.push({ kind: 'loan', title: `Part-prepay ${r.loan.name}`, amount: t,
        detail: `${r.effRate.toFixed(1)}% is close to investment returns, so prepay half and invest half. Saves about ₹${fmt(imp.interestSaved)} interest.` })
    }
  }

  // 5. Longer goals, then rebalance into target allocation
  for (const { g, p } of goals.filter(x => x.p.years >= 3 && x.p.shortfall > 0)) {
    if (left <= 0) break
    const t = take(p.shortfall / Math.pow(1 + p.ret / 100, p.years))
    steps.push({ kind: 'goal', title: `Invest for "${g.name}"`, amount: t, detail: `${p.years.toFixed(1)} yrs away. Use an ${p.where}.` })
  }

  if (left > 0) {
    const tgt = targetAllocation(s.profile.age)
    const t = totals(s)
    const invested = (t.byClass.equity ?? 0) + (t.byClass.debt ?? 0) + (t.byClass.gold ?? 0)
    const after = invested + left
    const need = {
      equity: Math.max(0, after * tgt.equity / 100 - (t.byClass.equity ?? 0)),
      debt: Math.max(0, after * tgt.debt / 100 - (t.byClass.debt ?? 0)),
      gold: Math.max(0, after * tgt.gold / 100 - (t.byClass.gold ?? 0)),
    }
    const totalNeed = need.equity + need.debt + need.gold || 1
    const pool = left
    const parts: [keyof typeof need, string, string][] = [
      ['equity', 'Equity', 'Nifty 50 / Nifty Next 50 index fund or flexi-cap fund'],
      ['debt', 'Debt', 'PPF, short-duration debt fund or FD'],
      ['gold', 'Gold', 'Gold ETF / gold fund (SGBs are no longer issued)'],
    ]
    for (const [k, label, where] of parts) {
      const amt = take((pool * need[k]) / totalNeed)
      if (amt >= 1) steps.push({ kind: 'invest', title: `Invest in ${label}`, amount: amt,
        detail: `${where}. Moves you toward ${tgt[k]}% ${label.toLowerCase()} (target for age ${s.profile.age}).` })
    }
    if (left >= 1) steps.push({ kind: 'invest', title: 'Invest in Equity', amount: take(left), detail: 'Index fund.' })
  }

  const kept = ranked.filter(r => r.verdict === 'keep')
  if (kept.length) notes.push(`Don't rush to close: ${kept.map(r => `${r.loan.name} (${r.effRate.toFixed(1)}%)`).join(', ')}. Keep paying the EMI and invest instead.`)
  return { steps, notes }
}

export function monthlySurplus(s: AppState) {
  const p = profileOf(s)
  const emis = sum(s.loans.map(l => l.emi))
  return { emis, surplus: p.monthlyIncome - p.essentialExpenses - p.otherExpenses - emis,
    savingsRate: p.monthlyIncome ? ((p.monthlyIncome - p.essentialExpenses - p.otherExpenses - emis) / p.monthlyIncome) * 100 : 0,
    emiRatio: p.monthlyIncome ? (emis / p.monthlyIncome) * 100 : 0 }
}

// ---------------- formatting ----------------
export function fmt(n: number): string {
  if (!isFinite(n)) return '∞'
  const abs = Math.abs(n)
  if (abs >= 1e7) return `${(n / 1e7).toFixed(2)} Cr`
  if (abs >= 1e5) return `${(n / 1e5).toFixed(2)} L`
  return Math.round(n).toLocaleString('en-IN')
}
export const inr = (n: number) => (n < 0 ? `−₹${fmt(-n)}` : `₹${fmt(n)}`)

/** 234 → "19 yr 6 mo", 24 → "2 yr", 8 → "8 mo". */
export function yearsMonths(months: number): string {
  const m = Math.max(0, Math.round(months)), y = Math.floor(m / 12), r = m % 12
  return [y ? `${y} yr` : '', r || !y ? `${r} mo` : ''].filter(Boolean).join(' ')
}

/** The month the last EMI falls in, counting from `from` (default today): "Jun 2046". */
export function endMonth(months: number, from = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth() + Math.max(0, Math.round(months)), 1)
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })
}

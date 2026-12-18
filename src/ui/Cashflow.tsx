import { useMemo, useState } from 'react'
import { SPENDING, accountsOf, average, byPayee, categoryOrder, fullMonths, monthly, monthsFor, notes, payee, topPayees, topUps } from '../engine/cashflow'
import type { Filter, Month } from '../engine/cashflow'
import { inr } from '../engine/finance'
import { CATEGORY_META } from '../engine/statement'
import type { Txn, TxnCategory } from '../engine/statement'
import { applyCategories, ruleFits } from '../engine/transfers'
import type { AppState } from '../types'
import { Bar, Sheet } from './common'

type Update = (fn: (s: AppState) => AppState) => void

const mon = (ym: string) => new Date(ym + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short', year: '2-digit' })
const day = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' })
/** ₹1.2L, ₹45k, ₹800: for axis ticks. */
const short = (n: number) => n >= 1e7 ? `₹${+(n / 1e7).toFixed(1)}Cr` : n >= 1e5 ? `₹${+(n / 1e5).toFixed(1)}L` : n >= 1e3 ? `₹${Math.round(n / 1e3)}k` : `₹${Math.round(n)}`

/** Categorical slots, fixed order; validated for colour-blind separation in light and dark. */
const SLOTS = 5
const slot = (i: number) => `var(--s${i + 1})`
const OTHER = 'var(--s-other)'

/** Home card: this period's net earning, spending and saving, opening the full analysis. */
export function CashflowCard({ s, update }: { s: AppState; update: Update }) {
  const [open, setOpen] = useState(false)
  const all = monthly(s.transactions)
  const ms = fullMonths(all, s.transactions).slice(-3)
  const avg = average(ms.length ? ms : all.slice(-3))
  if (!avg) return null
  return (
    <>
      <section className="card tap" onClick={() => setOpen(true)}>
        <div className="row split"><h3>Money in & out</h3><span className="small muted">avg / month · {ms.length || all.slice(-3).length} mo</span></div>
        <ul className="kv">
          <li><span>Net earning</span><b className="good">{inr(avg.earned)}</b></li>
          <li><span>Net spending</span><b className="bad">{inr(avg.spent)}</b></li>
          {avg.emi > 0 && <li><span>EMIs</span><b>{inr(avg.emi)}</b></li>}
          <li><span>Left to save</span><b className={avg.net >= 0 ? 'good' : 'bad'}>{inr(avg.net)}{avg.rate !== null ? ` · ${avg.rate.toFixed(0)}%` : ''}</b></li>
        </ul>
        {avg.salary === 0 && avg.earned > 0 && <p className="notice small">No salary found in these months. Add the companies you've worked for under Settings → Salary comes from.</p>}
        <p className="small muted">Tap for charts, month by month, categories and where it goes →</p>
      </section>
      {open && <CashflowSheet s={s} update={update} onClose={() => setOpen(false)} />}
    </>
  )
}

const PRESETS = [{ id: '3', label: '3M', n: 3 }, { id: '6', label: '6M', n: 6 }, { id: '12', label: '1Y', n: 12 }, { id: 'all', label: 'All', n: 0 }] as const
type View = 'category' | 'total' | 'inout'

function CashflowSheet({ s, update, onClose }: { s: AppState; update: Update; onClose: () => void }) {
  const everyMonth = useMemo(() => fullMonths(monthly(s.transactions), s.transactions).map(m => m.month), [s.transactions])
  const [preset, setPreset] = useState<string>('6')
  const [from, setFrom] = useState<string>('')
  const [to, setTo] = useState<string>('')
  const [account, setAccount] = useState('')
  const [category, setCategory] = useState<TxnCategory | ''>('')
  const [view, setView] = useState<View>('category')
  const [detail, setDetail] = useState<{ title: string; pick: (t: Txn) => boolean } | null>(null)

  const choosePreset = (id: string) => { setPreset(id); setFrom(''); setTo('') }
  const presetN = PRESETS.find(p => p.id === preset)?.n
  const f: Filter = {
    account: account || undefined,
    from: from || (presetN ? everyMonth.at(-presetN) ?? everyMonth[0] : undefined),
    to: to || undefined,
  }
  const { months: ms, txns } = monthsFor(s.transactions, f)
  const avg = average(ms)
  const order = categoryOrder(s.transactions)          // over everything: colours don't move with filters
  const colorOf = (c: TxnCategory) => { const i = order.indexOf(c); return i >= 0 && i < SLOTS ? slot(i) : OTHER }
  const cats = avg ? (Object.entries(avg.byCategory) as [TxnCategory, number][]).filter(([c]) => SPENDING(c)).sort((a, b) => b[1] - a[1]) : []
  const payees = topPayees(txns.filter(t => !category || t.category === category))
  const spendCats = order.filter(c => txns.some(t => t.category === c))

  return (
    <Sheet title="Money in & out" onClose={onClose}>
      <div className="form">
        <div className="filters">
          <div className="seg" role="group" aria-label="Period">
            {PRESETS.map(p => <button key={p.id} className={preset === p.id ? 'on' : ''} onClick={() => choosePreset(p.id)}>{p.label}</button>)}
          </div>
          <label className="small">From <input type="month" value={f.from ?? ''} min={everyMonth[0]} max={everyMonth.at(-1)} onChange={e => { setFrom(e.target.value); setPreset('custom') }} /></label>
          <label className="small">To <input type="month" value={to} min={everyMonth[0]} max={everyMonth.at(-1)} onChange={e => { setTo(e.target.value); setPreset('custom') }} /></label>
          <select aria-label="Account" value={account} onChange={e => setAccount(e.target.value)}>
            <option value="">All accounts</option>
            {accountsOf(s.transactions).map(a => <option key={a} value={a}>{a}</option>)}
          </select>
          <select aria-label="Category" value={category} onChange={e => setCategory(e.target.value as TxnCategory | '')}>
            <option value="">All spending</option>
            {spendCats.map(c => <option key={c} value={c}>{CATEGORY_META[c].label}</option>)}
          </select>
        </div>

        {!avg ? <p className="muted">No full months of bank statements in this period. Widen the dates or sync statements covering whole months.</p> : (
          <>
            <p className="small muted">{ms.length} full month{ms.length === 1 ? '' : 's'}, {mon(ms[0].month)} – {mon(ms.at(-1)!.month)}{account ? ` · ${account}` : ''}. Averages per month; transfers between your own accounts and refunds left out.</p>

            {category ? (
              <ul className="kv">
                <li><span>{CATEGORY_META[category].label}</span><b>{inr(avg.byCategory[category] ?? 0)}/mo</b></li>
                <li className="small muted"><span>Share of all spending</span><span>{avg.spent ? (((avg.byCategory[category] ?? 0) / avg.spent) * 100).toFixed(0) : 0}%</span></li>
              </ul>
            ) : (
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
                {avg.oneoff > 0 && <li className="tap" onClick={() => setDetail({ title: 'One-off / home purchase', pick: t => t.category === 'oneoff' && t.amount < 0 })}><span>One-off / home purchase (not in spending)</span><b>{inr(avg.oneoff * ms.length)} in all ›</b></li>}
                {avg.moved > 0 && <li className="small muted"><span>Moved between your own accounts (not counted)</span><span>{inr(avg.moved)}</span></li>}
              </ul>
            )}

            <div className="row split wrap">
              <h3>{category ? `${CATEGORY_META[category].label} over time` : 'Over time'}</h3>
              {!category && (
                <div className="seg" role="group" aria-label="Chart">
                  <button className={view === 'category' ? 'on' : ''} onClick={() => setView('category')}>By category</button>
                  <button className={view === 'total' ? 'on' : ''} onClick={() => setView('total')}>Total</button>
                  <button className={view === 'inout' ? 'on' : ''} onClick={() => setView('inout')}>In vs out</button>
                </div>
              )}
            </div>
            <SpendChart months={ms} view={category ? 'single' : view} category={category || undefined} order={order} colorOf={colorOf}
              onPick={c => setDetail({ title: CATEGORY_META[c].label, pick: t => t.category === c })} />

            {!category && notes(ms).map(n => <p key={n} className="notice small">{n}</p>)}

            {!category && (
              <>
                <h3>Where it goes <span className="small muted">· tap to see and fix</span></h3>
                <ul className="spend">
                  {cats.map(([c, v]) => (
                    <li key={c} className="tap" onClick={() => setDetail({ title: CATEGORY_META[c].label, pick: t => t.category === c })}>
                      <span><i className="swatch" style={{ background: colorOf(c) }} />{CATEGORY_META[c].label}</span><b>{inr(v)}/mo ›</b>
                      <Bar pct={(v / cats[0][1]) * 100} tone={CATEGORY_META[c].kind === 'essential' ? 'accent' : 'warn'} />
                    </li>
                  ))}
                </ul>
              </>
            )}

            {(!category || category === 'daily') && <TopUps txns={txns} months={ms.length} />}

            {payees.length > 0 && (
              <>
                <h3>Top payees</h3>
                <ul className="list">
                  {payees.map(p => (
                    <li key={p.name} className="tap" onClick={() => setDetail({ title: p.name, pick: t => payee(t.desc) === p.name && t.amount < 0 })}>
                      <div><b>{p.name}</b><span className="muted small">{CATEGORY_META[p.category].label} · {p.count} payment{p.count === 1 ? '' : 's'}</span></div>
                      <div className="right"><b>{inr(p.total)}</b><span className="muted small">{inr(p.total / ms.length)}/mo</span></div>
                    </li>
                  ))}
                </ul>
              </>
            )}

            <h3>Month by month</h3>
            <table className="tbl">
              <thead><tr><th>Month</th><th>In</th><th>{category ? CATEGORY_META[category].label : 'Spent'}</th>{!category && <th>EMIs</th>}{!category && <th>Left</th>}</tr></thead>
              <tbody>
                {[...ms].reverse().map(m => (
                  <tr key={m.month}>
                    <td>{mon(m.month)}</td><td>{inr(m.earned)}</td>
                    <td>{inr(category ? m.byCategory[category] ?? 0 : m.spent)}</td>
                    {!category && <td>{inr(m.emi)}</td>}
                    {!category && <td className={m.net >= 0 ? 'good' : 'bad'}>{inr(m.net)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="fine">Based only on bank accounts you've synced. A transfer between two of your accounts (e.g. salary account → spending account) is matched by amount and date and left out, so sync both accounts for the same months. Card spending shows as one "Credit card bill" payment.</p>
          </>
        )}
      </div>
      {detail && <TxnSheet s={s} txns={txns} title={detail.title} pick={detail.pick} update={update} onClose={() => setDetail(null)} />}
    </Sheet>
  )
}

/** Stacked / single / paired monthly bars with a hover (or tap) tooltip. */
function SpendChart({ months, view, category, order, colorOf, onPick }: {
  months: Month[]; view: View | 'single'; category?: TxnCategory; order: TxnCategory[]
  colorOf: (c: TxnCategory) => string; onPick: (c: TxnCategory) => void
}) {
  const [hover, setHover] = useState<number | null>(null)
  const W = 340, H = 190, L = 44, R = 6, T = 10, B = 24
  const pw = W - L - R, ph = H - T - B
  const top = order.slice(0, SLOTS)
  type Seg = { key: string; label: string; value: number; color: string; cat?: TxnCategory }
  const stacks: Seg[][] = months.map(m => {
    if (view === 'single') return [{ key: category!, label: CATEGORY_META[category!].label, value: m.byCategory[category!] ?? 0, color: colorOf(category!), cat: category }]
    if (view === 'total') return [{ key: 'spent', label: 'Spending', value: m.spent, color: slot(0) }]
    if (view === 'inout') return [{ key: 'in', label: 'Earning', value: m.earned, color: slot(0) }, { key: 'out', label: 'Spending + EMIs', value: m.spent + m.emi, color: slot(1) }]
    const segs: Seg[] = top.map(c => ({ key: c, label: CATEGORY_META[c].label, value: m.byCategory[c] ?? 0, color: colorOf(c), cat: c }))
    const rest = m.spent - segs.reduce((x, g) => x + g.value, 0)
    if (rest > 0.5) segs.push({ key: 'other', label: 'Everything else', value: rest, color: OTHER })
    return segs
  })
  const paired = view === 'inout'
  const max = Math.max(1, ...stacks.map(st => paired ? Math.max(...st.map(g => g.value)) : st.reduce((x, g) => x + g.value, 0)))
  const step = niceStep(max / 4)
  const yMax = Math.ceil(max / step) * step
  const y = (v: number) => T + ph - (v / yMax) * ph
  const col = pw / Math.max(1, months.length)
  const bw = Math.max(4, Math.min(paired ? 12 : 22, col * (paired ? 0.32 : 0.6)))
  const labelEvery = Math.ceil(months.length / 7)
  const legend: { label: string; color: string }[] = view === 'category'
    ? [...top.filter(c => stacks.some(st => st.some(g => g.key === c && g.value > 0))).map(c => ({ label: CATEGORY_META[c].label, color: colorOf(c) })), ...(stacks.some(st => st.some(g => g.key === 'other')) ? [{ label: 'Everything else', color: OTHER }] : [])]
    : view === 'inout' ? [{ label: 'Earning', color: slot(0) }, { label: 'Spending + EMIs', color: slot(1) }] : []

  return (
    <div className="chart" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Monthly chart">
        {Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => i * step).map(v => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="grid" />
            <text x={L - 6} y={y(v) + 3} className="tick" textAnchor="end">{short(v)}</text>
          </g>
        ))}
        {stacks.map((st, i) => {
          const cx = L + col * i + col / 2
          let base = 0
          return (
            <g key={months[i].month} opacity={hover === null || hover === i ? 1 : 0.45}>
              {paired ? st.map((g, j) => g.value > 0 && (
                <path key={g.key} d={barPath(cx + (j === 0 ? -bw - 1 : 1), y(g.value), bw, y(0) - y(g.value), true)} fill={g.color} />
              )) : st.map((g, j) => {
                if (g.value <= 0) return null
                const y0 = y(base), y1 = y(base + g.value)
                base += g.value
                const last = st.slice(j + 1).every(x => x.value <= 0)
                const h = Math.max(0, y0 - y1 - (last ? 0 : 2))   // 2px surface gap between segments
                return <path key={g.key} d={barPath(cx - bw / 2, last ? y1 : y1 + 2, bw, h, last)} fill={g.color} />
              })}
              {(i % labelEvery === 0 || i === months.length - 1) && <text x={cx} y={H - 8} className="tick" textAnchor="middle">{mon(months[i].month)}</text>}
              {/* hit area bigger than the bars: hover (or tap) for the month's breakdown */}
              <rect x={L + col * i} y={T} width={col} height={ph} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(h => h === i ? null : i)} />
            </g>
          )
        })}
        <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} className="axis" />
      </svg>
      {hover !== null && (
        <div className="tip" style={{ left: `${Math.min(70, Math.max(30, ((L + col * hover + col / 2) / W) * 100))}%` }}>
          <b>{mon(months[hover].month)}</b>
          {!paired && view !== 'single' && <div className="row split"><span>Total</span><b>{inr(stacks[hover].reduce((x, g) => x + g.value, 0))}</b></div>}
          {stacks[hover].filter(g => g.value > 0).map(g => (
            <div key={g.key} className={`row split${g.cat ? ' tap' : ''}`} onClick={g.cat ? () => onPick(g.cat!) : undefined}>
              <span><i className="swatch" style={{ background: g.color }} />{g.label}</span><span>{inr(g.value)}</span>
            </div>
          ))}
        </div>
      )}
      {legend.length > 1 && <div className="legend-row">{legend.map(l => <span key={l.label}><i className="swatch" style={{ background: l.color }} />{l.label}</span>)}</div>}
    </div>
  )
}

function niceStep(raw: number) {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1))))
  const n = raw / p
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p
}

/** A bar with a 4px rounded data-end (top), square at the baseline. */
function barPath(x: number, y: number, w: number, h: number, round: boolean) {
  if (h <= 0) return ''
  const r = round ? Math.min(4, w / 2, h) : 0
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`
}

const FILE_AS: TxnCategory[] = ['groceries', 'food', 'shopping', 'rent', 'utilities', 'fuel', 'transport', 'medical', 'insurance', 'education', 'fees',
  'entertainment', 'travel', 'cash', 'credit_card', 'daily', 'transfer_out', 'other', 'emi', 'investment', 'oneoff', 'salary', 'other_income', 'transfer_in', 'refund', 'self']

/** The transactions behind a category or payee, by payee, with "File as" to correct a payee once for good. */
function TxnSheet({ s, txns, title, pick, update, onClose }: { s: AppState; txns: Txn[]; title: string; pick: (t: Txn) => boolean; update: Update; onClose: () => void }) {
  const groups = byPayee(txns, pick)
  const rules = s.prefs.payeeRules ?? {}
  const fileAs = (name: string, c: TxnCategory | '') => update(st => {
    const next = { ...(st.prefs.payeeRules ?? {}) }
    if (c) next[name] = c; else delete next[name]
    return applyCategories({ ...st, prefs: { ...st.prefs, payeeRules: next } })
  })
  return (
    <Sheet title={title} onClose={onClose}>
      {!groups.length && <p className="muted">Nothing here in this period.</p>}
      <p className="fine">Filed wrongly? Choose what a payee really is. Arth remembers it for every past and future payment to them. "Not spending: my own account" leaves it out of all totals.</p>
      {groups.map(g => {
        const sign = g.txns[0].amount
        return (
          <section key={g.name} className="payee">
            <div className="row split"><b>{g.name}</b><b>{inr(g.total)}</b></div>
            <label className="small row gap">File as
              <select value={rules[g.name] ?? ''} onChange={e => fileAs(g.name, e.target.value as TxnCategory | '')}>
                <option value="">{`Automatic (${CATEGORY_META[g.txns[0].category].label})`}</option>
                {FILE_AS.filter(c => ruleFits(c, sign)).map(c => <option key={c} value={c}>{c === 'self' ? 'Not spending: my own account' : CATEGORY_META[c].label}</option>)}
              </select>
            </label>
            <ul className="txns">
              {g.txns.slice(0, 12).map(t => (
                <li key={t.id}><span className="muted">{day(t.date)}</span><span className="desc">{t.desc}</span><b className={t.amount > 0 ? 'good' : ''}>{inr(Math.abs(t.amount))}</b></li>
              ))}
              {g.txns.length > 12 && <li className="muted small">…and {g.txns.length - 12} more</li>}
            </ul>
          </section>
        )
      })}
    </Sheet>
  )
}

/** How often money went to your day-to-day account, and how long each top-up lasted. */
function TopUps({ txns, months }: { txns: Txn[]; months: number }) {
  const t = topUps(txns)
  if (!t.count) return null
  return (
    <section className="topups">
      <h3>Day-to-day top-ups</h3>
      <p className="small">
        {t.count} top-up{t.count === 1 ? '' : 's'} to <b>{[...new Set(t.list.map(x => x.to))].join(', ')}</b>
        {t.avgDays !== null && <>, about <b>every {Math.round(t.avgDays)} days</b></>}, {inr(t.avgAmount)} on average.
        {t.perDay !== null && <> That's about <b>{inr(t.perDay)}/day</b>, or {inr(t.perDay * 30.44)}/month of day-to-day spending.</>}
        {months > 0 && <span className="muted"> Sent in this period: {inr(t.list.reduce((s, x) => s + x.amount, 0) / months)}/month on average.</span>}
      </p>
      <table className="tbl">
        <thead><tr><th>Sent on</th><th>Amount</th><th>Lasted</th><th>Per day</th></tr></thead>
        <tbody>
          {[...t.list].reverse().map(x => (
            <tr key={x.date}>
              <td>{day(x.date)}</td><td>{inr(x.amount)}</td>
              <td>{x.days === null ? <span className="muted">still going</span> : `${x.days} day${x.days === 1 ? '' : 's'}`}</td>
              <td>{x.perDay === null ? '–' : inr(x.perDay)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="fine">"Lasted" is the days until the next top-up. Several top-ups on one day count as one.</p>
    </section>
  )
}

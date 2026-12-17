import { useState } from 'react'
import { assetXirr, endMonth, inr, totals, yearsMonths } from '../engine/finance'
import { fundHistories, withOrderFlows } from '../engine/orders'
import type { FundHistory } from '../engine/orders'
import { COST_LABEL, equity, improvementsTotal, linkLoan, linkedLoanIds, propertyCost, propertyOfLoan, propertyValue, valueAgeMonths } from '../engine/property'
import type { Improvement, Property, PropertyCosts } from '../engine/property'
import { isElss, longDate, redeemability, redeemSummary } from '../engine/redeem'
import type { RedeemStatus } from '../engine/redeem'
import { ASSET_META, LOAN_LABEL } from '../types'
import type { AppState, Asset, AssetType, CashFlow, Loan, LoanType } from '../types'
import { Empty, Field, Num, Sheet, Toggle, today, uid } from './common'
import type { Layout } from '../store/drive'
import { STATEMENT_FOLDER, SyncSheet } from './Sync'

type Update = (fn: (s: AppState) => AppState) => void

const ASSET_TYPES = Object.keys(ASSET_META) as AssetType[]
const LOAN_TYPES = Object.keys(LOAN_LABEL) as LoanType[]
const MARKET = new Set<AssetType>(['stock', 'equity_mf', 'debt_mf', 'liquid_fund', 'gold', 'sgb'])
const TONE: Record<RedeemStatus, string> = { anytime: 'good', partly: 'warn', locked: 'bad', maturity: 'warn', sell: 'muted' }
const shortDate = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })

function AssetForm({ initial, hist, loans, onSave, onDelete, onClose, onAddLoan }: { initial: Asset; hist?: FundHistory; loans: Loan[]; onSave: (a: Asset) => void; onDelete?: () => void; onClose: () => void; onAddLoan: (a: Asset) => void }) {
  const [a, setA] = useState<Asset>(initial)
  const set = (p: Partial<Asset>) => setA(x => ({ ...x, ...p }))
  // Property: area × rate sets the value, the cost breakdown sets "invested".
  const setProp = (p: Partial<Property>) => setA(x => {
    const property: Property = { ...x.property, ...p }
    if ('ratePerSqft' in p || 'areaSqft' in p) property.rateDate = today()
    const v = propertyValue(property), c = propertyCost(property)
    return { ...x, property, value: v ?? x.value, invested: c ?? x.invested }
  })
  const setCost = (k: keyof PropertyCosts, n: number) => setProp({ costs: { ...a.property?.costs, [k]: n || undefined } })
  const autoValue = propertyValue(a.property) !== null, autoCost = propertyCost(a.property) !== null
  const linked = linkedLoanIds(a.property)
  const toggleLoan = (id: string, on: boolean) => setProp({ loanId: undefined, loanIds: on ? [...linked.filter(x => x !== id), id] : linked.filter(x => x !== id) })
  const works = a.property?.improvements ?? []
  const setWorks = (w: Improvement[]) => setProp({ improvements: w.length ? w : undefined })
  const setWork = (i: number, p: Partial<Improvement>) => setWorks(works.map((x, j) => (j === i ? { ...x, ...p } : x)))
  const isDeposit = a.type === 'fd' || a.type === 'rd' || a.type === 'savings'
  const flows = a.flows ?? []
  const setFlow = (i: number, f: Partial<CashFlow>) => set({ flows: flows.map((x, j) => (j === i ? { ...x, ...f } : x)) })
  return (
    <Sheet title={initial.name ? 'Edit asset' : 'Add asset'} onClose={onClose}>
      <form className="form" onSubmit={e => { e.preventDefault(); if (a.name.trim()) onSave(a.holdingsGroup ? a : { ...a, updatedAt: today() }) }}>
        {a.holdingsGroup && <p className="notice small">From your {a.holdingsGroup.split('|')[0]} holdings report of {a.updatedAt}. The next newer report replaces its value; a type you choose here is kept.</p>}
        <Field label="Type">
          <select value={a.type} onChange={e => set({ type: e.target.value as AssetType })}>
            {ASSET_TYPES.map(t => <option key={t} value={t}>{ASSET_META[t].label}</option>)}
          </select>
        </Field>
        <Field label="Name" hint="e.g. HDFC Savings, Parag Parikh Flexi Cap, Zerodha stocks, Flat in Pune">
          <input value={a.name} onChange={e => set({ name: e.target.value })} required />
        </Field>
        {a.type === 'real_estate' && (
          <>
            <div className="row gap">
              <Field label="Area (sq ft)" hint="Carpet or super area: use the same one the rate is quoted on."><Num value={a.property?.areaSqft} onChange={v => setProp({ areaSqft: v || undefined })} /></Field>
              <Field label="Today's rate (₹/sq ft)" hint={a.property?.rateDate ? `Updated ${longDate(a.property.rateDate)}` : 'From recent sales or listings in your society.'}><Num value={a.property?.ratePerSqft} onChange={v => setProp({ ratePerSqft: v || undefined })} /></Field>
            </div>
          </>
        )}
        <Field label="Current value (₹)" hint={autoValue ? `Area × rate = ${inr(propertyValue(a.property)!)}` : undefined}>
          {autoValue ? <b>{inr(a.value)}</b> : <Num value={a.value} onChange={v => set({ value: v })} />}
        </Field>
        {a.type === 'real_estate' && (
          <details className="flows" open={autoCost}>
            <summary>What it cost you</summary>
            {(Object.keys(COST_LABEL) as (keyof PropertyCosts)[]).map(k => (
              <Field key={k} label={`${COST_LABEL[k]} (₹)`}><Num value={a.property?.costs?.[k]} onChange={v => setCost(k, v)} /></Field>
            ))}
            <Field label="Purchase / registry date" hint="Sold after 2 years, the gain is long-term (12.5%, or 20% with indexation if bought before 23 Jul 2024).">
              <input type="date" value={a.property?.purchaseDate ?? ''} onChange={e => setProp({ purchaseDate: e.target.value || undefined })} />
            </Field>
          </details>
        )}
        {a.type === 'real_estate' && (
          <details className="flows" open={works.length > 0}>
            <summary>Renovation & improvements{works.length ? ` · ${inr(improvementsTotal(a.property))}` : ''}</summary>
            <p className="fine">Work done after you bought it: renovation, modular kitchen, extra room, flooring. It adds to what the home cost you, and to the cost used for tax when you sell. Keep the bills.</p>
            {works.map((w, i) => (
              <div key={w.id} className="flow-row">
                <input type="date" aria-label="Date" value={w.date} onChange={e => setWork(i, { date: e.target.value })} />
                <input aria-label="What" placeholder="e.g. Kitchen" value={w.desc} onChange={e => setWork(i, { desc: e.target.value })} />
                <Num label="Amount" value={w.amount} onChange={v => setWork(i, { amount: v })} />
                <button type="button" className="link" aria-label="Remove" onClick={() => setWorks(works.filter((_, j) => j !== i))}>✕</button>
              </div>
            ))}
            <button type="button" className="link" onClick={() => setWorks([...works, { id: uid(), date: today(), desc: '', amount: 0 }])}>+ Add renovation / work</button>
          </details>
        )}
        <Field label="Total invested (₹)" hint={autoCost ? 'Sum of the costs above.' : 'Optional. Shows simple gain.'}>
          {autoCost ? <b>{inr(a.invested ?? 0)}</b> : <Num value={a.invested} onChange={v => set({ invested: v })} />}
        </Field>
        {a.type === 'real_estate' && (
          <>
            <Toggle label="I live in it (my home)" checked={a.property?.selfOccupied ?? true} onChange={b => setProp({ selfOccupied: b })} />
            <Field label="Loans for this home" hint="Home loan, top-up or renovation loan. Shows your equity: value minus what you still owe.">
              <div className="checks">
                {loans.filter(l => l.type !== 'credit_card').map(l => (
                  <label key={l.id} className="check"><input type="checkbox" checked={linked.includes(l.id)} onChange={e => toggleLoan(l.id, e.target.checked)} /> {l.name} <span className="muted small">{inr(l.outstanding)}</span></label>
                ))}
                <button type="button" className="link" onClick={() => { if (a.name.trim()) onAddLoan(a) }} disabled={!a.name.trim()}>+ Add a new loan for this home{a.name.trim() ? '' : ' (name the home first)'}</button>
              </div>
            </Field>
            {linked.length > 0 && (() => { const e = equity(a, loans); return <p className="small">Owed <b>{inr(e.owed)}</b> · your equity <b className="good">{inr(e.equity)}</b></p> })()}
          </>
        )}
        {isDeposit && <Field label="Interest rate"><Num value={a.rate} onChange={v => set({ rate: v })} suffix="%" /></Field>}
        {(a.type === 'fd' || a.type === 'rd' || a.type === 'sgb') && (
          <Field label="Maturity date" hint={a.type === 'sgb' ? 'On the bond certificate or RBI holding statement (8 years from issue). Early redemption opens 3 years before it.' : undefined}>
            <input type="date" value={a.maturityDate ?? ''} onChange={e => set({ maturityDate: e.target.value || undefined })} />
          </Field>
        )}
        {isElss(a) && hist ? (
          <p className="small muted">Lock-in dates come from your Groww order history ({hist.lots.length} purchase{hist.lots.length === 1 ? '' : 's'} still held, oldest {longDate(hist.lots[0].date)}, newest {longDate(hist.lots[hist.lots.length - 1].date)}).</p>
        ) : isElss(a) ? (
          <>
            <Field label="First ELSS purchase" hint="Each purchase is locked for 3 years. Find dates in the fund's statement or Groww → the fund → Transactions.">
              <input type="date" value={a.firstBuy ?? ''} onChange={e => set({ firstBuy: e.target.value || undefined })} />
            </Field>
            <Field label="Last ELSS purchase" hint={a.lastBuy ? `Fully unlocked from ${longDate(`${Number(a.lastBuy.slice(0, 4)) + 3}${a.lastBuy.slice(4)}`)}` : 'Your most recent SIP instalment or lump sum.'}>
              <input type="date" value={a.lastBuy ?? ''} onChange={e => set({ lastBuy: e.target.value || undefined })} />
            </Field>
          </>
        ) : !isDeposit && a.type !== 'sgb' && a.type !== 'real_estate' && (
          <Field label="Locked until (optional)" hint="If this can't be withdrawn before a date (e.g. employer lock-in, PPF partial withdrawal).">
            <input type="date" value={a.lockedUntil ?? ''} onChange={e => set({ lockedUntil: e.target.value || undefined })} />
          </Field>
        )}
        {(() => { const r = redeemability(a, today(), hist); return <p className={`small ${TONE[r.status]}`}><b>{r.label}</b>{r.note ? <span className="muted"> · {r.note}</span> : null}</p> })()}
        {!isDeposit && (
          <details className="flows" open={flows.length > 0}>
            <summary>Investments by date (for XIRR)</summary>
            <p className="field-hint">Add each purchase or SIP as a negative amount and each withdrawal as positive. Imports will fill this automatically later.</p>
            {flows.map((f, i) => (
              <div key={i} className="row gap">
                <input type="date" value={f.date} onChange={e => setFlow(i, { date: e.target.value })} />
                <Num value={f.amount} onChange={v => setFlow(i, { amount: v })} placeholder="-10000" />
                <button type="button" className="link bad" onClick={() => set({ flows: flows.filter((_, j) => j !== i) })} aria-label="Remove">✕</button>
              </div>
            ))}
            <button type="button" className="link" onClick={() => set({ flows: [...flows, { date: today(), amount: 0 }] })}>+ Add entry</button>
          </details>
        )}
        <div className="row gap end">
          {onDelete && <button type="button" className="danger" onClick={onDelete}>Delete</button>}
          <button className="primary">Save</button>
        </div>
      </form>
    </Sheet>
  )
}

function LoanForm({ initial, properties, propertyId, onSave, onDelete, onClose }: { initial: Loan; properties: Asset[]; propertyId?: string; onSave: (l: Loan, propertyId?: string) => void; onDelete?: () => void; onClose: () => void }) {
  const [l, setL] = useState<Loan>(initial)
  const [prop, setProp] = useState(propertyId ?? '')
  const set = (p: Partial<Loan>) => setL(x => ({ ...x, ...p }))
  return (
    <Sheet title={initial.name ? 'Edit loan' : 'Add loan'} onClose={onClose}>
      <form className="form" onSubmit={e => { e.preventDefault(); if (l.name.trim()) onSave({ ...l, updatedAt: today() }, prop || undefined) }}>
        <Field label="Type">
          <select value={l.type} onChange={e => set({ type: e.target.value as LoanType })}>
            {LOAN_TYPES.map(t => <option key={t} value={t}>{LOAN_LABEL[t]}</option>)}
          </select>
        </Field>
        <Field label="Name" hint="e.g. SBI Home Loan, HDFC Credit Card"><input value={l.name} onChange={e => set({ name: e.target.value })} required /></Field>
        <Field label="Outstanding (₹)"><Num value={l.outstanding} onChange={v => set({ outstanding: v })} /></Field>
        <Field label="Interest rate (yearly)"><Num value={l.rate} onChange={v => set({ rate: v })} suffix="%" /></Field>
        <Field label="EMI (₹ per month)" hint={l.type === 'credit_card' ? 'Amount you pay each month' : undefined}><Num value={l.emi} onChange={v => set({ emi: v })} /></Field>
        <Field label="Months left" hint={l.monthsLeft > 0 ? `${yearsMonths(l.monthsLeft)} · last EMI around ${endMonth(l.monthsLeft)}` : 'Remaining EMIs, from the repayment schedule.'}>
          <Num value={l.monthsLeft} onChange={v => set({ monthsLeft: v })} />
        </Field>
        <Field label="Prepayment penalty" hint="Floating-rate home loans usually have none."><Num value={l.prepayPenaltyPct} onChange={v => set({ prepayPenaltyPct: v })} suffix="%" /></Field>
        {l.type !== 'credit_card' && (properties.length > 0 ? (
          <Field label="Taken for which property?" hint="Links the loan to the home, so Arth shows your equity in it.">
            <select value={prop} onChange={e => setProp(e.target.value)}>
              <option value="">Not for a property</option>
              {properties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        ) : l.type === 'home' ? <p className="fine">Add your home under Assets (+ Add home) and pick this loan there to see your equity.</p> : null)}
        <div className="row gap end">
          {onDelete && <button type="button" className="danger" onClick={onDelete}>Delete</button>}
          <button className="primary">Save</button>
        </div>
      </form>
    </Sheet>
  )
}

export function Holdings({ s, update, layout }: { s: AppState; update: Update; layout: Layout }) {
  const [editA, setEditA] = useState<Asset | null>(null)
  const [editL, setEditL] = useState<Loan | null>(null)
  const [loanFor, setLoanFor] = useState<string | undefined>()   // property a loan being added belongs to
  const [importing, setImporting] = useState(false)
  const t = totals(s)
  const newAsset = (): Asset => ({ id: uid(), type: 'savings', name: '', value: 0, updatedAt: today(), source: 'manual' })
  const newLoan = (): Loan => ({ id: uid(), type: 'home', name: '', outstanding: 0, rate: 0, emi: 0, monthsLeft: 0, updatedAt: today() })
  const saveA = (a: Asset) => { update(x => ({ ...x, assets: x.assets.some(y => y.id === a.id) ? x.assets.map(y => (y.id === a.id ? a : y)) : [...x.assets, a] })); setEditA(null) }
  const saveL = (l: Loan, propertyId?: string) => {
    update(x => ({ ...x, assets: linkLoan(x.assets, l.id, propertyId), loans: x.loans.some(y => y.id === l.id) ? x.loans.map(y => (y.id === l.id ? l : y)) : [...x.loans, l] }))
    setEditL(null); setLoanFor(undefined)
  }
  const newHome = (): Asset => ({ ...newAsset(), type: 'real_estate', property: { selfOccupied: true } })
  // From the home form: save the home as it is, then open a new home loan linked to it.
  const addLoanFor = (a: Asset) => { saveA(a); setLoanFor(a.id); setEditL({ ...newLoan(), name: `${a.name} home loan` }) }
  const properties = s.assets.filter(a => a.type === 'real_estate')

  const grouped = [...s.assets].sort((a, b) => ASSET_TYPES.indexOf(a.type) - ASSET_TYPES.indexOf(b.type) || b.value - a.value)
  // Hand-added market holdings may now be counted twice next to broker-report ones.
  const imported = s.assets.filter(a => a.holdingsGroup)
  const maybeTwice = imported.length ? s.assets.filter(a => !a.holdingsGroup && (a.source ?? 'manual') === 'manual' && MARKET.has(a.type) && imported.some(i => i.type === a.type)) : []

  const now = today()
  const hist = fundHistories(s)
  const rs = redeemSummary(s.assets, now, hist)
  const flowed = new Map(withOrderFlows(s).map(a => [a.id, a]))

  return (
    <div className="stack">
      {s.assets.length > 0 && (
        <section className="card">
          <h3>When you can get your money</h3>
          <ul className="kv">
            <li><span>Redeemable anytime</span><b className="good">{inr(rs.anytime)}</b></li>
            {rs.later.length > 0 && <li><span>Locked or until maturity</span><b className="warn">{inr(rs.later.reduce((x, l) => x + l.value, 0))}</b></li>}
            {rs.sell > 0 && <li><span>Only by selling (property)</span><b className="muted">{inr(rs.sell)}</b></li>}
          </ul>
          {rs.later.length > 0 && (
            <ul className="list">
              {rs.later.map(({ asset: a, r }) => (
                <li key={a.id} className="tap" onClick={() => setEditA(a)}>
                  <div><b>{a.name}</b><span className={`small ${TONE[r.status]}`}>{r.label}</span></div>
                  <div className="right"><b>{inr(rs.later.find(l => l.asset.id === a.id)!.value)}</b>{r.nowValue ? <span className="muted small">of {inr(a.value)}</span> : null}</div>
                </li>
              ))}
            </ul>
          )}
          {rs.later.some(l => !l.r.date) && <p className="fine">Tap an item without a date to add it (ELSS purchase dates, FD maturity).</p>}
        </section>
      )}

      <section className="card">
        <div className="row split"><h3>Assets · {inr(t.assets)}</h3><div className="row gap"><button className="sm" onClick={() => setEditA(newHome())}>+ Add home</button><button className="primary sm" onClick={() => setEditA(newAsset())}>+ Add</button></div></div>
        {maybeTwice.length > 0 && (
          <p className="notice small">Added by hand and maybe counted twice now that broker holdings are synced: <b>{maybeTwice.map(a => a.name).join(', ')}</b>. Tap one and Delete it if a Groww or Zerodha report already covers it.</p>
        )}
        {grouped.length === 0 ? <Empty title="No assets yet" body="Add bank balances, FDs, mutual funds, stocks, gold, property and crypto, or sync Groww / Zerodha holdings reports from Drive." /> : (
          <ul className="list">
            {grouped.map(a => {
              const xr = assetXirr(flowed.get(a.id) ?? a)
              const rd = redeemability(a, now, hist.get(a.id))
              const gain = a.invested ? a.value - a.invested : null
              return (
                <li key={a.id} onClick={() => setEditA(a)} className="tap">
                  <div><b>{a.name}</b><span className={`small ${TONE[rd.status]}`}>{rd.label}</span><span className="muted small">{ASSET_META[a.type].label}{a.rate ? ` · ${a.rate}%` : ''}{a.maturityDate ? ` · matures ${a.maturityDate}` : ''}{a.holdingsGroup ? ` · ${a.holdingsGroup.split('|')[0]}, ${shortDate(a.updatedAt)}` : ''}</span>{a.type === 'real_estate' && <PropertyLine a={a} loans={s.loans} now={now} />}</div>
                  <div className="right">
                    <b>{inr(a.value)}</b>
                    <span className="small">
                      {xr !== null ? <span className={xr >= 0 ? 'good' : 'bad'}>XIRR {xr.toFixed(1)}%</span>
                        : gain !== null ? <span className={gain >= 0 ? 'good' : 'bad'}>{gain >= 0 ? '+' : '−'}{inr(Math.abs(gain))}</span> : <span className="muted">{a.updatedAt}</span>}
                    </span>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="card">
        <div className="row split"><h3>Loans · {inr(t.loans)}</h3><button className="primary sm" onClick={() => setEditL(newLoan())}>+ Add</button></div>
        {s.loans.length === 0 ? <Empty title="No loans" body="Add home, car, personal, education loans and credit card dues." /> : (
          <ul className="list">
            {s.loans.map(l => (
              <li key={l.id} onClick={() => setEditL(l)} className="tap">
                <div><b>{l.name}</b><span className="muted small">{LOAN_LABEL[l.type]} · {l.rate}% · EMI {inr(l.emi)}{propertyOfLoan(s.assets, l.id) ? ` · for ${propertyOfLoan(s.assets, l.id)!.name}` : ''}</span></div>
                <div className="right"><b className="bad">{inr(l.outstanding)}</b><span className="muted small">{l.monthsLeft ? `${yearsMonths(l.monthsLeft)} left · ends ${endMonth(l.monthsLeft)}` : ''}</span></div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <div className="row split"><h3>Bank statements</h3><button className="primary sm" onClick={() => setImporting(true)}>Sync from Drive</button></div>
        {s.statements.length === 0 ? (
          <p className="small muted">Put bank statements (PDF, Excel or CSV) in <b>Arth/{STATEMENT_FOLDER}</b> in your Google Drive, then tap Sync. Arth updates your balances and works out your real monthly income and spending. Groww / Zerodha holdings reports (Excel) in Arth/Zerodha, Arth/Mutual Funds & Demat (CAS) or Arth/Other become assets here; capital gains reports show up under Plan.</p>
        ) : (
          <ul className="list">
            {[...s.statements].reverse().map(st => (
              <li key={st.id}>
                <div><b>{st.account}</b><span className="muted small">{st.fileName} · {st.from} → {st.to} · {st.count} transactions</span></div>
                <div className="right">
                  <button className="link bad small" aria-label={`Remove ${st.account} statement`}
                    onClick={() => update(x => {
                      // Forget the Drive file too, so the next Sync re-reads it if it's still in the folder.
                      const driveFiles = { ...x.driveFiles }
                      if (st.driveFileId) delete driveFiles[st.driveFileId]
                      return { ...x, driveFiles, statements: x.statements.filter(y => y.id !== st.id), transactions: x.transactions.filter(y => y.importId !== st.id) }
                    })}>Remove</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {importing && <SyncSheet s={s} update={update} layout={layout} onClose={() => setImporting(false)} />}
      {editA && <AssetForm initial={editA} hist={hist.get(editA.id)} loans={s.loans} onAddLoan={addLoanFor} onClose={() => setEditA(null)} onSave={saveA}
        onDelete={s.assets.some(x => x.id === editA.id) ? () => { update(x => ({ ...x, assets: x.assets.filter(y => y.id !== editA.id) })); setEditA(null) } : undefined} />}
      {editL && <LoanForm initial={editL} properties={properties} propertyId={loanFor ?? propertyOfLoan(s.assets, editL.id)?.id} onClose={() => { setEditL(null); setLoanFor(undefined) }} onSave={saveL}
        onDelete={s.loans.some(x => x.id === editL.id) ? () => { update(x => ({ ...x, assets: linkLoan(x.assets, editL.id, undefined), loans: x.loans.filter(y => y.id !== editL.id) })); setEditL(null) } : undefined} />}
    </div>
  )
}

function PropertyLine({ a, loans, now }: { a: Asset; loans: Loan[]; now: string }) {
  const p = a.property
  const { loans: linked, equity: eq } = equity(a, loans)
  const works = improvementsTotal(p)
  const age = valueAgeMonths(a, now)
  return (
    <>
      {p?.areaSqft && p.ratePerSqft ? <span className="muted small">{p.areaSqft.toLocaleString('en-IN')} sq ft × {inr(p.ratePerSqft)}</span> : null}
      {works > 0 && <span className="muted small">Renovation {inr(works)} included in cost</span>}
      {linked.length > 0 && <span className="small">Equity <b>{inr(eq)}</b> after {linked.map(l => l.name).join(' + ')}</span>}
      {age >= 6 && <span className="small warn">Price last updated {age} months ago: tap to refresh the rate</span>}
    </>
  )
}

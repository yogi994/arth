import { useCallback, useEffect, useRef, useState } from 'react'
import { totals } from './engine/finance'
import { Vault } from './store/vault'
import { emptyState } from './types'
import type { AppState } from './types'
import { today } from './ui/common'
import { Goals } from './ui/Goals'
import { Holdings } from './ui/Holdings'
import { Home } from './ui/Home'
import type { Tab } from './ui/Home'
import { Lock } from './ui/Lock'
import { Plan } from './ui/Plan'
import { Settings } from './ui/Settings'

const AUTO_LOCK_MS = 5 * 60 * 1000

/** Record at most one net-worth snapshot per day (keeps the latest value of the day). */
function withSnapshot(s: AppState): AppState {
  const t = totals(s), d = today()
  const snap = { date: d, netWorth: t.netWorth, assets: t.assets, loans: t.loans }
  const last = s.snapshots.at(-1)
  if (!s.assets.length && !s.loans.length) return s
  return { ...s, snapshots: last?.date === d ? [...s.snapshots.slice(0, -1), snap] : [...s.snapshots, snap] }
}

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'home', label: 'Home', icon: '◉' },
  { id: 'holdings', label: 'Holdings', icon: '▤' },
  { id: 'plan', label: 'Plan', icon: '➜' },
  { id: 'goals', label: 'Goals', icon: '◎' },
  { id: 'settings', label: 'Settings', icon: '⚙' },
]

export default function App() {
  const vault = useRef(new Vault()).current
  const [phase, setPhase] = useState<'loading' | 'setup' | 'locked' | 'open' | 'restore'>('loading')
  const [state, setState] = useState<AppState | null>(null)
  const [tab, setTab] = useState<Tab>('home')
  const saveTimer = useRef<number | undefined>(undefined)
  const hiddenAt = useRef<number | null>(null)

  useEffect(() => { Vault.exists().then(e => setPhase(e ? 'locked' : 'setup')) }, [])

  const lock = useCallback(() => {
    window.clearTimeout(saveTimer.current)
    if (state && vault.unlocked) vault.save(state)
    vault.lock(); setState(null); setPhase('locked')
  }, [state, vault])

  useEffect(() => {
    const onVis = () => {
      if (document.hidden) hiddenAt.current = Date.now()
      else if (hiddenAt.current && Date.now() - hiddenAt.current > AUTO_LOCK_MS && phase === 'open') lock()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [lock, phase])

  const update = useCallback((fn: (s: AppState) => AppState) => {
    setState(prev => {
      if (!prev) return prev
      const next = withSnapshot(fn(prev))
      window.clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(() => vault.save(next).catch(console.error), 400)
      return next
    })
  }, [vault])

  async function exportBackup() {
    if (!state) return
    const text = await vault.exportBackup(state)
    const name = `arth-backup-${today()}.json`
    const file = new File([text], name, { type: 'application/json' })
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Arth backup' }); return } catch { /* cancelled → fall back */ }
    }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(file); a.download = name; a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  if (phase === 'loading') return <div className="lock"><p className="muted">Loading…</p></div>
  if (phase === 'setup') return <Lock mode="setup" onRestore={() => setPhase('restore')}
    onSubmit={async p => { const s = emptyState(); await vault.create(p, s); setState(s); setPhase('open'); setTab('settings') }} />
  if (phase === 'locked') return <Lock mode="unlock" onSubmit={async p => { setState(await vault.unlock(p)); setPhase('open') }} />
  if (phase === 'restore') return <Restore vault={vault} onDone={s => { setState(s); setPhase('open') }} onCancel={() => setPhase('setup')} />
  if (!state) return null

  return (
    <div className="app">
      <header className="top"><h1>{TABS.find(t => t.id === tab)!.label === 'Home' ? 'Arth' : TABS.find(t => t.id === tab)!.label}</h1>
        <button className="link" onClick={lock} aria-label="Lock">🔒</button></header>
      <main>
        {tab === 'home' && <Home s={state} go={setTab} />}
        {tab === 'holdings' && <Holdings s={state} update={update} />}
        {tab === 'plan' && <Plan s={state} />}
        {tab === 'goals' && <Goals s={state} update={update} />}
        {tab === 'settings' && <Settings s={state} update={update} onLock={lock} onExport={exportBackup}
          onChangePass={p => vault.changePasscode(p, state)}
          onWipe={async () => { if (confirm('Erase all Arth data on this device? This cannot be undone.')) { await Vault.wipe(); vault.lock(); setState(null); setPhase('setup') } }} />}
      </main>
      <nav className="tabs">
        {TABS.map(t => (
          <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)} aria-current={tab === t.id}>
            <span aria-hidden>{t.icon}</span>{t.label}
          </button>
        ))}
      </nav>
    </div>
  )
}

function Restore({ vault, onDone, onCancel }: { vault: Vault; onDone: (s: AppState) => void; onCancel: () => void }) {
  const [text, setText] = useState('')
  const [pass, setPass] = useState('')
  const [err, setErr] = useState('')
  return (
    <div className="lock">
      <form className="lock-card" onSubmit={async e => {
        e.preventDefault(); setErr('')
        try { onDone(await vault.importBackup(text, pass)) } catch (x) { setErr((x as Error).message) }
      }}>
        <h1>Restore backup</h1>
        <input type="file" accept="application/json,.json" onChange={async e => setText(await e.target.files?.[0]?.text() ?? '')} />
        <input type="password" placeholder="Passcode used for this backup" value={pass} onChange={e => setPass(e.target.value)} />
        {err && <p className="error">{err}</p>}
        <button className="primary" disabled={!text || !pass}>Restore</button>
        <button type="button" className="link" onClick={onCancel}>Back</button>
      </form>
    </div>
  )
}

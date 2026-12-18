import { useCallback, useEffect, useRef, useState } from 'react'
import { totals } from './engine/finance'
import { AuthNeeded, CLIENT_ID, Conflict, dropToken, ensureLayout, forgetVault, loadGis, readVault, rememberedAccount, restoreSession, signIn, signOut, signedIn, writeVault } from './store/drive'
import type { Layout } from './store/drive'
import { Vault } from './store/vault'
import { emptyState } from './types'
import type { AppState } from './types'
import { today } from './ui/common'
import { applyUpdate, onUpdateReady, updateReady } from './update'
import { Goals } from './ui/Goals'
import { Holdings } from './ui/Holdings'
import { Home } from './ui/Home'
import type { Tab } from './ui/Home'
import { Lock } from './ui/Lock'
import { Plan } from './ui/Plan'
import { Settings } from './ui/Settings'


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

type Phase = 'signin' | 'resume' | 'connecting' | 'setup' | 'locked' | 'open' | 'restore'

export default function App() {
  const layout = useRef<Layout | null>(null)
  const [drive, setDrive] = useState<Layout | null>(null)
  const [vault] = useState(() => new Vault({
    read: () => readVault(layout.current!),
    write: text => writeVault(layout.current!, text),
  }))
  // A Google session saved by an earlier visit skips the sign-in screen; so does an account
  // used in the last week (the Unlock tap reconnects to it).
  const [phase, setPhase] = useState<Phase>(() => (restoreSession() ? 'connecting' : rememberedAccount() ? 'resume' : 'signin'))
  const [state, setState] = useState<AppState | null>(null)
  const [tab, setTab] = useState<Tab>('home')
  const [saveErr, setSaveErr] = useState<Error | null>(null)
  const saveTimer = useRef<number | undefined>(undefined)
  const unsaved = useRef<AppState | null>(null)
  const lastActive = useRef(0)

  useEffect(() => { loadGis().catch(() => { /* shown when the user taps Sign in */ }) }, [])

  // Resuming a saved session: open the Arth folder without the Google popup.
  const resumed = useRef(false)
  useEffect(() => {
    if (phase !== 'connecting' || resumed.current) return
    resumed.current = true
    openDrive().catch(e => { if (e instanceof AuthNeeded) dropToken(); setPhase(rememberedAccount() ? 'resume' : 'signin') })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Passcode screen after the hourly Google access lapsed: one tap renews it, opens Drive and unlocks. */
  async function resumeUnlock(p: string) {
    await signIn()   // first, while the tap still counts as a tap (it opens Google's window)
    layout.current = await ensureLayout()
    setDrive(layout.current)
    if (!(await vault.load())) { setPhase('setup'); return }
    await unlock(p)
  }

  async function connect() {
    await signIn()
    await openDrive()
  }

  async function openDrive() {
    setPhase('connecting')
    try {
      layout.current = await ensureLayout()
      setDrive(layout.current)
      setPhase(await vault.load() ? 'locked' : 'setup')
    } catch (e) { setPhase('signin'); throw e }
  }

  // A new version waits for a tap: reloading by itself used to interrupt the passcode screen.
  const [newVersion, setNewVersion] = useState(updateReady)
  useEffect(() => onUpdateReady(() => setNewVersion(true)), [])

  const flush = useCallback(async () => {
    window.clearTimeout(saveTimer.current)
    const next = unsaved.current
    if (!next || !vault.unlocked) return
    try { await vault.save(next); if (unsaved.current === next) unsaved.current = null; setSaveErr(null) } catch (e) { setSaveErr(e as Error) }
  }, [vault])

  // Changes that couldn't reach Drive (e.g. sign-in expired) stay in this page's memory
  // while locked and are saved right after the next unlock.
  const lock = useCallback(async () => {
    await flush()
    vault.lock(); setState(null); setSaveErr(null); setPhase('locked')
  }, [flush, vault])

  async function unlock(p: string) {
    // Drive access expired while locked: renew it with this tap (needed to save changes).
    const renew = !signedIn() && rememberedAccount() ? signIn().catch(() => { /* saves will offer Reconnect */ }) : null
    const s = await vault.unlock(p)
    await renew
    setState(unsaved.current ?? s); setPhase('open')
    if (unsaved.current) flush()
  }

  // Auto-lock after N minutes (Settings, default 5) without taps or in the background.
  const lockMs = (state?.prefs?.autoLockMin ?? 5) * 60_000
  useEffect(() => {
    if (phase !== 'open') return
    const touch = () => { lastActive.current = Date.now() }
    const check = () => { if (Date.now() - lastActive.current > lockMs) lock() }
    const onVis = () => { if (document.hidden) flush(); else check() }
    touch()
    const evs = ['pointerdown', 'keydown', 'scroll'] as const
    evs.forEach(e => window.addEventListener(e, touch, { passive: true }))
    document.addEventListener('visibilitychange', onVis)
    const t = window.setInterval(check, 30_000)
    return () => { evs.forEach(e => window.removeEventListener(e, touch)); document.removeEventListener('visibilitychange', onVis); window.clearInterval(t) }
  }, [phase, lock, flush, lockMs])

  // Warn before closing the page with changes still on their way to Drive.
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (unsaved.current) e.preventDefault() }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [])

  const update = useCallback((fn: (s: AppState) => AppState) => {
    setState(prev => {
      if (!prev) return prev
      const next = withSnapshot(fn(prev))
      unsaved.current = next
      window.clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(flush, 1500)
      return next
    })
  }, [flush])

  async function reconnect() {
    try { await signIn(); await flush() } catch (e) { setSaveErr(e as Error) }
  }

  async function reload() {
    unsaved.current = null; forgetVault(); vault.lock(); setState(null); setSaveErr(null)
    setPhase(await vault.load() ? 'locked' : 'setup')
  }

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

  function disconnect() {
    unsaved.current = null; vault.lock(); setState(null); signOut(); forgetVault(); layout.current = null; setDrive(null); setPhase('signin')
  }

  if (phase === 'signin') return <SignIn onConnect={connect} />
  if (phase === 'resume') return <Lock mode="unlock" account={rememberedAccount()?.email} onSubmit={resumeUnlock} onOtherAccount={() => { signOut(); setPhase('signin') }} />
  if (phase === 'connecting') return <div className="lock"><p className="muted">Opening your Arth folder in Google Drive…</p></div>
  if (phase === 'setup') return <Lock mode="setup" onRestore={() => setPhase('restore')}
    onSubmit={async p => { const s = emptyState(); await vault.create(p, s); setState(s); setPhase('open'); setTab('settings') }} />
  if (phase === 'locked') return <Lock mode="unlock" onSubmit={unlock} />
  if (phase === 'restore') return <Restore vault={vault} onDone={s => { setState(s); setPhase('open') }} onCancel={() => setPhase('setup')} />
  if (!state || !drive) return null

  return (
    <div className="app">
      <header className="top"><h1>{TABS.find(t => t.id === tab)!.label === 'Home' ? 'Arth' : TABS.find(t => t.id === tab)!.label}</h1>
        <button className="link" onClick={lock} aria-label="Lock">🔒</button></header>
      {saveErr && (
        <div className="notice save-err" role="alert">
          <span className="small">Not saved to Google Drive. {saveErr.message}</span>
          {saveErr instanceof AuthNeeded ? <button className="primary sm" onClick={reconnect}>Reconnect</button>
            : saveErr instanceof Conflict ? <button className="sm" onClick={reload}>Reload</button>
              : <button className="sm" onClick={flush}>Retry</button>}
        </div>
      )}
      {newVersion && (
        <div className="notice update-bar" role="status">
          <span className="small">A new version of Arth is ready.</span>
          <button className="primary sm" onClick={async () => { await flush(); if (!unsaved.current) applyUpdate() }}>Update</button>
        </div>
      )}
      <main>
        {tab === 'home' && <Home s={state} go={setTab} update={update} />}
        {tab === 'holdings' && <Holdings s={state} update={update} layout={drive} />}
        {tab === 'plan' && <Plan s={state} update={update} layout={drive} />}
        {tab === 'goals' && <Goals s={state} update={update} />}
        {tab === 'settings' && <Settings s={state} update={update} onLock={lock} onExport={exportBackup}
          onChangePass={p => vault.changePasscode(p, state)} onDisconnect={disconnect}
          driveUrl={`https://drive.google.com/drive/folders/${drive.root}`} />}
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

function SignIn({ onConnect }: { onConnect: () => Promise<void> }) {
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <div className="lock">
      <div className="lock-card">
        <div className="logo" aria-hidden>₹</div>
        <h1>Arth</h1>
        <p className="muted">Your data lives in your own Google Drive, in an <b>Arth</b> folder. None of it is kept on this phone.</p>
        {!CLIENT_ID && <p className="error">Google sign-in isn't configured for this copy of Arth.</p>}
        {err && <p className="error" role="alert">{err}</p>}
        <button className="primary" disabled={busy || !CLIENT_ID} onClick={async () => {
          setErr(''); setBusy(true)
          try { await onConnect() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
        }}>{busy ? 'Connecting…' : 'Sign in with Google'}</button>
        <p className="fine">Arth creates Arth/ in My Drive with folders for Bank Statements, Credit Cards, Mutual Funds & Demat (CAS), Zerodha, Loans, Fixed Deposits and Other. Put your statements in those folders and tap Sync.</p>
      </div>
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

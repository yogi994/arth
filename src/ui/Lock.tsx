import { useState } from 'react'

export function Lock({ mode, onSubmit, onRestore, account, onOtherAccount }: {
  mode: 'setup' | 'unlock'
  onSubmit: (passcode: string) => Promise<void>
  onRestore?: () => void
  /** Set when Drive access must be renewed on unlock: the Google account it reconnects to. */
  account?: string
  onOtherAccount?: () => void
}) {
  const [pass, setPass] = useState('')
  const [confirm, setConfirm] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setErr('')
    if (mode === 'setup') {
      if (pass.length < 10) return setErr('Use at least 10 characters. A short phrase is easiest to remember.')
      if (pass !== confirm) return setErr('Passcodes do not match.')
    }
    setBusy(true)
    try { await onSubmit(pass) } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="lock">
      <form className="lock-card" onSubmit={submit}>
        <div className="logo" aria-hidden>₹</div>
        <h1>Arth</h1>
        <p className="muted">
          {mode === 'setup'
            ? 'Create a passcode. Your data is encrypted with it before it is saved to your Google Drive, so not even Google can read it.'
            : 'Enter your passcode to unlock your data from Google Drive.'}
        </p>
        {onOtherAccount && <p className="small muted">Unlocking reconnects to Google Drive{account ? <> as <b>{account}</b></> : ''}. A Google window may flash for a moment.</p>}
        <input type="password" autoComplete={mode === 'setup' ? 'new-password' : 'current-password'} placeholder="Passcode"
          value={pass} onChange={e => setPass(e.target.value)} autoFocus />
        {mode === 'setup' && (
          <input type="password" autoComplete="new-password" placeholder="Confirm passcode" value={confirm} onChange={e => setConfirm(e.target.value)} />
        )}
        {err && <p className="error" role="alert">{err}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Working…' : mode === 'setup' ? 'Create & start' : 'Unlock'}</button>
        {mode === 'setup' && <p className="fine">There is no way to recover a forgotten passcode. Keep it somewhere safe.</p>}
        {onOtherAccount && <button type="button" className="link" onClick={onOtherAccount}>Use a different Google account</button>}
        {onRestore && <button type="button" className="link" onClick={onRestore}>Restore from backup file</button>}
      </form>
    </div>
  )
}

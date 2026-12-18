import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A tiny in-memory localStorage, enough for the session helpers.
const store = new Map<string, string>()
const ls = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }

describe('saved Google session', () => {
  beforeEach(() => { store.clear(); vi.stubGlobal('localStorage', ls); vi.resetModules() })
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

  it('resumes a session saved by an earlier visit until it expires', async () => {
    store.set('arth.google-session', JSON.stringify({ token: 't1', expiresAt: Date.now() + 30 * 60_000 }))
    const d = await import('./drive')
    expect(d.restoreSession()).toBe(true)
    expect(d.signedIn()).toBe(true)
  })

  it('drops an expired or broken session', async () => {
    store.set('arth.google-session', JSON.stringify({ token: 't1', expiresAt: Date.now() - 1 }))
    let d = await import('./drive')
    expect(d.restoreSession()).toBe(false)
    expect(store.has('arth.google-session')).toBe(false)
    store.set('arth.google-session', '{not json')
    vi.resetModules(); d = await import('./drive')
    expect(d.restoreSession()).toBe(false)
  })

  it('forgets it on sign-out', async () => {
    vi.stubGlobal('window', {})
    store.set('arth.google-session', JSON.stringify({ token: 't1', expiresAt: Date.now() + 60_000 }))
    const d = await import('./drive')
    d.restoreSession()
    d.signOut()
    expect(store.has('arth.google-session')).toBe(false)
    expect(d.signedIn()).toBe(false)
  })

  it('remembers the Google account for a week, through an expired token, until sign-out', async () => {
    vi.stubGlobal('window', {})
    store.set('arth.google-account', JSON.stringify({ email: 'me@example.com', until: Date.now() + 6 * 86_400_000 }))
    const d = await import('./drive')
    expect(d.rememberedAccount()?.email).toBe('me@example.com')
    d.dropToken()
    expect(d.rememberedAccount()).not.toBeNull()
    d.signOut()
    expect(d.rememberedAccount()).toBeNull()
  })

  it('forgets an account not used for over a week', async () => {
    store.set('arth.google-account', JSON.stringify({ email: 'me@example.com', until: Date.now() - 1 }))
    const d = await import('./drive')
    expect(d.rememberedAccount()).toBeNull()
    expect(store.has('arth.google-account')).toBe(false)
  })
})

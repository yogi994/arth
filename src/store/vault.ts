// Encrypted vault. Data is encrypted with AES-256-GCM using a key derived from the
// user's passcode (PBKDF2-SHA256), then stored as an opaque file (vault.arth in Google
// Drive). The passcode and key never leave the page's memory.
import { migrate } from '../types'
import type { AppState } from '../types'

const ITERATIONS = 600_000

interface Sealed { v: 1; salt: string; iv: string; data: string }

function b64(b: ArrayBuffer | Uint8Array) {
  const u = new Uint8Array(b as ArrayBuffer)
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))

/** Where the sealed vault text is kept (Google Drive in the app, memory in tests). */
export interface VaultStore { read(): Promise<string | null>; write(text: string): Promise<void> }

async function deriveKey(passcode: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passcode), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: ITERATIONS, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export class Vault {
  private key: CryptoKey | null = null
  private salt: Uint8Array | null = null
  private store: VaultStore
  constructor(store: VaultStore) { this.store = store }

  /** Reads the stored vault text, or null if there is none yet. Kept until unlock. */
  private sealed: Sealed | null = null
  async load(): Promise<boolean> {
    const text = await this.store.read()
    this.sealed = text ? parseSealed(text) : null
    return !!this.sealed
  }

  async create(passcode: string, state: AppState) {
    this.salt = crypto.getRandomValues(new Uint8Array(16))
    this.key = await deriveKey(passcode, this.salt)
    await this.save(state)
  }

  /** Throws if the passcode is wrong. Call load() first. */
  async unlock(passcode: string): Promise<AppState> {
    if (!this.sealed) throw new Error('No vault')
    const salt = unb64(this.sealed.salt)
    const key = await deriveKey(passcode, salt)
    const state = await open(this.sealed, key)
    this.key = key; this.salt = salt
    return state
  }

  async save(state: AppState) {
    if (!this.key || !this.salt) throw new Error('Locked')
    const sealed = await seal(state, this.key, this.salt)
    await this.store.write(JSON.stringify({ format: 'arth-vault', ...sealed }))
    this.sealed = sealed
  }

  lock() { this.key = null; this.salt = null }
  get unlocked() { return !!this.key }

  /** Encrypted backup file contents (same encryption as the vault). */
  async exportBackup(state: AppState): Promise<string> {
    if (!this.key || !this.salt) throw new Error('Locked')
    return JSON.stringify({ format: 'arth-backup', ...(await seal(state, this.key, this.salt)) })
  }

  /** Restore a backup; requires the passcode that was used when it was made. Becomes the new vault. */
  async importBackup(text: string, passcode: string): Promise<AppState> {
    const parsed = JSON.parse(text)
    if (parsed.format !== 'arth-backup' && parsed.format !== 'arth-vault') throw new Error('Not an Arth backup file')
    const salt = unb64(parsed.salt)
    const key = await deriveKey(passcode, salt)
    const state = await open(parsed, key)
    this.key = key; this.salt = salt
    await this.save(state)
    return state
  }

  async changePasscode(newPass: string, state: AppState) { await this.create(newPass, state) }
}

function parseSealed(text: string): Sealed {
  const p = JSON.parse(text)
  if (p?.v !== 1 || !p.salt || !p.iv || !p.data) throw new Error('vault.arth is damaged or not an Arth file')
  return { v: 1, salt: p.salt, iv: p.iv, data: p.data }
}

async function seal(state: AppState, key: CryptoKey, salt: Uint8Array): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(state)))
  return { v: 1, salt: b64(salt), iv: b64(iv), data: b64(data) }
}
async function open(sealed: Sealed, key: CryptoKey): Promise<AppState> {
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(sealed.iv) as BufferSource }, key, unb64(sealed.data) as BufferSource)
    return migrate(JSON.parse(new TextDecoder().decode(plain)))
  } catch {
    throw new Error('Wrong passcode')
  }
}

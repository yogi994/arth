// Encrypted on-device storage. Data is encrypted with AES-256-GCM using a key derived
// from the user's passcode (PBKDF2-SHA256). Nothing is ever sent to a server.
import { migrate } from '../types'
import type { AppState } from '../types'

const DB = 'arth', STORE = 'kv', KEY = 'vault'
const ITERATIONS = 600_000

interface Sealed { v: 1; salt: string; iv: string; data: string }

function b64(b: ArrayBuffer | Uint8Array) {
  const u = new Uint8Array(b as ArrayBuffer)
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))

function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(STORE)
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
  })
}
async function get<T>(k: string): Promise<T | undefined> {
  const db = await idb()
  return new Promise((res, rej) => {
    const q = db.transaction(STORE).objectStore(STORE).get(k)
    q.onsuccess = () => res(q.result as T | undefined)
    q.onerror = () => rej(q.error)
  })
}
async function put(k: string, v: unknown) {
  const db = await idb()
  return new Promise<void>((res, rej) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(v, k)
    tx.oncomplete = () => res()
    tx.onerror = () => rej(tx.error)
  })
}
async function del(k: string) {
  const db = await idb()
  return new Promise<void>((res, rej) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).delete(k)
    tx.oncomplete = () => res()
    tx.onerror = () => rej(tx.error)
  })
}

async function deriveKey(passcode: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passcode), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: ITERATIONS, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export class Vault {
  private key: CryptoKey | null = null
  private salt: Uint8Array | null = null

  static async exists() { return !!(await get<Sealed>(KEY)) }

  async create(passcode: string, state: AppState) {
    this.salt = crypto.getRandomValues(new Uint8Array(16))
    this.key = await deriveKey(passcode, this.salt)
    await this.save(state)
  }

  /** Throws if the passcode is wrong. */
  async unlock(passcode: string): Promise<AppState> {
    const sealed = await get<Sealed>(KEY)
    if (!sealed) throw new Error('No vault')
    const salt = unb64(sealed.salt)
    const key = await deriveKey(passcode, salt)
    const state = await open(sealed, key)
    this.key = key; this.salt = salt
    return state
  }

  async save(state: AppState) {
    if (!this.key || !this.salt) throw new Error('Locked')
    await put(KEY, await seal(state, this.key, this.salt))
  }

  lock() { this.key = null; this.salt = null }
  get unlocked() { return !!this.key }

  /** Encrypted backup file contents (same encryption as on-device). */
  async exportBackup(state: AppState): Promise<string> {
    if (!this.key || !this.salt) throw new Error('Locked')
    return JSON.stringify({ format: 'arth-backup', ...(await seal(state, this.key, this.salt)) })
  }

  /** Restore a backup; requires the passcode that was used when it was made. Becomes the new vault. */
  async importBackup(text: string, passcode: string): Promise<AppState> {
    const parsed = JSON.parse(text)
    if (parsed.format !== 'arth-backup') throw new Error('Not an Arth backup file')
    const salt = unb64(parsed.salt)
    const key = await deriveKey(passcode, salt)
    const state = await open(parsed, key)
    this.key = key; this.salt = salt
    await this.save(state)
    return state
  }

  async changePasscode(newPass: string, state: AppState) { await this.create(newPass, state) }

  static async wipe() { await del(KEY) }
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

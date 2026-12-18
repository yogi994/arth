// Google Drive storage. Arth keeps nothing on the phone: the encrypted vault and the
// statement files live in the user's own Drive, under a fixed folder layout:
//
//   Arth/
//     Bank Statements/  Credit Cards/  Mutual Funds & Demat (CAS)/  Zerodha/
//     Loans/  Fixed Deposits/  Other/
//     _Arth app/vault.arth      ← encrypted with the passcode; Google can't read it
//
// Talks to Google directly from the browser (no Arth server). The access token is kept
// in memory only and expires after about an hour.

export const ROOT_FOLDER = 'Arth'
export const APP_FOLDER = '_Arth app'
export const VAULT_FILE = 'vault.arth'
export const FOLDERS = [
  'Bank Statements', 'Credit Cards', 'Mutual Funds & Demat (CAS)', 'Zerodha',
  'Loans', 'Fixed Deposits', 'Other', APP_FOLDER,
] as const
export type FolderName = (typeof FOLDERS)[number]

// Full Drive access is needed because Arth reads statement files that the user puts in
// Drive themselves (not files Arth created).
const SCOPE = 'https://www.googleapis.com/auth/drive'
const API = 'https://www.googleapis.com/drive/v3'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3'
const FOLDER_MIME = 'application/vnd.google-apps.folder'
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet'
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export const CLIENT_ID: string = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? ''

/** The Google session has expired; call `signIn()` from a tap and retry. */
export class AuthNeeded extends Error { constructor() { super('Google sign-in expired. Reconnect to continue.') } }
/** vault.arth was changed elsewhere (another phone/tab) since it was loaded. */
export class Conflict extends Error { constructor() { super('Your data was changed on another device. Reload to get the latest.') } }

export interface DriveFile { id: string; name: string; mimeType: string; modifiedTime: string; size?: string }

// ---------- sign-in (Google Identity Services, token model) ----------

interface TokenResponse { access_token?: string; expires_in?: number; error?: string; error_description?: string }
interface TokenClient { requestAccessToken(o?: { prompt?: string; login_hint?: string }): void }
interface Gis { accounts: { oauth2: {
  initTokenClient(c: { client_id: string; scope: string; callback: (r: TokenResponse) => void; error_callback?: (e: { type: string }) => void }): TokenClient
  revoke(token: string, done?: () => void): void
} } }
declare global { interface Window { google?: Gis } }

let token: string | null = null
let expiresAt = 0

// The access token is kept on the device until it expires (about an hour), so reopening the
// app (which iOS does often for home-screen apps) doesn't ask for Google sign-in again.
// It's only a Drive pass; the data itself stays encrypted in Drive behind the passcode.
const TOKEN_KEY = 'arth.google-session'
function saveSession() {
  try { if (token) localStorage.setItem(TOKEN_KEY, JSON.stringify({ token, expiresAt })); else localStorage.removeItem(TOKEN_KEY) } catch { /* private mode: memory only */ }
}
/** Picks up a still-valid Google session saved by an earlier visit. True if there was one. */
export function restoreSession(): boolean {
  try {
    const j = JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null') as { token?: string; expiresAt?: number } | null
    if (j?.token && j.expiresAt && Date.now() < j.expiresAt) { token = j.token; expiresAt = j.expiresAt; return true }
    localStorage.removeItem(TOKEN_KEY)
  } catch { /* unreadable: ignore */ }
  return false
}

// Google gives a browser-only app an access token for about an hour, never longer, and no refresh
// token. So Arth remembers which Google account you use for a week (rolling): within that week it
// skips the sign-in screen, and the Unlock tap renews Drive access without the account picker.
const ACCOUNT_KEY = 'arth.google-account'
const ACCOUNT_DAYS = 7
interface Account { email?: string; until: number }
function readAccount(): Account | null {
  try {
    const a = JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? 'null') as Account | null
    if (a && a.until > Date.now()) return a
    localStorage.removeItem(ACCOUNT_KEY)
  } catch { /* unreadable */ }
  return null
}
function writeAccount(a: Account | null) {
  try { if (a) localStorage.setItem(ACCOUNT_KEY, JSON.stringify(a)); else localStorage.removeItem(ACCOUNT_KEY) } catch { /* private mode */ }
}
/** The Google account used in the last week, if any: Arth can reconnect to it with one tap. */
export const rememberedAccount = (): { email?: string } | null => readAccount()

async function rememberAccount() {
  const prev = readAccount()
  let email = prev?.email
  if (!email) {
    try {
      const r = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', { headers: { Authorization: `Bearer ${token}` } })
      if (r.ok) email = (await r.json()).user?.emailAddress
    } catch { /* offline: the hint is optional */ }
  }
  writeAccount({ email, until: Date.now() + ACCOUNT_DAYS * 86_400_000 })
}

let client: TokenClient | null = null
let pending: { res: () => void; rej: (e: Error) => void } | null = null
let gisLoad: Promise<void> | null = null

/** Loads Google's sign-in script. Call early (e.g. on first render) so a later tap can open the popup immediately. */
export function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve()
  gisLoad ??= new Promise((res, rej) => {
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.async = true
    s.onload = () => res()
    s.onerror = () => { gisLoad = null; rej(new Error('Could not reach Google. Check your internet connection.')) }
    document.head.appendChild(s)
  })
  return gisLoad
}

function tokenClient(): TokenClient {
  if (client) return client
  if (!window.google) throw new Error('Google sign-in is still loading. Try again in a moment.')
  client = window.google.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID,
    scope: SCOPE,
    callback: r => {
      const p = pending; pending = null
      if (r.access_token) {
        token = r.access_token
        expiresAt = Date.now() + ((r.expires_in ?? 3600) - 60) * 1000
        saveSession()
        void rememberAccount()
        p?.res()
      } else p?.rej(new Error(r.error_description || r.error || 'Google sign-in failed.'))
    },
    error_callback: e => {
      const p = pending; pending = null
      p?.rej(new Error(e.type === 'popup_closed' ? 'Sign-in window was closed.' : e.type === 'popup_failed_to_open'
        ? 'The sign-in window was blocked. Allow pop-ups for this site and try again.' : 'Google sign-in failed.'))
    },
  })
  return client
}

/** Must be called from a tap/click (it opens Google's popup). */
export function signIn(): Promise<void> {
  if (!CLIENT_ID) return Promise.reject(new Error('This copy of Arth has no Google client ID configured.'))
  return new Promise((res, rej) => {
    pending?.rej(new Error('Cancelled'))
    pending = { res, rej }
    // Known account: no picker, no consent screen (Google closes its window by itself).
    const acct = readAccount()
    try { tokenClient().requestAccessToken(token || acct ? { prompt: '', login_hint: acct?.email } : {}) } catch (e) { pending = null; rej(e as Error) }
  })
}

/** Signs out of Google and forgets the account (Settings → Disconnect). */
export function signOut() {
  if (token) window.google?.accounts.oauth2.revoke(token)
  token = null; expiresAt = 0
  saveSession(); writeAccount(null)
}

/** Drops an expired or rejected access token but keeps the account for a quick reconnect. */
export function dropToken() { token = null; expiresAt = 0; saveSession() }

export const signedIn = () => !!token && Date.now() < expiresAt

// ---------- REST helpers ----------

async function call(url: string, init: RequestInit = {}): Promise<Response> {
  if (!signedIn()) throw new AuthNeeded()
  const r = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` } })
  if (r.status === 401) { token = null; saveSession(); throw new AuthNeeded() }
  if (!r.ok) {
    let msg = `Google Drive error ${r.status}`
    try { msg = (await r.json()).error?.message ?? msg } catch { /* not JSON */ }
    throw new Error(msg)
  }
  return r
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
const FIELDS = 'files(id,name,mimeType,modifiedTime,size)'

async function list(q: string): Promise<DriveFile[]> {
  const out: DriveFile[] = []
  let pageToken = ''
  do {
    const p = new URLSearchParams({ q, fields: `nextPageToken,${FIELDS}`, pageSize: '1000', spaces: 'drive', orderBy: 'name' })
    if (pageToken) p.set('pageToken', pageToken)
    const j = await (await call(`${API}/files?${p}`)).json()
    out.push(...j.files)
    pageToken = j.nextPageToken ?? ''
  } while (pageToken)
  return out
}

async function findFolder(name: string, parent: string): Promise<DriveFile | undefined> {
  const hits = await list(`name = '${esc(name)}' and '${parent}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`)
  return hits[0]
}

async function createFolder(name: string, parent: string): Promise<string> {
  const r = await call(`${API}/files?fields=id`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parent] }),
  })
  return (await r.json()).id
}

// ---------- the Arth layout ----------

export interface Layout { root: string; folders: Record<FolderName, string> }

/** Finds Arth/ in My Drive and its sub-folders, creating whatever is missing. */
export async function ensureLayout(): Promise<Layout> {
  const root = (await findFolder(ROOT_FOLDER, 'root'))?.id ?? await createFolder(ROOT_FOLDER, 'root')
  const existing = await list(`'${root}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`)
  const folders = {} as Record<FolderName, string>
  for (const name of FOLDERS) folders[name] = existing.find(f => f.name === name)?.id ?? await createFolder(name, root)
  return { root, folders }
}

/** Files directly inside a folder (one level; sub-folders are ignored). */
export const listFiles = (folderId: string) =>
  list(`'${folderId}' in parents and mimeType != '${FOLDER_MIME}' and trashed = false`)

/** Folders directly inside a folder. */
export const listFolders = (folderId: string) =>
  list(`'${folderId}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`)

/** Downloads a file as a browser File. Google Sheets are exported as .xlsx. */
export async function download(f: DriveFile): Promise<File> {
  if (f.mimeType === SHEET_MIME) {
    const r = await call(`${API}/files/${f.id}/export?mimeType=${encodeURIComponent(XLSX_MIME)}`)
    return new File([await r.blob()], `${f.name}.xlsx`, { type: XLSX_MIME })
  }
  if (f.mimeType.startsWith('application/vnd.google-apps.')) throw new Error('This Google Docs file type can\'t be read. Upload the original PDF, Excel or CSV.')
  const r = await call(`${API}/files/${f.id}?alt=media`)
  return new File([await r.blob()], f.name, { type: f.mimeType })
}

// ---------- vault.arth ----------

/** Remembers which version of vault.arth this page loaded, to catch edits from another device. */
let vaultRef: { id: string; modifiedTime: string } | null = null

export async function readVault(layout: Layout): Promise<string | null> {
  const hits = await list(`name = '${VAULT_FILE}' and '${layout.folders[APP_FOLDER]}' in parents and trashed = false`)
  const f = hits.sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime))[0]
  if (!f) { vaultRef = null; return null }
  const text = await (await call(`${API}/files/${f.id}?alt=media`)).text()
  vaultRef = { id: f.id, modifiedTime: f.modifiedTime }
  return text
}

export async function writeVault(layout: Layout, text: string): Promise<void> {
  const body = new Blob([text], { type: 'application/octet-stream' })
  if (vaultRef) {
    const meta = await (await call(`${API}/files/${vaultRef.id}?fields=modifiedTime,trashed`)).json()
    if (!meta.trashed && meta.modifiedTime !== vaultRef.modifiedTime) throw new Conflict()
    if (!meta.trashed) {
      const r = await call(`${UPLOAD}/files/${vaultRef.id}?uploadType=media&fields=id,modifiedTime`, { method: 'PATCH', body })
      vaultRef = await r.json()
      return
    }
  }
  const form = new FormData()
  form.append('metadata', new Blob([JSON.stringify({ name: VAULT_FILE, parents: [layout.folders[APP_FOLDER]], mimeType: 'application/octet-stream' })], { type: 'application/json' }))
  form.append('file', body)
  const r = await call(`${UPLOAD}/files?uploadType=multipart&fields=id,modifiedTime`, { method: 'POST', body: form })
  vaultRef = await r.json()
}

export function forgetVault() { vaultRef = null }

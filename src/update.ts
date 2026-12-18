// App updates: a new version waits until you choose to load it (or until Arth is next opened
// from closed), so the page never reloads by itself while you're typing your passcode.
import { registerSW } from 'virtual:pwa-register'

let ready = false
const listeners = new Set<() => void>()

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() { ready = true; listeners.forEach(l => l()) },
})

export const updateReady = () => ready
export function onUpdateReady(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } }
/** Activates the waiting version and reloads. */
export const applyUpdate = () => updateSW(true)

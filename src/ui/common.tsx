import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'

export const uid = () => crypto.randomUUID()
export const today = () => new Date().toISOString().slice(0, 10)

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={title} onClick={e => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="link" onClick={onClose}>Close</button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  )
}

/** Number input that tolerates empty / partial typing. */
export function Num({ value, onChange, step, placeholder, suffix, label }: {
  value: number | undefined; onChange: (n: number) => void; step?: string; placeholder?: string; suffix?: string; label?: string
}) {
  const [text, setText] = useState(value === undefined || value === 0 ? '' : String(value))
  useEffect(() => {
    if (Number(text.replace(/,/g, '')) !== (value ?? 0)) setText(value ? String(value) : '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
  return (
    <div className="num">
      <input inputMode="decimal" aria-label={label} step={step} placeholder={placeholder ?? '0'} value={text}
        onChange={e => {
          const t = e.target.value.replace(/[^0-9.,-]/g, '')
          setText(t)
          const n = Number(t.replace(/,/g, ''))
          onChange(isFinite(n) ? n : 0)
        }} />
      {suffix && <span className="num-suffix">{suffix}</span>}
    </div>
  )
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (b: boolean) => void; label: string }) {
  return (
    <label className="toggle">
      <span>{label}</span>
      <input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={e => onChange(e.target.checked)} />
    </label>
  )
}

const PALETTE = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c7)']
export const colorAt = (i: number) => PALETTE[i % PALETTE.length]

export function Donut({ parts, size = 132, center }: { parts: { value: number; label: string }[]; size?: number; center?: ReactNode }) {
  const total = parts.reduce((s, p) => s + p.value, 0)
  const r = 15.9155, c = 2 * Math.PI * r
  let offset = 0
  return (
    <div className="donut" style={{ width: size, height: size }}>
      <svg viewBox="0 0 36 36" width={size} height={size} aria-hidden>
        <circle cx="18" cy="18" r={r} fill="none" stroke="var(--track)" strokeWidth="4" />
        {total > 0 && parts.map((p, i) => {
          const len = (p.value / total) * c
          const el = <circle key={p.label} cx="18" cy="18" r={r} fill="none" stroke={colorAt(i)} strokeWidth="4"
            strokeDasharray={`${Math.max(0, len - 0.4)} ${c - Math.max(0, len - 0.4)}`} strokeDashoffset={-offset} transform="rotate(-90 18 18)" />
          offset += len
          return el
        })}
      </svg>
      {center && <div className="donut-center">{center}</div>}
    </div>
  )
}

export function Bar({ pct, tone = 'accent' }: { pct: number; tone?: 'accent' | 'good' | 'warn' | 'bad' }) {
  return <div className="bar"><div className={`bar-fill ${tone}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} /></div>
}

export function Empty({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      <p>{body}</p>
      {action}
    </div>
  )
}

'use client'

import type { ReactNode } from 'react'

/** JSON call to an admin API in the standard envelope; never throws. */
export async function api<T>(url: string, init?: RequestInit & { json?: unknown }): Promise<{ data: T | null; error: string | null; status: number }> {
  try {
    const res = await fetch(url, {
      ...init,
      credentials: 'include',
      headers: { ...(init?.json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(init?.headers ?? {}) },
      body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
    })
    const j = (await res.json().catch(() => null)) as { data?: T; error?: string | null } | null
    if (!res.ok) return { data: null, error: j?.error || `Request failed (${res.status})`, status: res.status }
    return { data: (j?.data ?? null) as T | null, error: null, status: res.status }
  } catch {
    return { data: null, error: 'Network error. Check your connection and try again.', status: 0 }
  }
}

export const inputCls =
  'w-full bg-surface-raised border border-border-default rounded-card px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:border-border-strong'

export const btn = {
  primary: 'h-8 px-3 rounded-card bg-[#1A1A1A] text-white dark:bg-[#EDEDEA] dark:text-[#1A1A1A] font-mono text-[10px] uppercase tracking-[0.12em] disabled:opacity-40 hover:opacity-90',
  accent: 'h-8 px-3 rounded-card bg-accent text-primary font-mono text-[10px] uppercase tracking-[0.12em] disabled:opacity-40 hover:bg-accent-hover',
  subtle: 'h-8 px-3 rounded-card border border-border-default text-text-secondary font-mono text-[10px] uppercase tracking-[0.12em] hover:border-border-strong hover:text-text-primary disabled:opacity-40',
  danger: 'h-8 px-3 rounded-card border border-status-danger/30 bg-status-danger/10 text-status-danger font-mono text-[10px] uppercase tracking-[0.12em] hover:bg-status-danger/15 disabled:opacity-40',
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between mb-2">
      <h2 className="font-mono text-xs text-text-muted uppercase tracking-widest">{children}</h2>
      {right}
    </div>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="block font-mono text-[10px] uppercase tracking-widest text-text-muted">{label}</span>
      {children}
      {hint ? <span className="block text-[11px] text-text-secondary">{hint}</span> : null}
    </label>
  )
}

const TONES: Record<string, string> = {
  proposed: 'border-status-warning text-status-warning',
  open: 'border-status-warning text-status-warning',
  approved: 'border-status-success text-accent-ink',
  reviewed: 'border-status-success text-accent-ink',
  actioned: 'border-status-success text-accent-ink',
  rejected: 'border-status-danger text-status-danger',
  superseded: 'border-border-default text-text-muted',
  down: 'border-status-danger text-status-danger',
  up: 'border-status-success text-accent-ink',
}

export function Pill({ value, label }: { value: string; label?: string }) {
  return (
    <span className={`inline-block border px-1.5 py-0.5 font-mono text-[10px] tracking-widest uppercase whitespace-nowrap ${TONES[value] ?? 'border-border-default text-text-muted'}`}>
      {label ?? value.replace(/_/g, ' ')}
    </span>
  )
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'error' | 'ok'; children: ReactNode }) {
  const cls = tone === 'error'
    ? 'border-status-danger/40 bg-status-danger/5 text-status-danger'
    : tone === 'ok'
      ? 'border-status-success/40 bg-status-success/5 text-text-primary'
      : 'border-border-default bg-surface-raised text-text-secondary'
  return <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-card border px-3 py-2 text-xs ${cls}`}>{children}</div>
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="bg-surface-raised border border-border-default rounded-card p-6 text-center">
      <p className="font-mono text-xs text-text-muted">{children}</p>
    </div>
  )
}

export function Shimmer({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="shimmer h-10 rounded-card" />)}
    </div>
  )
}

export function day(v: unknown): string {
  if (!v) return ''
  return String(v).slice(0, 10)
}

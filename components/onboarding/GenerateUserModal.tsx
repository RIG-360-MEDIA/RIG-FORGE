'use client'

import { useState, useEffect, useRef } from 'react'
import { AlertTriangle, Check, Copy } from 'lucide-react'

interface GenerateUserModalProps {
  onClose: () => void
  onGenerated: () => void
  isSuperAdmin?: boolean
}

interface GeneratedResult {
  email: string
  temporaryPassword: string
}

export default function GenerateUserModal({ onClose, onGenerated, isSuperAdmin = false }: GenerateUserModalProps) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'EMPLOYEE' | 'ADMIN'>('EMPLOYEE')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<GeneratedResult | null>(null)
  const [copied, setCopied] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  // Escape closes; focus starts on the first field and returns to the opener on close.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    nameRef.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCloseRef.current() }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (opener && document.contains(opener)) opener.focus()
    }
  }, [])

  async function handleGenerate() {
    setError('')
    if (!name.trim()) { setError('Name is required'); return }
    if (!email.trim() || !email.includes('@')) { setError('Valid email is required'); return }
    setLoading(true)
    try {
      const res = await fetch('/api/admin/generate-user', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), email: email.trim().toLowerCase(), role }),
      })
      const json = await res.json() as { data: GeneratedResult | null; error: string | null }
      if (!res.ok || !json.data) { setError(json.error ?? 'Failed to generate user'); return }
      setResult(json.data)
      onGenerated()
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  async function handleCopy() {
    if (!result) return
    await navigator.clipboard.writeText(`Email: ${result.email}\nPassword: ${result.temporaryPassword}`)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="generate-user-title" className="bg-surface-raised border border-border-default rounded-card w-full max-w-md max-h-full overflow-y-auto p-6">
        <div className="flex items-center justify-between mb-6">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">Onboarding</p>
            <h2 id="generate-user-title" className="mt-0.5 font-sans text-lg font-semibold text-text-primary">Generate a new user</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="inline-flex h-10 w-10 -my-3 -mr-3 items-center justify-center text-text-muted hover:text-text-primary font-mono text-lg">×</button>
        </div>

        {!result ? (
          <div className="flex flex-col gap-4">
            <div>
              <label htmlFor="generate-user-name" className="font-mono text-xs text-text-muted uppercase tracking-widest block mb-1">Full Name *</label>
              <input id="generate-user-name" ref={nameRef} required autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} placeholder="Jane Smith" className="w-full h-10 bg-background-tertiary border border-border-default rounded-card px-3 font-mono text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent" />
            </div>
            <div>
              <label htmlFor="generate-user-email" className="font-mono text-xs text-text-muted uppercase tracking-widest block mb-1">Email Address *</label>
              <input id="generate-user-email" type="email" required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="jane@company.com" className="w-full h-10 bg-background-tertiary border border-border-default rounded-card px-3 font-mono text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent" />
            </div>
            <div role="radiogroup" aria-labelledby="generate-user-role-label">
              <p id="generate-user-role-label" className="font-mono text-xs text-text-muted uppercase tracking-widest block mb-2">Role *</p>
              <div className="flex gap-4">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="radio" name="role" value="EMPLOYEE" checked={role === 'EMPLOYEE'} onChange={() => setRole('EMPLOYEE')} className="accent-accent" />
                  <span className="font-mono text-xs text-text-secondary">EMPLOYEE</span>
                </label>
                {/* Only Super Admin can create Admin accounts */}
                {isSuperAdmin && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="radio" name="role" value="ADMIN" checked={role === 'ADMIN'} onChange={() => setRole('ADMIN')} className="accent-accent" />
                    <span className="font-mono text-xs text-text-secondary">ADMIN</span>
                  </label>
                )}
              </div>
              {!isSuperAdmin && (
                <p className="font-sans text-xs text-text-secondary mt-1">Only Super Admin can create Admin accounts.</p>
              )}
            </div>
            {error && <p role="alert" className="font-mono text-xs text-status-danger">{error}</p>}
            <button type="button" onClick={() => void handleGenerate()} disabled={loading} className="w-full h-10 bg-accent text-accent-on font-mono text-xs rounded-card hover:opacity-90 transition-opacity disabled:opacity-50 mt-2">
              {loading ? 'Generating...' : 'Generate Credentials'}
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-2">
              <Check className="h-5 w-5 text-accent-ink" aria-hidden="true" />
              <span className="font-mono text-sm text-text-primary">User Created Successfully!</span>
            </div>
            <div className="border-t border-border-default pt-4">
              <p className="font-mono text-xs text-text-muted mb-3">Share these credentials with the user:</p>
              <div className="bg-background-tertiary border border-border-default rounded-card p-3 font-mono text-xs space-y-1">
                <p><span className="text-text-muted">Email:</span> <span className="text-text-primary">{result.email}</span></p>
                <p><span className="text-text-muted">Password:</span> <span className="text-text-primary font-bold">{result.temporaryPassword}</span></p>
              </div>
              <button type="button" onClick={() => void handleCopy()} className="w-full h-9 max-lg:h-10 mt-3 inline-flex items-center justify-center gap-1.5 bg-background-tertiary border border-border-default rounded-card font-mono text-xs text-text-secondary hover:text-text-primary transition-colors">
                {copied ? '✓ Copied!' : <><Copy className="h-3.5 w-3.5" aria-hidden="true" />Copy All</>}
              </button>
              <p className="flex items-center gap-1.5 font-sans text-xs font-medium text-status-danger mt-3"><AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />This password will NOT be shown again. Copy it now.</p>
            </div>
            <button type="button" onClick={onClose} className="w-full h-10 bg-accent text-accent-on font-mono text-xs rounded-card hover:opacity-90 mt-2">Done</button>
          </div>
        )}
      </div>
    </div>
  )
}

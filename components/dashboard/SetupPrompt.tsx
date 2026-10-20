'use client'

/**
 * "Finish setting up" prompt shown on the dashboard after login.
 *
 * Soft nudge (never blocking, unlike the password gate): appears only while the
 * user still has something to do — connect Google — and is dismissible for the
 * session. Disappears on its own once done.
 */

import { useEffect, useLayoutEffect, useState } from 'react'
import { useAuthStore } from '@/store/authStore'
import type { ApiResponse } from '@/lib/types'

interface SetupStatus {
  google: { configured: boolean; connected: boolean }
  needsGoogle: boolean
  complete: boolean
}

const DISMISS_KEY = 'rf-setup-prompt-dismissed'
// Last known status, per user. The card sits at the top of the dashboard, so
// popping it in after the fetch pushed the whole page down (CLS). With the
// cached answer it renders on the first paint and the fetch only corrects it.
const CACHE_PREFIX = 'rf-setup-status:'

// useLayoutEffect warns during SSR; fall back to useEffect on the server.
const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

export default function SetupPrompt() {
  const [status, setStatus] = useState<SetupStatus | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const userId = useAuthStore((s) => s.user?.id ?? null)

  // Before first paint: restore the dismissed flag and the cached status.
  useIsoLayoutEffect(() => {
    try {
      if (sessionStorage.getItem(DISMISS_KEY) === '1') setDismissed(true)
      if (userId) {
        const cached = localStorage.getItem(CACHE_PREFIX + userId)
        if (cached) setStatus(JSON.parse(cached) as SetupStatus)
      }
    } catch { /* storage unavailable: just wait for the fetch */ }
  }, [userId])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch('/api/users/me/setup-status', { credentials: 'include' })
        const json = (await res.json()) as ApiResponse<SetupStatus>
        if (cancelled || !res.ok || !json.data) return
        setStatus(json.data)
        if (userId) {
          try { localStorage.setItem(CACHE_PREFIX + userId, JSON.stringify(json.data)) } catch { /* ignore */ }
        }
      } catch {
        /* silent — this is a non-critical nudge */
      }
    })()
    return () => { cancelled = true }
  }, [userId])

  if (dismissed || !status || !status.needsGoogle) return null

  function dismiss() {
    setDismissed(true)
    try { sessionStorage.setItem(DISMISS_KEY, '1') } catch { /* ignore */ }
  }

  return (
    <section className="bg-surface-raised border border-border-default rounded-2xl shadow-sm p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">Setup</p>
          <h2 className="mt-1 text-base font-semibold text-text-primary">Finish setting up</h2>
          <p className="text-sm text-text-secondary mt-1">
            Optional, but it makes Forgie far more useful for you. You can do this anytime from your profile.
          </p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          className="shrink-0 font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted hover:text-text-primary transition-colors min-h-10 -mt-2 -mr-2 px-2 inline-flex items-center"
        >
          Dismiss
        </button>
      </div>

      {status.needsGoogle && (
        <div className="mt-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 bg-surface-highlight border border-border-subtle rounded-xl px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-text-primary">Connect Google</p>
            <p className="text-xs text-text-secondary">
              Lets Forgie manage your Calendar, Gmail and Drive on your behalf.
            </p>
          </div>
          <a
            href="/api/auth/google/connect"
            className="shrink-0 inline-flex items-center min-h-10 px-4 rounded-lg font-mono text-[11px] uppercase tracking-[0.14em] bg-surface-raised border border-border-strong text-text-primary hover:border-accent hover:text-accent-ink transition-colors"
          >
            Connect
          </a>
        </div>
      )}
    </section>
  )
}

'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { useAuthStore } from '@/store/authStore'
import { useAuth } from '@/hooks/useAuth'
import { userCan } from '@/lib/permissions'
import GenerateUserModal from '@/components/onboarding/GenerateUserModal'
import PendingUserCard from '@/components/onboarding/PendingUserCard'

interface PendingUser {
  id: string; name: string; email: string; role: string
  createdAt: string; hasLoggedIn: boolean; lastSeenAt: string | null
}
interface ApprovedUser {
  id: string; name: string; email: string; role: string; createdAt: string
}

export default function OnboardingPage() {
  const router = useRouter()
  const { loading } = useAuth()
  const { user } = useAuthStore()

  const [showGenerate, setShowGenerate] = useState(false)
  const [pending, setPending] = useState<PendingUser[]>([])
  const [approved, setApproved] = useState<ApprovedUser[]>([])
  const [fetching, setFetching] = useState(true)
  const [fetchError, setFetchError] = useState(false)

  const fetchData = useCallback(async () => {
    setFetching(true)
    setFetchError(false)
    try {
      const [pendRes, approvedRes] = await Promise.all([
        fetch('/api/admin/onboarding/pending', { credentials: 'include' }),
        fetch('/api/users?approved=true&limit=10', { credentials: 'include' }),
      ])
      // 403 = viewer can generate users but not approve them; not an error.
      if (!pendRes.ok && pendRes.status !== 403) setFetchError(true)
      const pendJson = await pendRes.json() as { data: PendingUser[] | null }
      const approvedJson = await approvedRes.json() as { data: { items: ApprovedUser[] } | ApprovedUser[] | null }

      setPending(pendJson.data ?? [])
      if (approvedJson.data) {
        const list = Array.isArray(approvedJson.data) ? approvedJson.data : (approvedJson.data as { items: ApprovedUser[] }).items ?? []
        setApproved(list)
      }
    } catch {
      setFetchError(true)
    } finally {
      setFetching(false)
    }
  }, [])

  useEffect(() => {
    if (!loading) {
      if (!user) { router.push('/login'); return }
      // Page hosts both approvals (onboarding.approve) and user generation (members.manage).
      if (!userCan(user, 'onboarding.approve') && !userCan(user, 'members.manage')) { router.push('/dashboard'); return }
      void fetchData()
    }
  }, [loading, user, router, fetchData])

  if (loading || !user) return null

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="max-w-3xl mx-auto">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 mb-6">
          <div>
            <p className="type-meta text-accent-ink mb-1">ADMIN</p>
            <h1 className="type-h3">Onboarding</h1>
          </div>
          {/* Generating users needs members.manage (the API 403s without it). */}
          {userCan(user, 'members.manage') && (
            <button
              type="button"
              onClick={() => setShowGenerate(true)}
              aria-haspopup="dialog"
              className="h-9 max-lg:h-10 px-4 bg-accent text-accent-on font-mono text-xs rounded-card hover:opacity-90 transition-opacity"
            >
              + Generate User
            </button>
          )}
        </div>

        {fetchError && !fetching && (
          <div role="alert" className="mb-6 flex flex-wrap items-center justify-between gap-3 bg-surface-raised border border-status-danger/40 rounded-card px-4 py-3">
            <p className="font-sans text-sm text-text-primary">Couldn&apos;t load the onboarding queue. Check your connection and retry.</p>
            <button
              type="button"
              onClick={() => void fetchData()}
              className="h-9 max-lg:h-10 px-3 bg-background-tertiary border border-border-default rounded-card font-mono text-xs text-text-secondary hover:text-text-primary transition-colors"
            >
              Retry
            </button>
          </div>
        )}

        {/* Pending Approval: the one thing to act on here, so it carries the accent rule */}
        <section aria-labelledby="onboarding-pending-title" className="mb-6 bg-surface-raised border border-border-default border-l-[3px] border-l-accent rounded-card shadow-sm">
          <header className="flex items-end justify-between gap-3 px-4 sm:px-5 pt-4 pb-3 border-b border-border-default">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">Queue</p>
              <h2 id="onboarding-pending-title" className="mt-0.5 font-sans text-base font-semibold text-text-primary">Pending approval</h2>
            </div>
            {!fetching && (
              <span className="font-sans text-2xl font-semibold leading-none tabular-nums text-accent-ink" aria-label={`${pending.length} pending`}>
                {pending.length}
              </span>
            )}
          </header>
          {fetching ? (
            <div className="p-4 sm:p-5 space-y-3" aria-busy="true">
              {[1, 2].map((i) => (
                <div key={i} className="shimmer h-16 rounded-card" />
              ))}
            </div>
          ) : pending.length === 0 ? (
            <p className="px-4 sm:px-5 py-5 font-sans text-sm text-text-secondary">
              No one is waiting for approval. Users you generate here are approved straight away.
            </p>
          ) : (
            <ul className="divide-y divide-border-default">
              {pending.map((u) => (
                <li key={u.id}>
                  <PendingUserCard user={u} onAction={() => void fetchData()} />
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Recently Approved: supporting history */}
        <section aria-labelledby="onboarding-approved-title" className="bg-surface-raised border border-border-default rounded-card shadow-sm">
          <header className="px-4 sm:px-5 pt-4 pb-3 border-b border-border-default">
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">History</p>
            <h2 id="onboarding-approved-title" className="mt-0.5 font-sans text-base font-semibold text-text-primary">Recently approved</h2>
          </header>
          {fetching && approved.length === 0 ? (
            <div className="p-4 sm:p-5 space-y-3" aria-busy="true">
              {[1, 2, 3].map((i) => (
                <div key={i} className="shimmer h-10 rounded-card" />
              ))}
            </div>
          ) : approved.length === 0 ? (
            <p className="px-4 sm:px-5 py-5 font-sans text-sm text-text-secondary">No approved users yet. Approved and generated users will be listed here.</p>
          ) : (
            <ul className="divide-y divide-border-default">
              {approved.map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3">
                  <div className="min-w-0">
                    <p className="font-sans text-sm font-medium text-text-primary truncate">{u.name}</p>
                    <p className="font-sans text-xs text-text-secondary truncate">{u.email}</p>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] tracking-widest text-text-secondary uppercase border border-border-strong px-1.5 py-0.5">{u.role.replace('_', ' ')}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {showGenerate && (
        <GenerateUserModal
          onClose={() => setShowGenerate(false)}
          onGenerated={() => void fetchData()}
          isSuperAdmin={user.role === 'SUPER_ADMIN'}
        />
      )}
    </div>
  )
}

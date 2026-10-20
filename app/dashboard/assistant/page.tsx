'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

import { useAuth } from '@/hooks/useAuth'
import { userCan } from '@/lib/permissions'

interface Stats {
  totals: { conversations: number; messages: number; auditEntries: number }
  topUsers: Array<{
    userId: string
    name: string
    role: string
    messageCount: number
    inputTokens: number
    outputTokens: number
  }>
  byProvider: Array<{
    provider: string
    messageCount: number
    inputTokens: number
    outputTokens: number
  }>
  recentAudit: Array<{
    id: string
    userName: string
    action: string
    success: boolean
    error: string | null
    createdAt: string
  }>
}

export default function AssistantAdminPage() {
  const router = useRouter()
  const { user, loading } = useAuth()
  const [stats, setStats] = useState<Stats | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Gate to admins only
  useEffect(() => {
    if (!loading && user && !userCan(user, 'assistant.admin')) {
      router.replace('/dashboard')
    }
  }, [user, loading, router])

  // Load stats once authenticated
  useEffect(() => {
    if (loading || !user || !userCan(user, 'assistant.admin')) return
    void (async () => {
      try {
        const res = await fetch('/api/assistant/admin/stats', { credentials: 'include' })
        const json = (await res.json()) as { data?: Stats; error?: string }
        if (!res.ok || !json.data) {
          setError(json.error ?? 'Failed to load stats')
          return
        }
        setStats(json.data)
      } catch {
        setError('Network error')
      }
    })()
  }, [loading, user])

  if (loading || !user) return <PageShell><StatsSkeleton /></PageShell>
  if (!userCan(user, 'assistant.admin')) return null
  if (error) {
    return (
      <PageShell>
        <div role="alert" className="bg-surface-raised border border-status-danger/40 rounded-2xl p-5">
          <p className={LABEL}>Could not load</p>
          <p className="mt-1.5 text-sm text-text-primary">
            Usage stats did not load: {error}. Reload the page to try again.
          </p>
        </div>
      </PageShell>
    )
  }
  if (!stats) return <PageShell><StatsSkeleton /></PageShell>

  return (
    <PageShell>
      {/* Totals */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <StatCard label="Total conversations" value={stats.totals.conversations} />
        <StatCard label="Total messages" value={stats.totals.messages} />
        <StatCard label="AI-executed actions" value={stats.totals.auditEntries} />
      </div>

      {/* By provider */}
      <Section label="Last 7 days" title="Provider distribution">
        {stats.byProvider.length === 0 ? (
          <Empty>Messages per AI provider will appear here once people use Forgie.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className={TH_ROW}>
                <th className="px-5 py-2.5 font-medium">Provider</th>
                <th className="px-5 py-2.5 font-medium text-right">Messages</th>
                <th className="px-5 py-2.5 font-medium text-right">Input tokens</th>
                <th className="px-5 py-2.5 font-medium text-right">Output tokens</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {stats.byProvider.map((p) => (
                <tr key={p.provider}>
                  <td className="px-5 py-2.5 font-medium text-text-primary">{p.provider}</td>
                  <td className="px-5 py-2.5 text-right tabular-nums font-semibold text-text-primary">{p.messageCount.toLocaleString()}</td>
                  <td className="px-5 py-2.5 text-right tabular-nums text-text-secondary">
                    {p.inputTokens.toLocaleString()}
                  </td>
                  <td className="px-5 py-2.5 text-right tabular-nums text-text-secondary">
                    {p.outputTokens.toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      {/* Top users */}
      <Section label="Last 7 days" title="Top users">
        {stats.topUsers.length === 0 ? (
          <Empty>The people who use Forgie most in the last 7 days will appear here.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className={TH_ROW}>
                <th className="px-5 py-2.5 font-medium">User</th>
                <th className="px-5 py-2.5 font-medium">Role</th>
                <th className="px-5 py-2.5 font-medium text-right">Messages</th>
                <th className="px-5 py-2.5 font-medium text-right">Tokens (in + out)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {stats.topUsers.map((u) => (
                <tr key={u.userId}>
                  <td className="px-5 py-2.5 font-medium text-text-primary">{u.name}</td>
                  <td className="px-5 py-2.5 font-mono text-[11px] uppercase tracking-[0.12em] text-text-secondary">
                    {u.role.replace('_', ' ')}
                  </td>
                  <td className="px-5 py-2.5 text-right tabular-nums font-semibold text-text-primary">{u.messageCount.toLocaleString()}</td>
                  <td className="px-5 py-2.5 text-right tabular-nums text-text-secondary">
                    {(u.inputTokens + u.outputTokens).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      {/* Recent audit log */}
      <Section label="Audit log" title="Recent AI-executed actions">
        {stats.recentAudit.length === 0 ? (
          <Empty>
            Actions Forgie carries out after someone confirms them (tasks, emails, calendar events)
            will appear here.
          </Empty>
        ) : (
          <ul className="divide-y divide-border-default">
            {stats.recentAudit.map((a) => (
              <li key={a.id} className="px-5 py-3 flex items-start gap-3">
                <span
                  className={[
                    'shrink-0 w-2 h-2 rounded-full mt-1.5',
                    a.success ? 'bg-emerald-500' : 'bg-red-500',
                  ].join(' ')}
                  aria-hidden="true"
                />
                <div className="flex-1 min-w-0">
                  <p className="text-sm">
                    <span className="sr-only">{a.success ? 'Succeeded: ' : 'Failed: '}</span>
                    <span className="font-medium text-text-primary">{a.userName}</span>
                    <span className="text-text-secondary"> · {humanAction(a.action)}</span>
                  </p>
                  {a.error && (
                    <p className="text-xs text-red-600 dark:text-red-400 mt-0.5 line-clamp-2">{a.error}</p>
                  )}
                </div>
                <span className="shrink-0 text-xs text-text-muted font-mono tabular-nums">
                  {formatTime(a.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </PageShell>
  )
}

// ─── Atoms ───────────────────────────────────────────────────────────────────

const LABEL = 'font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted'
const TH_ROW = 'text-left font-mono text-[11px] uppercase tracking-[0.12em] text-text-secondary bg-surface-highlight border-b border-border-default'

// The heading renders in every state (loading, error, loaded) so the page always
// has its h1 and the stats arrive under it without moving it.
function PageShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="max-w-5xl mx-auto px-4 py-8">
      <div className="mb-8">
        <p className={LABEL}>Forgie</p>
        <h1 className="mt-1 text-2xl font-semibold text-text-primary">Usage dashboard</h1>
        <p className="text-sm text-text-secondary mt-1">
          Monitor AI assistant adoption, provider distribution, and recent
          actions executed on the team&apos;s behalf.
        </p>
      </div>
      {children}
    </div>
  )
}

function StatsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading usage stats">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        {[0, 1, 2].map((i) => (
          <div key={i} className="bg-surface-raised border border-border-default rounded-2xl p-5 h-[104px]">
            <div className="h-3 w-32 rounded bg-background-tertiary forge-shimmer" />
            <div className="mt-4 h-7 w-16 rounded bg-background-tertiary forge-shimmer" />
          </div>
        ))}
      </div>
      {[0, 1].map((i) => (
        <div key={i} className="bg-surface-raised border border-border-default rounded-2xl mb-6 h-[136px]" />
      ))}
    </div>
  )
}

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="bg-surface-raised border border-border-default rounded-2xl p-5">
      <p className={LABEL}>{label}</p>
      <p className="mt-2 text-3xl font-semibold text-text-primary tabular-nums">{value.toLocaleString()}</p>
    </div>
  )
}

function Section({ label, title, children }: { label: string; title: string; children: React.ReactNode }) {
  return (
    <section className="mb-6 bg-surface-raised border border-border-default rounded-2xl overflow-hidden">
      <div className="px-5 pt-4 pb-3 border-b border-border-default">
        <p className={LABEL}>{label}</p>
        <h2 className="mt-1 text-base font-semibold text-text-primary">{title}</h2>
      </div>
      <div className="overflow-x-auto">{children}</div>
    </section>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-5 py-4 text-sm text-text-secondary">{children}</p>
}

function humanAction(action: string): string {
  switch (action) {
    case 'create_task':
      return 'created a task'
    case 'create_ticket':
      return 'raised a ticket'
    case 'update_task_status':
      return 'updated a task status'
    case 'create_project':
      return 'created a project'
    case 'add_project_member':
      return 'added a member to a project'
    case 'set_project_lead':
      return 'changed a project lead'
    case 'gh_create_repo':
      return 'created a GitHub repo'
    case 'gh_create_issue':
      return 'filed a GitHub issue'
    case 'gcal_create_event':
      return 'created a calendar event'
    case 'gcal_cancel_event':
      return 'cancelled a calendar event'
    case 'gmail_send':
      return 'sent an email'
    case 'drive_create_folder':
      return 'created a Drive folder'
    case 'drive_create_doc':
      return 'created a Drive file'
    default:
      return action.replace(/_/g, ' ')
  }
}

function formatTime(iso: string): string {
  const then = new Date(iso).getTime()
  const now = Date.now()
  const diffMin = Math.floor((now - then) / 60000)
  if (diffMin < 1) return 'just now'
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

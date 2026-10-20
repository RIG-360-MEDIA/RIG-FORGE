'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import type { EmployeeDashboardData, AuthUser, ApiResponse } from '@/lib/types'
import DailyLogDraftCard from '@/components/assistant/DailyLogDraftCard'
import StandupCard from '@/components/assistant/StandupCard'
import SetupPrompt from '@/components/dashboard/SetupPrompt'
import DashboardSection, {
  GroupLabel,
  MetricTile,
  MetricTileSkeleton,
  SectionEmpty,
  sectionLinkClass,
} from '@/components/dashboard/DashboardSection'

interface EmployeeDashboardProps {
  user: AuthUser
}

function timeAgo(date: Date): string {
  const now = new Date()
  const diffMs = now.getTime() - new Date(date).getTime()
  const diffMins = Math.floor(diffMs / 60000)
  if (diffMins < 1) return 'just now'
  if (diffMins < 60) return `${diffMins}m ago`
  const diffHours = Math.floor(diffMins / 60)
  if (diffHours < 24) return `${diffHours}h ago`
  const diffDays = Math.floor(diffHours / 24)
  return `${diffDays}d ago`
}

function greeting(): string {
  const hour = new Date().getHours()
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
}

function formatDueDate(date: Date | null): string {
  if (!date) return 'No due date'
  return new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

// Status pills: neutral by default, the accent only for "in motion" states.
// Token-based so they hold in dark mode.
const PILL_ACTIVE = 'bg-accent/15 text-accent-ink border-transparent'
const PILL_NEUTRAL = 'bg-surface-highlight text-text-secondary border-border-default'
const PILL_DONE = 'bg-transparent text-text-muted border-border-default'
const STATUS_BADGE: Record<string, string> = {
  OPEN: PILL_NEUTRAL,
  TODO: PILL_NEUTRAL,
  ON_HOLD: PILL_NEUTRAL,
  ACCEPTED: PILL_ACTIVE,
  IN_PROGRESS: PILL_ACTIVE,
  ACTIVE: PILL_ACTIVE,
  COMPLETED: PILL_DONE,
  DONE: PILL_DONE,
  CANCELLED: PILL_DONE,
  COMPLETED_STATUS: PILL_DONE,
}

function StatusBadge({ status }: { status: string }) {
  const cls = STATUS_BADGE[status] ?? PILL_NEUTRAL
  return (
    <span className={`font-mono text-[11px] uppercase tracking-wide px-2 py-0.5 rounded-full border ${cls}`}>
      {status.replace('_', ' ')}
    </span>
  )
}

export default function EmployeeDashboard({ user }: EmployeeDashboardProps) {
  const [data, setData] = useState<EmployeeDashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchData = useCallback(async (): Promise<void> => {
    try {
      const res = await fetch('/api/dashboard/employee', { credentials: 'include' })
      const json = (await res.json()) as ApiResponse<EmployeeDashboardData>
      if (!res.ok || json.error) {
        setError(json.error ?? 'Failed to load dashboard')
        return
      }
      setData(json.data)
      setError(null)
    } catch {
      setError('Network error — could not load dashboard data')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void fetchData()
  }, [fetchData])

  const working = user.currentStatus === 'WORKING'
  const overdueCount = data?.myUpcomingTasks.filter(t => t.isOverdue).length ?? 0
  const leadCount = data?.myProjects.filter(p => p.isLead).length ?? 0

  return (
    <div className="min-h-screen bg-background-primary p-4 sm:p-6 md:p-8">
      <div className="max-w-5xl mx-auto space-y-6">

        {/* Page header: always first, on every screen size */}
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted mb-1">
              My workspace
            </p>
            <h1 className="text-2xl font-bold text-text-primary tracking-tight">
              {greeting()}, {user.name.split(' ')[0]}
            </h1>
          </div>
          <span
            className={`shrink-0 inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em] px-3 py-1.5 rounded-full border ${
              working ? 'bg-accent/15 text-accent-ink border-transparent' : 'bg-surface-raised text-text-secondary border-border-default'
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${working ? 'bg-accent' : 'bg-status-offline'}`} aria-hidden="true" />
            {working ? 'Working' : 'Not working'}
          </span>
        </div>

        <SetupPrompt />

        {/* Error state: what failed and what to do */}
        {error !== null && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 bg-surface-raised border border-border-default border-l-[3px] border-l-status-danger rounded-xl px-4 py-3"
          >
            <p className="text-sm text-text-primary">
              Could not load your dashboard.
              <span className="block text-xs text-text-secondary mt-0.5">{error}</span>
            </p>
            <button
              type="button"
              onClick={() => { void fetchData() }}
              className="font-mono text-[11px] uppercase tracking-[0.14em] border border-border-default rounded-lg px-3 min-h-10 text-text-primary hover:border-border-strong transition-colors"
            >
              Retry
            </button>
          </div>
        )}

        {loading && (
          <>
            <div>
              <div className="shimmer h-4 w-24 rounded mb-3" />
              <div className="grid grid-cols-3 gap-3 sm:gap-4">
                {[1, 2, 3].map(i => <MetricTileSkeleton key={i} />)}
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="shimmer h-56 rounded-2xl" />
              <div className="shimmer h-56 rounded-2xl" />
            </div>
          </>
        )}

        {data !== null && (
          <section>
            <GroupLabel>At a glance</GroupLabel>
            <div className="grid grid-cols-3 gap-3 sm:gap-4">
              <MetricTile
                label="Tasks"
                value={data.myOpenTasksCount}
                hint={overdueCount > 0 ? `open · ${overdueCount}${overdueCount >= 5 ? '+' : ''} overdue` : 'open'}
              />
              <MetricTile
                label="Projects"
                value={data.myProjectsCount}
                hint={leadCount > 0 ? `lead on ${leadCount}` : 'assigned'}
                href="/dashboard/projects"
              />
              <MetricTile label="Tickets" value={data.myOpenTicketsCount} hint="open" href="/dashboard/tickets" />
            </div>
          </section>
        )}

        {/* Forgie auto-generated cards (render nothing until they have content) */}
        <StandupCard />
        <DailyLogDraftCard />

        {data !== null && (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
              <DashboardSection label="Work" title="My projects" count={data.myProjects.length}>
                {data.myProjects.length === 0 ? (
                  <SectionEmpty>You are not on any project yet. Projects appear here once an admin adds you.</SectionEmpty>
                ) : (
                  <ul className="divide-y divide-border-subtle">
                    {data.myProjects.map(project => (
                      <li key={project.id}>
                        <Link
                          href={`/dashboard/projects/${project.id}`}
                          className="flex items-center justify-between gap-3 hover:bg-surface-highlight rounded-xl -mx-2 px-2 py-2.5 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 min-w-0">
                              <p className="text-sm font-medium text-text-primary truncate">
                                {project.name}
                              </p>
                              {project.isLead && (
                                <span className="font-mono text-[11px] uppercase tracking-wide px-1.5 py-0.5 rounded border border-border-default text-text-secondary shrink-0">
                                  Lead
                                </span>
                              )}
                            </div>
                            <div className="mt-1">
                              <StatusBadge status={project.status} />
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-lg font-semibold leading-none tabular-nums text-text-primary">
                              {project.myTaskCount}
                            </p>
                            <p className="mt-1 font-mono text-[11px] uppercase tracking-wide text-text-muted">
                              {project.myTaskCount === 1 ? 'task' : 'tasks'}
                            </p>
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </DashboardSection>

              <DashboardSection label="Next up" title="My upcoming tasks" count={data.myUpcomingTasks.length}>
                {data.myUpcomingTasks.length === 0 ? (
                  <SectionEmpty>No upcoming tasks. Tasks assigned to you show up here with their due dates.</SectionEmpty>
                ) : (
                  <ul className="divide-y divide-border-subtle">
                    {data.myUpcomingTasks.map(task => (
                      <li key={task.id}>
                        <Link
                          href={`/dashboard/projects/${task.projectId}`}
                          className="block hover:bg-surface-highlight rounded-xl -mx-2 px-2 py-2.5 transition-colors"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-medium text-text-primary truncate flex-1">
                              {task.title}
                            </p>
                            <span
                              className={`text-xs tabular-nums shrink-0 ${task.isOverdue ? 'font-semibold text-red-700 dark:text-red-400' : 'text-text-secondary'}`}
                            >
                              {task.isOverdue ? `Overdue · ${formatDueDate(task.dueDate)}` : formatDueDate(task.dueDate)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 mt-1 min-w-0">
                            <StatusBadge status={task.status} />
                            <span className="text-xs text-text-secondary truncate">{task.projectName}</span>
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </DashboardSection>
            </div>

            <DashboardSection
              label="Support"
              title="My recent tickets"
              count={data.myRecentTickets.length}
              action={
                <Link href="/dashboard/tickets" className={sectionLinkClass}>
                  All tickets <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              }
            >
              {data.myRecentTickets.length === 0 ? (
                <SectionEmpty>You have not raised any tickets. Raise one from Tickets when you need help.</SectionEmpty>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {data.myRecentTickets.map(ticket => (
                    <Link
                      key={ticket.id}
                      href={`/dashboard/tickets/${ticket.id}`}
                      className="block bg-surface-highlight hover:border-border-strong rounded-xl border border-border-subtle px-4 py-3 transition-colors"
                    >
                      <p className="text-sm font-medium text-text-primary truncate mb-1">
                        {ticket.title}
                      </p>
                      <p className="text-xs text-text-secondary truncate mb-2">{ticket.projectName}</p>
                      <div className="flex items-center justify-between gap-2">
                        <StatusBadge status={ticket.status} />
                        <span className="text-xs text-text-muted tabular-nums">{timeAgo(ticket.createdAt)}</span>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </DashboardSection>
          </>
        )}
      </div>
    </div>
  )
}

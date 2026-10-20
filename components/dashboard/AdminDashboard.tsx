'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import Link from 'next/link'
import { ArrowRight, ChevronRight } from 'lucide-react'
import type { AdminDashboardData, AuthUser, ApiResponse } from '@/lib/types'
import MemberSlideOver from '@/components/people/MemberSlideOver'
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

interface AdminDashboardProps {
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

function getInitials(name: string): string {
  return name
    .split(' ')
    .map(n => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

// Avatar with an initials fallback, so a dead image URL never shows the
// browser's broken-image glyph plus alt text spilling out of the circle.
function MemberAvatar({ name, avatarUrl }: { name: string; avatarUrl: string | null }) {
  const [failed, setFailed] = useState(false)
  if (avatarUrl && !failed) {
    return (
      <img
        src={avatarUrl}
        alt=""
        onError={() => setFailed(true)}
        className="w-9 h-9 rounded-full object-cover"
      />
    )
  }
  return (
    <div className="w-9 h-9 rounded-full bg-surface-mid flex items-center justify-center text-xs font-semibold text-text-secondary">
      {getInitials(name)}
    </div>
  )
}

function DataSkeleton() {
  return (
    <>
      <div>
        <div className="shimmer h-4 w-24 rounded mb-3" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
          {[1, 2, 3, 4].map(i => <MetricTileSkeleton key={i} />)}
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        <div className="shimmer rounded-2xl h-72 lg:col-span-3" />
        <div className="shimmer rounded-2xl h-72 lg:col-span-2" />
      </div>
    </>
  )
}

export default function AdminDashboard({ user }: AdminDashboardProps) {
  const [data, setData] = useState<AdminDashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null)
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const fetchData = useCallback(async (): Promise<void> => {
    try {
      const res = await fetch('/api/dashboard/admin', { credentials: 'include' })
      const json = (await res.json()) as ApiResponse<AdminDashboardData>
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
    intervalRef.current = setInterval(() => { void fetchData() }, 60000)
    return () => {
      if (intervalRef.current !== null) clearInterval(intervalRef.current)
    }
  }, [fetchData])

  const notLoggedIn = data?.pendingOnboarding.filter(u => !u.hasLoggedIn).length ?? 0

  return (
    <div className="min-h-screen bg-background-primary p-4 sm:p-6 md:p-8">
      <div className="max-w-7xl mx-auto space-y-6">

        {/* Page header: always first, on every screen size */}
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted mb-1">
            Admin overview
          </p>
          <h1 className="text-2xl font-bold text-text-primary tracking-tight">
            Dashboard
          </h1>
        </div>

        <SetupPrompt />

        {/* Error state: what failed and what to do */}
        {error !== null && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 bg-surface-raised border border-border-default border-l-[3px] border-l-status-danger rounded-xl px-4 py-3"
          >
            <p className="text-sm text-text-primary">
              {data ? 'Could not refresh the dashboard. Showing the last loaded numbers.' : 'Could not load the dashboard.'}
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

        {loading && <DataSkeleton />}

        {data !== null && (
          <section>
            <GroupLabel>At a glance</GroupLabel>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
              <MetricTile
                label="Members"
                value={data.memberStats.total}
                hint={`${data.memberStats.notWorking} not working`}
                href="/dashboard/people"
              />
              <MetricTile
                label="Working now"
                value={data.memberStats.working}
                hint={`of ${plural(data.memberStats.total, 'member')}`}
                href="/dashboard/people?status=WORKING"
                live={data.memberStats.working > 0}
              />
              <MetricTile
                label="Open tickets"
                value={data.openTicketsCount}
                hint={data.openTicketsCount === 0 ? 'All clear' : 'Not yet resolved'}
                href="/dashboard/tickets"
              />
              <MetricTile
                label="Onboarding"
                value={data.pendingOnboarding.length}
                hint={
                  data.pendingOnboarding.length === 0
                    ? 'No one waiting'
                    : notLoggedIn > 0
                      ? `${notLoggedIn} not logged in yet`
                      : 'Awaiting approval'
                }
                href="/dashboard/onboarding"
              />
            </div>
          </section>
        )}

        {/* Forgie auto-generated cards (render nothing until they have content) */}
        <StandupCard />
        <DailyLogDraftCard />

        {data !== null && (
          <>
            {/* Row: Who's Working + Onboarding Queue */}
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-5 items-start">
              <DashboardSection
                className="lg:col-span-3"
                label="Presence"
                title="Who's working"
                count={data.workingMembers.length}
                action={
                  <Link href="/dashboard/people" className={sectionLinkClass}>
                    People <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                }
              >
                {data.workingMembers.length === 0 ? (
                  <SectionEmpty>No one is working right now. Members show up here when they start their day.</SectionEmpty>
                ) : (
                  <ul className="divide-y divide-border-subtle">
                    {data.workingMembers.map(member => (
                      <li key={member.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedMemberId(member.id)}
                          className="w-[calc(100%+1rem)] -mx-2 flex items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-surface-highlight transition-colors text-left group"
                        >
                          <div className="relative shrink-0">
                            <MemberAvatar name={member.name} avatarUrl={member.avatarUrl} />
                            <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-accent border-2 border-surface-raised" aria-hidden="true" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-text-primary truncate">{member.name}</p>
                            <p className="text-xs text-text-secondary truncate">
                              {member.primaryProject ?? 'No project'}
                            </p>
                          </div>
                          <ChevronRight className="h-4 w-4 shrink-0 text-text-muted group-hover:text-text-primary transition-colors" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </DashboardSection>

              <DashboardSection
                className="lg:col-span-2"
                label="Approvals"
                title="Onboarding queue"
                count={data.pendingOnboarding.length}
                action={
                  <Link href="/dashboard/onboarding" className={sectionLinkClass}>
                    Manage <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                }
              >
                {data.pendingOnboarding.length === 0 ? (
                  <SectionEmpty>No one is waiting for approval. New sign-ups appear here.</SectionEmpty>
                ) : (
                  <>
                    <ul className="divide-y divide-border-subtle">
                      {data.pendingOnboarding.slice(0, 5).map(u => (
                        <li key={u.id} className="py-2.5 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-medium text-text-primary truncate">{u.name}</p>
                            <span className="font-mono text-[11px] uppercase tracking-wide px-2 py-0.5 rounded-full border border-border-default text-text-secondary shrink-0">
                              {u.role}
                            </span>
                          </div>
                          <p className="text-xs text-text-secondary truncate">{u.email}</p>
                          <div className="flex items-center gap-2 text-xs">
                            <span className="text-text-muted">Joined {timeAgo(u.createdAt)}</span>
                            <span className="inline-flex items-center gap-1.5 text-text-secondary">
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${u.hasLoggedIn ? 'bg-accent' : 'bg-status-offline'}`}
                                aria-hidden="true"
                              />
                              {u.hasLoggedIn ? 'Has logged in' : 'Not logged in yet'}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                    {data.pendingOnboarding.length > 5 && (
                      <Link href="/dashboard/onboarding" className={`${sectionLinkClass} mt-3`}>
                        View all ({data.pendingOnboarding.length}) <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    )}
                  </>
                )}
              </DashboardSection>
            </div>

            {/* Row: Active Projects + Open Tickets */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
              <DashboardSection
                label="Work"
                title="Active projects"
                count={data.activeProjects.length}
                action={
                  <Link href="/dashboard/projects" className={sectionLinkClass}>
                    All projects <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                }
              >
                {data.activeProjects.length === 0 ? (
                  <SectionEmpty>No active projects. Projects appear here once they are created and marked active.</SectionEmpty>
                ) : (
                  <ul className="divide-y divide-border-subtle">
                    {data.activeProjects.slice(0, 5).map(project => (
                      <li key={project.id}>
                        <Link
                          href={`/dashboard/projects/${project.id}`}
                          className="flex items-center justify-between gap-3 hover:bg-surface-highlight rounded-xl -mx-2 px-2 py-2.5 transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-text-primary truncate">
                              {project.name}
                            </p>
                            <p className="text-xs text-text-secondary truncate">
                              Lead: {project.leadName ?? 'Unassigned'} · {plural(project.memberCount, 'member')}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className={`text-lg font-semibold leading-none tabular-nums ${project.openTaskCount > 0 ? 'text-accent-ink' : 'text-text-muted'}`}>
                              {project.openTaskCount}
                            </p>
                            <p className="mt-1 font-mono text-[11px] uppercase tracking-wide text-text-muted">
                              {project.openTaskCount === 1 ? 'open task' : 'open tasks'}
                            </p>
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </DashboardSection>

              <DashboardSection
                label="Support"
                title="Open tickets"
                count={data.openTicketsCount}
                action={
                  <Link href="/dashboard/tickets" className={sectionLinkClass}>
                    View all <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                }
              >
                {data.recentOpenTickets.length === 0 ? (
                  <SectionEmpty>No open tickets. Tickets raised by the team appear here until they are resolved.</SectionEmpty>
                ) : (
                  <ul className="divide-y divide-border-subtle">
                    {data.recentOpenTickets.map(ticket => (
                      <li key={ticket.id}>
                        <Link
                          href={`/dashboard/tickets/${ticket.id}`}
                          className="flex items-start justify-between gap-3 hover:bg-surface-highlight rounded-xl -mx-2 px-2 py-2.5 transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-text-primary truncate">
                              {ticket.title}
                            </p>
                            <p className="text-xs text-text-secondary truncate">
                              {ticket.raisedByName} · {ticket.projectName}
                            </p>
                          </div>
                          <span className="text-xs text-text-muted tabular-nums shrink-0 mt-0.5">
                            {timeAgo(ticket.createdAt)}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </DashboardSection>
            </div>
          </>
        )}
      </div>

      {/* Member slide-over panel */}
      <MemberSlideOver
        memberId={selectedMemberId}
        isAdmin
        onClose={() => setSelectedMemberId(null)}
      />
    </div>
  )
}

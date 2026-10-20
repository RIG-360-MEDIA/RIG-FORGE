'use client'

import { useEffect, useId, useState, useRef } from 'react'
import { CheckSquare, NotebookPen, RefreshCw } from 'lucide-react'
import { useRouter, useParams } from 'next/navigation'
import Link from 'next/link'

import { useAuth } from '@/hooks/useAuth'
import { userCan } from '@/lib/permissions'
import { WeeklyReportEmployeeCard } from '@/components/reports/WeeklyReportEmployeeCard'
import {
  DetailHeading,
  DetailsToggle,
  EmptyNote,
  Metric,
  ProgressBar,
  SectionHeader,
  SummaryCard,
  Tag,
  formatRole,
  monoLabel,
} from '@/components/reports/ReportParts'
import type {
  WeeklyReportSnapshot,
  WeeklyReportSummary,
  WeeklyReportProjectSnapshot,
  ProjectReportSnapshot,
  ProjectReportProjectEntry,
  EmployeeReportSnapshot,
  EmployeeReportEntry,
} from '@/lib/types'

// ─── Types ────────────────────────────────────────────────────────────────────

type SortMode = 'activity' | 'tasks' | 'name'

type AnySnapshot = WeeklyReportSnapshot | ProjectReportSnapshot | EmployeeReportSnapshot

interface ReportFull extends WeeklyReportSummary {
  snapshot: AnySnapshot
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmt(date: Date | string) {
  return new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}
function fmtShort(date: Date | string) {
  return new Date(date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}
function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function ReportDetailPage() {
  const router    = useRouter()
  const params    = useParams()
  const weekId    = params.weekId as string
  const { user, loading } = useAuth()

  const [report,     setReport]     = useState<ReportFull | null>(null)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [sortMode,   setSortMode]   = useState<SortMode>('activity')
  const printRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!loading && user && !userCan(user, 'reports.view')) router.replace('/dashboard')
  }, [user, loading, router])

  useEffect(() => {
    if (!loading && user && userCan(user, 'reports.view') && weekId) {
      fetch(`/api/reports/${weekId}`)
        .then((r) => r.json())
        .then((body) => {
          if (body.error) setFetchError(body.error)
          else setReport(body.data as ReportFull)
        })
        .catch(() => setFetchError('Network error loading report'))
    }
  }, [loading, user, weekId])

  function handlePrint() {
    window.print()
  }

  // ── Loading / Error states ──────────────────────────────────────────────────
  if (loading || !user) return <Spinner />
  if (!userCan(user, 'reports.view')) return null
  if (fetchError) return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      <BackLink />
      <h1 className="text-2xl font-semibold text-text-primary mt-4 mb-3">Report unavailable</h1>
      <div role="alert" className="p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
        <p>{fetchError}</p>
        <p className="mt-1">Go back to Reports and open it again, or generate a new one.</p>
      </div>
    </div>
  )
  if (!report) return <ReportSkeleton />

  const type = report.reportType ?? 'WEEKLY'

  return (
    <>
      {/* ── Print-only styles ───────────────────────────────────────────────── */}
      {/* position: fixed printed only the first page; the scroll containers
          around the report clipped the rest. Unclip every ancestor of the
          report and let it flow from the top of the first page instead. */}
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          html, body, :has(#report-printable) { height: auto !important; max-height: none !important; overflow: visible !important; position: static !important; transform: none !important; }
          #report-printable, #report-printable * { visibility: visible !important; }
          #report-printable { position: absolute; top: 0; left: 0; width: 100%; background: white; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          .no-print { display: none !important; }
          @page { margin: 16mm; }
        }
      `}</style>

      <div className="max-w-5xl mx-auto px-4 py-8">
        {/* ── Toolbar ─────────────────────────────────────────────────────── */}
        <div className="flex items-center justify-between gap-3 mb-6 no-print">
          <BackLink />
          <button
            type="button"
            onClick={handlePrint}
            className="flex items-center gap-2 px-4 py-2 max-lg:min-h-10 bg-accent text-accent-on text-sm font-semibold rounded-lg hover:bg-accent-hover active:bg-accent-pressed transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round"
                d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
            </svg>
            Export as PDF
          </button>
        </div>

        {/* ── Printable content ────────────────────────────────────────────── */}
        <div id="report-printable" ref={printRef}>
          {type === 'PROJECT'  && <ProjectReport  report={report} snapshot={report.snapshot as ProjectReportSnapshot}  />}
          {type === 'EMPLOYEE' && <EmployeeReport report={report} snapshot={report.snapshot as EmployeeReportSnapshot} sortMode={sortMode} setSortMode={setSortMode} />}
          {type === 'WEEKLY'   && <WeeklyReport   report={report} snapshot={report.snapshot as WeeklyReportSnapshot}   sortMode={sortMode} setSortMode={setSortMode} />}
        </div>
      </div>
    </>
  )
}

// ─── Shared report header ─────────────────────────────────────────────────────

function ReportHeader({ kind, range, report }: { kind: string; range: string; report: ReportFull }) {
  return (
    <header className="mb-8">
      <p className={`${monoLabel} text-accent-ink`}>{kind}</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight text-text-primary">{range}</h1>
      <p className="mt-2 text-sm text-text-secondary">
        Generated <span className="tabular-nums">{fmt(report.generatedAt)}</span>
      </p>
      {report.label && (
        <p className="mt-1 text-sm text-text-secondary max-w-3xl break-words">{report.label}</p>
      )}
    </header>
  )
}

function SortSelect({ sortMode, setSortMode }: { sortMode: SortMode; setSortMode: (m: SortMode) => void }) {
  return (
    <div className="flex items-center gap-2 no-print">
      <label htmlFor="report-sort" className="text-sm text-text-secondary">Sort by</label>
      <select
        id="report-sort"
        value={sortMode}
        onChange={(e) => setSortMode(e.target.value as SortMode)}
        className="text-sm text-text-primary border border-border-default rounded-md px-3 py-1.5 max-lg:min-h-10 bg-surface-raised focus:outline-none focus:ring-2 focus:ring-accent"
      >
        <option value="activity">Activity</option>
        <option value="tasks">Tasks done</option>
        <option value="name">Name</option>
      </select>
    </div>
  )
}

// ─── PROJECT REPORT ───────────────────────────────────────────────────────────

function ProjectReport({ report, snapshot }: { report: ReportFull; snapshot: ProjectReportSnapshot }) {
  const totalTasks     = snapshot.projects.reduce((s, p) => s + p.tasks.total,           0)
  const totalDone      = snapshot.projects.reduce((s, p) => s + p.tasks.completed,        0)
  const totalInRange   = snapshot.projects.reduce((s, p) => s + p.tasks.completedInRange, 0)
  const totalOverdue   = snapshot.projects.reduce((s, p) => s + p.tasks.overdue,          0)
  const totalTickets   = snapshot.projects.reduce((s, p) => s + p.ticketsInRange,         0)

  return (
    <div className="space-y-10">
      <ReportHeader kind="Project report" range={`${fmt(snapshot.dateFrom)} – ${fmt(snapshot.dateTo)}`} report={report} />

      <section className="-mt-2">
        <SectionHeader label="Summary" title={`Across ${plural(snapshot.projects.length, 'project')}`} />
        <SummaryCard
          stats={[
            { label: 'Total tasks',    value: totalTasks },
            { label: 'Completed',      value: totalDone },
            { label: 'Done in range',  value: totalInRange },
            { label: 'Overdue',        value: totalOverdue, alert: totalOverdue > 0 },
            { label: 'Tickets raised', value: totalTickets },
          ]}
        />
      </section>

      <section>
        <SectionHeader label="Projects" title="Project progress" count={snapshot.projects.length} />
        <div className="flex flex-col gap-4">
          {snapshot.projects.map((p) => (
            <ProjectCard key={p.projectId} project={p} />
          ))}
          {snapshot.projects.length === 0 && <EmptyNote>No projects matched this report&apos;s filters.</EmptyNote>}
        </div>
      </section>
    </div>
  )
}

function statusTone(status: string): 'active' | 'neutral' {
  return status === 'ACTIVE' ? 'active' : 'neutral'
}

function ProjectCard({ project: p }: { project: ProjectReportProjectEntry }) {
  const pct = p.tasks.total > 0 ? Math.round((p.tasks.completed / p.tasks.total) * 100) : 0
  const toDo = Math.max(0, p.tasks.total - p.tasks.completed - p.tasks.inProgress)
  return (
    <article className="bg-surface-raised border border-border-default rounded-xl shadow-sm p-5 print:break-inside-avoid">
      {/* Title row */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="break-words text-base font-semibold text-text-primary">{p.name}</h3>
          <p className="mt-0.5 text-sm text-text-secondary">
            Lead: {p.leadName ?? '—'} · {plural(p.memberCount, 'member')}
            {p.ticketsInRange > 0 && <> · {plural(p.ticketsInRange, 'ticket')} raised</>}
          </p>
        </div>
        <Tag tone={statusTone(p.status)}>{p.status.replace(/_/g, ' ')}</Tag>
      </div>

      {/* Numbers */}
      <div className="mt-4 grid grid-cols-3 sm:grid-cols-5 gap-x-4 gap-y-3">
        <Metric value={`${p.tasks.completed}/${p.tasks.total}`} label="tasks done" />
        <Metric value={p.tasks.inProgress} label="in progress" />
        <Metric value={toDo} label="to do" />
        <Metric value={p.tasks.completedInRange} label="done in range" />
        <Metric value={p.tasks.overdue} label="overdue" alert={p.tasks.overdue > 0} />
      </div>

      <div className="mt-4">
        <ProgressBar pct={pct} label={`${p.name}: ${pct}% of tasks done`} />
      </div>

      {/* Member breakdown: supporting detail on a quieter surface */}
      {p.members.length > 0 && (
        <div className="mt-5 rounded-lg bg-surface-highlight border border-border-subtle overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Member contributions for {p.name}</caption>
            <thead>
              <tr className="border-b border-border-default">
                <th scope="col" className={`text-left px-3 py-2 font-normal ${monoLabel}`}>Member</th>
                <th scope="col" className={`text-right px-3 py-2 w-24 font-normal ${monoLabel}`}>Done</th>
                <th scope="col" className={`text-right px-3 py-2 w-32 font-normal whitespace-nowrap ${monoLabel}`}>In progress</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {p.members.map((m) => (
                <tr key={m.userId}>
                  <td className="px-3 py-2 text-text-primary">{m.name}</td>
                  <td className="px-3 py-2 text-right tabular-nums font-medium text-text-primary">{m.tasksCompleted}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-text-secondary">{m.tasksInProgress}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </article>
  )
}

// ─── EMPLOYEE REPORT ──────────────────────────────────────────────────────────

function EmployeeReport({
  report,
  snapshot,
  sortMode,
  setSortMode,
}: {
  report: ReportFull
  snapshot: EmployeeReportSnapshot
  sortMode: SortMode
  setSortMode: (m: SortMode) => void
}) {
  const sorted = [...snapshot.employees].sort((a, b) => {
    if (sortMode === 'activity') return b.daysActive - a.daysActive
    if (sortMode === 'tasks')    return b.tasksCompleted.length - a.tasksCompleted.length
    return a.name.localeCompare(b.name)
  })

  const totalActive = snapshot.employees.reduce((s, e) => s + e.daysActive, 0)
  const totalDone   = snapshot.employees.reduce((s, e) => s + e.tasksCompleted.length, 0)
  const totalRaised = snapshot.employees.reduce((s, e) => s + e.ticketsRaised,  0)
  const totalOverdue = snapshot.employees.reduce((s, e) => s + e.overdueTasksCount, 0)

  return (
    <div className="space-y-10">
      <ReportHeader kind="Employee report" range={`${fmt(snapshot.dateFrom)} – ${fmt(snapshot.dateTo)}`} report={report} />

      <section className="-mt-2">
        <SectionHeader label="Summary" title={`Across ${plural(snapshot.employees.length, 'person', 'people')}`} />
        <SummaryCard
          stats={[
            { label: 'Days active',     value: totalActive },
            { label: 'Tasks completed', value: totalDone },
            { label: 'Overdue',         value: totalOverdue, alert: totalOverdue > 0 },
            { label: 'Tickets raised',  value: totalRaised },
          ]}
        />
      </section>

      <section>
        <SectionHeader
          label="People"
          title="Employee activity"
          count={sorted.length}
          action={sorted.length > 1 ? <SortSelect sortMode={sortMode} setSortMode={setSortMode} /> : undefined}
        />
        <div className="flex flex-col gap-4">
          {sorted.map((emp) => <EmployeeCard key={emp.userId} employee={emp} />)}
          {sorted.length === 0 && <EmptyNote>No people matched this report&apos;s filters.</EmptyNote>}
        </div>
      </section>
    </div>
  )
}

function EmployeeCard({ employee: e }: { employee: EmployeeReportEntry }) {
  const [expanded, setExpanded] = useState(false)
  const detailsId = useId()
  const hasDetails = e.tasksCompleted.length > 0 || e.tasksInProgress.length > 0 || e.dailyLogs.length > 0

  return (
    <article className="bg-surface-raised border border-border-default rounded-xl shadow-sm overflow-hidden">
      <div className="px-5 py-4 print:break-inside-avoid">
        {/* Who */}
        <div className="min-w-0">
          <h3 className="break-words text-base font-semibold text-text-primary">{e.name}</h3>
          <p className="mt-0.5 text-sm text-text-secondary [overflow-wrap:anywhere]">
            {e.email} · {formatRole(e.role)}
          </p>
        </div>

        {/* Numbers */}
        <div className="mt-4 grid grid-cols-3 sm:grid-cols-6 gap-x-4 gap-y-3">
          <Metric value={e.daysActive} label="days active" />
          <Metric value={e.tasksCompleted.length} label="tasks done" />
          <Metric value={e.tasksInProgress.length} label="in progress" />
          <Metric value={e.overdueTasksCount} label="overdue" alert={e.overdueTasksCount > 0} />
          <Metric value={e.ticketsRaised} label="tickets raised" />
          <Metric value={e.ticketsHelped} label="tickets helped" />
        </div>

        {/* Project contributions */}
        {e.projects.length > 0 && (
          <div className="mt-4">
            <p className={`${monoLabel} mb-1.5`}>Projects</p>
            <ul className="flex flex-wrap gap-1.5">
              {e.projects.map((pr) => (
                <li key={pr.id} className="text-xs px-2 py-1 rounded-md bg-surface-highlight border border-border-subtle text-text-secondary">
                  {pr.name} <span className="font-semibold tabular-nums text-text-primary">{pr.tasksCompleted}</span> done
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Expand/collapse */}
      {hasDetails && (
        <>
          <DetailsToggle expanded={expanded} onToggle={() => setExpanded((v) => !v)} controls={detailsId} />

          {/* Always rendered so the PDF export carries the details; hidden on screen until opened. */}
          <div id={detailsId} className={`px-5 py-4 border-t border-border-default bg-surface-highlight space-y-5 ${expanded ? '' : 'hidden print:block'}`}>
            {e.tasksCompleted.length > 0 && (
              <div>
                <DetailHeading><CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />Completed tasks</DetailHeading>
                <ul className="space-y-1.5">
                  {e.tasksCompleted.map((t) => (
                    <li key={t.id} className="text-sm text-text-primary">
                      <span className="font-medium">{t.title}</span>
                      <span className="text-text-secondary text-[13px]">
                        {' '}· {t.projectName} · <span className="tabular-nums">{new Date(t.completedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {e.tasksInProgress.length > 0 && (
              <div>
                <DetailHeading><RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />In progress</DetailHeading>
                <ul className="space-y-1.5">
                  {e.tasksInProgress.map((t) => (
                    <li key={t.id} className="text-sm text-text-primary">
                      <span className="font-medium">{t.title}</span>
                      <span className="text-text-secondary text-[13px]"> · {t.projectName}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {e.dailyLogs.length > 0 && (
              <div>
                <DetailHeading><NotebookPen className="h-3.5 w-3.5" aria-hidden="true" />Daily logs</DetailHeading>
                <div className="space-y-3">
                  {e.dailyLogs.map((log) => (
                    <div key={log.date} className="text-sm border-l-2 border-border-strong pl-3">
                      <p className="text-xs font-semibold text-text-secondary tabular-nums mb-0.5">
                        {new Date(log.date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
                      </p>
                      <p className="text-text-primary whitespace-pre-wrap">{log.workSummary}</p>
                      {log.notes && <p className="text-text-secondary text-[13px] mt-0.5">{log.notes}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </article>
  )
}

// ─── WEEKLY REPORT (legacy) ───────────────────────────────────────────────────

function WeeklyReport({
  report,
  snapshot,
  sortMode,
  setSortMode,
}: {
  report: ReportFull
  snapshot: WeeklyReportSnapshot
  sortMode: SortMode
  setSortMode: (m: SortMode) => void
}) {
  const { companyStats } = snapshot
  const projects = snapshot.projects ?? []
  const activeProjects = projects.filter((p) => p.status === 'ACTIVE')
  const otherProjects  = projects.filter((p) => p.status !== 'ACTIVE')

  const sortedEmployees = [...snapshot.employees].sort((a, b) => {
    if (sortMode === 'activity') return b.daysActive - a.daysActive
    if (sortMode === 'tasks')    return b.tasksCompleted.length - a.tasksCompleted.length
    return a.name.localeCompare(b.name)
  })

  return (
    <div className="space-y-10">
      <ReportHeader kind="Weekly report" range={`${fmtShort(report.weekStart)} – ${fmtShort(report.weekEnd)}`} report={{ ...report, label: null }} />

      <section className="-mt-2">
        <SectionHeader label="Summary" title="Company-wide this week" />
        <SummaryCard
          stats={[
            { label: 'Employees',        value: companyStats.totalEmployees },
            { label: 'Active projects',  value: companyStats.activeProjects ?? activeProjects.length },
            { label: 'Days active',      value: companyStats.totalDaysActive },
            { label: 'Tasks done',       value: companyStats.totalTasksCompleted },
            { label: 'Tickets raised',   value: companyStats.totalTicketsRaised },
            { label: 'Tickets resolved', value: companyStats.totalTicketsResolved },
          ]}
        />
      </section>

      {projects.length > 0 && (
        <section>
          <SectionHeader label="Projects" title="Project progress" count={projects.length} />
          {activeProjects.length > 0 && (
            <>
              <p className={`${monoLabel} mb-2`}>Active <span className="tabular-nums">({activeProjects.length})</span></p>
              <div className="flex flex-col gap-3 mb-6">
                {activeProjects.map((p) => <WeeklyProjectRow key={p.projectId} project={p} />)}
              </div>
            </>
          )}
          {otherProjects.length > 0 && (
            <>
              <p className={`${monoLabel} mb-2`}>Other <span className="tabular-nums">({otherProjects.length})</span></p>
              <div className="flex flex-col gap-3">
                {otherProjects.map((p) => <WeeklyProjectRow key={p.projectId} project={p} />)}
              </div>
            </>
          )}
        </section>
      )}

      <section>
        <SectionHeader
          label="People"
          title="Employee activity"
          count={sortedEmployees.length}
          action={sortedEmployees.length > 1 ? <SortSelect sortMode={sortMode} setSortMode={setSortMode} /> : undefined}
        />
        <div className="flex flex-col gap-4">
          {sortedEmployees.map((emp) => (
            <WeeklyReportEmployeeCard key={emp.userId} employee={emp} weekStart={snapshot.weekStart ?? String(report.weekStart)} />
          ))}
          {sortedEmployees.length === 0 && <EmptyNote>This report has no employees.</EmptyNote>}
        </div>
      </section>
    </div>
  )
}

function WeeklyProjectRow({ project: p }: { project: WeeklyReportProjectSnapshot }) {
  const pct = p.tasksTotal > 0 ? Math.round((p.tasksCompleted / p.tasksTotal) * 100) : 0
  const toDo = Math.max(0, p.tasksTotal - p.tasksCompleted - p.tasksInProgress)
  return (
    <article className="bg-surface-raised border border-border-default rounded-xl shadow-sm px-5 py-4 print:break-inside-avoid">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 mb-3">
        <div className="min-w-0">
          <h3 className="break-words font-semibold text-text-primary">{p.name}</h3>
          <p className="text-sm text-text-secondary mt-0.5">
            Lead: {p.leadName ?? '—'} · {plural(p.memberCount, 'member')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {p.completedThisWeek > 0 && <Tag tone="active">+{p.completedThisWeek} this week</Tag>}
          <Tag tone={statusTone(p.status)}>{p.status.replace(/_/g, ' ')}</Tag>
        </div>
      </div>
      <ProgressBar pct={pct} label={`${p.name}: ${pct}% of tasks done`} />
      <p className="mt-2 text-sm text-text-secondary tabular-nums">
        <span className="font-semibold text-text-primary">{p.tasksCompleted}/{p.tasksTotal}</span> done
        {' · '}{p.tasksInProgress} in progress
        {' · '}{toDo} to do
        {p.tasksOverdue > 0 && <> · <span className="font-semibold text-red-600">{p.tasksOverdue} overdue</span></>}
      </p>
    </article>
  )
}

// ─── Shared atoms ─────────────────────────────────────────────────────────────

function BackLink() {
  return (
    <Link href="/dashboard/reports" className="text-text-secondary hover:text-text-primary text-sm font-medium inline-flex items-center gap-1 max-lg:min-h-10 transition-colors">
      <span aria-hidden="true">←</span> Back to Reports
    </Link>
  )
}

function Spinner() {
  return (
    <div className="flex items-center justify-center min-h-screen">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-accent-ink" />
    </div>
  )
}

/** Same footprint as a loaded report (toolbar, header, summary, two cards) so nothing jumps. */
function ReportSkeleton() {
  const bar = 'rounded bg-surface-mid animate-pulse'
  return (
    <div className="max-w-5xl mx-auto px-4 py-8" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading report…</span>
      <div className="flex items-center justify-between gap-3 mb-6">
        <BackLink />
        <div className={`${bar} h-9 w-36 rounded-lg`} />
      </div>
      <div className="mb-8 space-y-3">
        <div className={`${bar} h-3 w-28`} />
        <div className={`${bar} h-8 w-72 max-w-full`} />
        <div className={`${bar} h-4 w-48`} />
      </div>
      <div className="mb-10 h-[104px] rounded-xl border border-border-default bg-surface-raised" />
      <div className="space-y-4">
        <div className="h-40 rounded-xl border border-border-default bg-surface-raised" />
        <div className="h-40 rounded-xl border border-border-default bg-surface-raised" />
      </div>
    </div>
  )
}

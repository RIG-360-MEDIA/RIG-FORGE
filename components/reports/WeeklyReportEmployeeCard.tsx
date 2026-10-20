'use client'

import { useId, useState } from 'react'

import type { WeeklyReportEmployeeSnapshot } from '@/lib/types'
import { DetailHeading, DetailsToggle, Metric, Tag, formatRole, monoLabel } from '@/components/reports/ReportParts'

const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const

interface WeeklyReportEmployeeCardProps {
  employee: WeeklyReportEmployeeSnapshot
  defaultExpanded?: boolean
  /** The report's week start (ISO). When given, the activity dots use this week. */
  weekStart?: string
}

function formatDateLabel(isoDate: string): string {
  return new Date(isoDate).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  })
}

function formatDateShort(isoDate: string | null): string {
  if (!isoDate) return '—'
  return new Date(isoDate).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })
}

/**
 * Returns ISO date strings for Mon–Sun of the week containing the given weekStart.
 * weekStart is expected to be an ISO date like "2025-04-07".
 */
function getWeekDates(weekStartIso: string): string[] {
  const start = new Date(weekStartIso)
  return WEEK_DAYS.map((_, i) => {
    const d = new Date(start)
    d.setDate(start.getDate() + i)
    return d.toISOString().split('T')[0]
  })
}

function ActivityDot({ active, size }: { active: boolean; size: 'sm' | 'md' }) {
  const dim = size === 'sm' ? 'w-3 h-3' : 'w-4 h-4'
  return (
    <span
      className={`block ${dim} rounded-full ${
        active ? 'bg-accent-ink' : 'bg-surface-highlight border border-border-strong'
      }`}
    />
  )
}

export function WeeklyReportEmployeeCard({
  employee,
  defaultExpanded = false,
  weekStart,
}: WeeklyReportEmployeeCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const detailsId = useId()

  const now = new Date()
  const activeSet = new Set(employee.activeDays)

  // Prefer the report's own week; otherwise derive it from activeDays or fall back to last week
  const weekStartGuess =
    weekStart
      ? weekStart.split('T')[0]
      : employee.activeDays.length > 0
        ? employee.activeDays.reduce((a, b) => (a < b ? a : b))
        : new Date(
            now.getTime() - ((now.getDay() === 0 ? 6 : now.getDay() - 1) + 7) * 86400000,
          )
            .toISOString()
            .split('T')[0]

  // Find Monday of that week
  const guessDate = new Date(weekStartGuess)
  const dayIdx = guessDate.getDay()
  const diffToMonday = dayIdx === 0 ? -6 : 1 - dayIdx
  const monday = new Date(guessDate)
  monday.setDate(guessDate.getDate() + diffToMonday)
  const mondayIso = monday.toISOString().split('T')[0]

  const weekDates = getWeekDates(mondayIso)
  const activeWeekdays = weekDates
    .map((date, i) => (activeSet.has(date) ? WEEK_DAYS[i] : null))
    .filter((d): d is (typeof WEEK_DAYS)[number] => d !== null)
  const activityLabel = activeWeekdays.length > 0
    ? `Active on ${activeWeekdays.join(', ')}`
    : 'No active days this week'

  return (
    <article className="border border-border-default rounded-xl bg-surface-raised shadow-sm overflow-hidden">
      {/* ── Always visible ─────────────────────────────────────────────────── */}
      <div className="px-5 py-4 print:break-inside-avoid">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          {/* Name + role */}
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h3 className="font-semibold text-text-primary truncate" title={employee.name}>{employee.name}</h3>
              <Tag>{formatRole(employee.role)}</Tag>
            </div>
            <p className="mt-0.5 text-sm text-text-secondary truncate">{employee.email}</p>
          </div>

          {/* Activity dots (Mon–Fri) */}
          <div className="flex items-center gap-2.5">
            <span className="text-sm text-text-secondary">
              <span className="font-semibold tabular-nums text-text-primary">{employee.daysActive}/5</span> days
            </span>
            <div className="flex gap-1" role="img" aria-label={activityLabel}>
              {weekDates.slice(0, 5).map((date, i) => (
                <span key={date} title={WEEK_DAYS[i]}>
                  <ActivityDot active={activeSet.has(date)} size="sm" />
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Numbers */}
        <div className="mt-4 grid grid-cols-3 sm:grid-cols-5 gap-x-4 gap-y-3">
          <Metric value={employee.tasksCompleted.length} label="tasks done" />
          <Metric value={employee.tasksInProgress.length} label="in progress" />
          <Metric value={employee.overdueTasksCount} label="overdue" alert={employee.overdueTasksCount > 0} />
          <Metric value={employee.ticketsRaised} label="tickets raised" />
          <Metric value={employee.ticketsHelped} label="tickets helped" />
        </div>
      </div>

      <DetailsToggle expanded={expanded} onToggle={() => setExpanded((prev) => !prev)} controls={detailsId} />

      {/* ── Details: always rendered so the PDF export carries them; hidden on screen until opened ── */}
      <div
        id={detailsId}
        className={`border-t border-border-default px-5 py-4 space-y-6 bg-surface-highlight ${expanded ? '' : 'hidden print:block'}`}
      >
        {/* Activity dots Mon–Sun with labels */}
        <div>
          <DetailHeading>Activity</DetailHeading>
          <div className="flex gap-4" role="img" aria-label={activityLabel}>
            {weekDates.map((date, i) => (
              <div key={date} className="flex flex-col items-center gap-1">
                <span className="text-xs text-text-secondary">{WEEK_DAYS[i]}</span>
                <ActivityDot active={activeSet.has(date)} size="md" />
              </div>
            ))}
          </div>
        </div>

        {/* Tasks Completed */}
        <div className="overflow-x-auto">
          <DetailHeading>Tasks completed this week</DetailHeading>
          {employee.tasksCompleted.length === 0 ? (
            <p className="text-sm text-text-secondary">No tasks completed this week.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left border-b border-border-default">
                  <th scope="col" className={`pb-1 pr-3 font-normal ${monoLabel}`}>Title</th>
                  <th scope="col" className={`pb-1 pr-3 font-normal ${monoLabel}`}>Project</th>
                  <th scope="col" className={`pb-1 font-normal ${monoLabel}`}>Completed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {employee.tasksCompleted.map((task) => (
                  <tr key={task.id}>
                    <td className="py-1.5 pr-3 text-text-primary">{task.title}</td>
                    <td className="py-1.5 pr-3 text-text-secondary">{task.projectName}</td>
                    <td className="py-1.5 text-text-secondary tabular-nums whitespace-nowrap">{formatDateShort(task.completedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Tasks In Progress */}
        <div className="overflow-x-auto">
          <DetailHeading>Tasks in progress</DetailHeading>
          {employee.tasksInProgress.length === 0 ? (
            <p className="text-sm text-text-secondary">Nothing in progress.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left border-b border-border-default">
                  <th scope="col" className={`pb-1 pr-3 font-normal ${monoLabel}`}>Title</th>
                  <th scope="col" className={`pb-1 pr-3 font-normal ${monoLabel}`}>Project</th>
                  <th scope="col" className={`pb-1 font-normal whitespace-nowrap ${monoLabel}`}>Due date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {employee.tasksInProgress.map((task) => {
                  const isOverdue =
                    task.dueDate !== null && new Date(task.dueDate) < new Date()
                  return (
                    <tr key={task.id}>
                      <td className="py-1.5 pr-3 text-text-primary">{task.title}</td>
                      <td className="py-1.5 pr-3 text-text-secondary">{task.projectName}</td>
                      <td className="py-1.5 whitespace-nowrap">
                        <span className={`tabular-nums ${isOverdue ? 'text-red-600 font-semibold' : 'text-text-secondary'}`}>
                          {formatDateShort(task.dueDate)}
                        </span>
                        {isOverdue && <span className="ml-2"><Tag tone="alert">Overdue</Tag></span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Daily Logs */}
        <div>
          <DetailHeading>Daily logs</DetailHeading>
          {employee.dailyLogs.length === 0 ? (
            <p className="text-sm text-text-secondary">No daily logs this week.</p>
          ) : (
            <div className="space-y-4">
              {employee.dailyLogs.map((log) => (
                <div key={log.date} className="border-l-2 border-border-strong pl-3">
                  <p className="text-sm font-semibold text-text-primary">{formatDateLabel(log.date)}</p>
                  <p className="text-sm text-text-primary mt-1 whitespace-pre-wrap">{log.workSummary}</p>
                  {log.notes && (
                    <p className="text-[13px] text-text-secondary mt-0.5">{log.notes}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </article>
  )
}

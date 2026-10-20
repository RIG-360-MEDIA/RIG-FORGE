import { CalendarClock, Flag, XCircle, AlertTriangle } from 'lucide-react'

// One set of project state markers for the list, the header and the tabs, so a
// status or priority reads the same everywhere. Colour sits on a shape (dot /
// flag / tint), the words stay in primary ink: status-warning / status-danger
// as text measured 2.1:1 and 2.9:1 on these grounds.

const STATUS_DOT: Record<string, string> = {
  ACTIVE: 'bg-status-success',
  ON_HOLD: 'bg-status-warning',
  COMPLETED: 'bg-text-secondary',
  ARCHIVED: 'bg-status-offline',
  CANCELLED: 'bg-status-danger',
}

export function StatusPill({ status, className = '' }: { status: string; className?: string }) {
  const dot = STATUS_DOT[status] ?? 'bg-status-offline'
  const muted = status === 'ARCHIVED' || status === 'COMPLETED'
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-surface-raised px-2.5 py-0.5 font-mono text-[11px] uppercase tracking-wider whitespace-nowrap ${muted ? 'text-text-secondary' : 'text-text-primary'} ${className}`}
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} aria-hidden="true" />
      {status.replace(/_/g, ' ')}
    </span>
  )
}

const PRIORITY_FLAG: Record<string, string> = {
  CRITICAL: 'text-status-danger fill-status-danger',
  HIGH: 'text-status-warning fill-status-warning',
  MEDIUM: 'text-text-secondary',
  LOW: 'text-text-muted',
}

export function PriorityTag({ priority, className = '' }: { priority: string; className?: string }) {
  const flag = PRIORITY_FLAG[priority] ?? 'text-text-muted'
  const strong = priority === 'CRITICAL' || priority === 'HIGH'
  return (
    <span
      className={`inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-wider whitespace-nowrap ${strong ? 'font-semibold text-text-primary' : 'text-text-secondary'} ${className}`}
    >
      <Flag className={`h-3.5 w-3.5 shrink-0 ${flag}`} aria-hidden="true" />
      <span className="sr-only">Priority:</span>
      {priority}
    </span>
  )
}

export type DueState = 'none' | 'overdue' | 'soon' | 'later' | 'done'

export function dueState(date: Date | string | null, done = false): DueState {
  if (!date) return 'none'
  if (done) return 'done'
  const d = new Date(date as string)
  const diffDays = Math.floor((d.getTime() - Date.now()) / 86_400_000)
  if (diffDays < 0) return 'overdue'
  if (diffDays <= 7) return 'soon'
  return 'later'
}

export function formatShortDate(date: Date | string): string {
  return new Date(date as string).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

/**
 * Due date with its state. Overdue gets a red tint + icon and the word
 * "Overdue", due-within-a-week gets the warning icon; the date itself is always
 * primary ink and tabular.
 */
export function DueDate({
  date,
  done = false,
  emptyLabel = 'No deadline',
  compact = false,
  className = '',
}: {
  date: Date | string | null
  done?: boolean
  emptyLabel?: string
  /** Narrow columns: keep the tint and icon, say "Overdue" to screen readers only. */
  compact?: boolean
  className?: string
}) {
  const state = dueState(date, done)
  if (state === 'none' || !date) {
    return <span className={`font-mono text-xs text-text-muted ${className}`}>{emptyLabel}</span>
  }
  const text = formatShortDate(date)
  if (state === 'overdue') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded border border-status-danger/40 bg-status-danger/10 px-2 py-0.5 font-mono text-xs tabular-nums text-text-primary whitespace-nowrap ${className}`}
      >
        <XCircle className="h-3.5 w-3.5 shrink-0 text-status-danger" aria-hidden="true" />
        <span className={compact ? 'sr-only' : 'font-semibold'}>Overdue</span>
        {!compact && <span aria-hidden="true">·</span>}
        {text}
      </span>
    )
  }
  if (state === 'soon') {
    return (
      <span className={`inline-flex items-center gap-1.5 font-mono text-xs tabular-nums text-text-primary whitespace-nowrap ${className}`}>
        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-status-warning" aria-hidden="true" />
        <span className="sr-only">Due soon:</span>
        {text}
      </span>
    )
  }
  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-xs tabular-nums text-text-primary whitespace-nowrap ${className}`}>
      <CalendarClock className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />
      {text}
    </span>
  )
}

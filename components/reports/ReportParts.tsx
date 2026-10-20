import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

/**
 * Building blocks shared by the report pages, so every report reads the same:
 * a labelled header per section (small mono label above a real title), one
 * summary card with large tabular figures, and compact per-entity metrics.
 */

export const monoLabel = 'font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted'

export function SectionHeader({
  label,
  title,
  count,
  action,
}: {
  label: string
  title: string
  count?: number
  action?: ReactNode
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3 pb-3 mb-4 border-b border-border-default print:break-after-avoid">
      <div className="min-w-0">
        <p className={monoLabel}>{label}</p>
        <h2 className="mt-1 text-[17px] font-semibold text-text-primary flex items-baseline gap-2">
          {title}
          {count !== undefined && (
            <span className="font-mono text-xs font-medium tabular-nums text-text-secondary">{count}</span>
          )}
        </h2>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </header>
  )
}

export interface SummaryStat {
  label: string
  value: number | string
  /** Marks a count that needs attention (e.g. overdue > 0). */
  alert?: boolean
}

/** The report's headline numbers: one raised card, hairline-divided cells, big tabular figures. */
export function SummaryCard({ stats }: { stats: SummaryStat[] }) {
  // An odd last cell in the 2-column phone layout spans the row, so no empty hairline box shows.
  const cols =
    stats.length >= 6 ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6'
    : stats.length === 5 ? 'grid-cols-2 sm:grid-cols-5 max-sm:[&>div:last-child]:col-span-2'
    : stats.length === 4 ? 'grid-cols-2 sm:grid-cols-4'
    : 'grid-cols-3'
  return (
    <div className="bg-surface-raised border border-border-default border-l-[3px] border-l-accent rounded-xl shadow-sm overflow-hidden print:break-inside-avoid">
      <dl className={`grid ${cols} gap-px bg-border-default`}>
        {stats.map((s) => (
          <div key={s.label} className="bg-surface-raised px-4 py-4 sm:px-5">
            <dt className={monoLabel}>{s.label}</dt>
            <dd
              className={`mt-1.5 text-3xl font-semibold leading-none tabular-nums ${
                s.alert ? 'text-red-600' : 'text-text-primary'
              }`}
            >
              {s.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/** One number + its label, for the per-person / per-project rows. */
export function Metric({ value, label, alert }: { value: number | string; label: string; alert?: boolean }) {
  return (
    <div className="min-w-0">
      <p className={`text-lg font-semibold leading-tight tabular-nums ${alert ? 'text-red-600' : 'text-text-primary'}`}>
        {value}
      </p>
      <p className="text-xs text-text-secondary">{label}</p>
    </div>
  )
}

/** Small uppercase status / role tag. Active states use the accent; everything else stays neutral. */
export function Tag({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'active' | 'alert' }) {
  const toneClass =
    tone === 'active' ? 'bg-accent/15 text-accent-ink'
    : tone === 'alert' ? 'bg-red-50 text-red-700'
    : 'bg-surface-highlight text-text-secondary border border-border-subtle'
  return (
    <span className={`inline-flex items-center shrink-0 font-mono text-[11px] uppercase tracking-wider px-1.5 py-0.5 rounded ${toneClass}`}>
      {children}
    </span>
  )
}

/** Progress track: accent-ink fill on a highlight track, value text beside it. */
export function ProgressBar({ pct, label }: { pct: number; label: string }) {
  return (
    <div className="flex items-center gap-3">
      <div
        className="flex-1 h-2 rounded-full bg-surface-highlight border border-border-subtle overflow-hidden"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <div className="h-full rounded-full bg-accent-ink" style={{ width: `${pct}%` }} />
      </div>
      <span className="shrink-0 text-sm font-semibold tabular-nums text-text-primary">{pct}%</span>
    </div>
  )
}

/** Heading inside an expanded details panel. */
export function DetailHeading({ children }: { children: ReactNode }) {
  return <h4 className={`${monoLabel} mb-2 flex items-center gap-1.5`}>{children}</h4>
}

export function EmptyNote({ children }: { children: ReactNode }) {
  return (
    <p className="text-sm text-text-secondary bg-surface-raised border border-dashed border-border-default rounded-xl px-5 py-6 text-center">
      {children}
    </p>
  )
}

export function formatRole(role: string) {
  return role.replace(/_/g, ' ')
}

/** Full-width "Show details" bar under a card. Hidden in print (details print expanded). */
export function DetailsToggle({ expanded, onToggle, controls }: { expanded: boolean; onToggle: () => void; controls: string }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      aria-controls={controls}
      className="w-full text-left px-5 py-2.5 max-lg:min-h-11 border-t border-border-default text-xs font-semibold text-text-secondary hover:text-text-primary hover:bg-surface-highlight transition-colors no-print flex items-center justify-between"
    >
      <span>{expanded ? 'Hide details' : 'Show details'}</span>
      <ChevronDown className={`h-4 w-4 transition-transform duration-150 ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
    </button>
  )
}

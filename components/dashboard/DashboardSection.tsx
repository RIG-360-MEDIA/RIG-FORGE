import type { ReactNode } from 'react'
import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'

/**
 * One dashboard section: a raised card with a hairline border and a labelled
 * header (small mono label above a real title, optional count and action),
 * so each block on the dashboard reads as its own thing.
 */
export default function DashboardSection({
  label,
  title,
  count,
  action,
  className = '',
  children,
}: {
  label: string
  title: string
  count?: number
  action?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <section className={`bg-surface-raised border border-border-default rounded-2xl shadow-sm p-5 ${className}`}>
      <header className="flex items-end justify-between gap-3 pb-3 mb-3 border-b border-border-subtle">
        <div className="min-w-0">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">{label}</p>
          <h2 className="mt-1 text-base font-semibold text-text-primary flex items-baseline gap-2">
            {title}
            {count !== undefined && (
              <span className="font-mono text-xs font-medium tabular-nums text-text-secondary">{count}</span>
            )}
          </h2>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </header>
      {children}
    </section>
  )
}

/** "Manage", "View all" and similar header links: accent-ink, roomy tap target on touch. */
export const sectionLinkClass =
  'inline-flex items-center gap-1 text-xs font-medium text-accent-ink hover:underline underline-offset-4 max-lg:min-h-10 max-lg:-my-2'

/** Small mono heading for a group that has no card of its own (the metric row). */
export function GroupLabel({ children }: { children: ReactNode }) {
  return (
    <h2 className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted mb-3">{children}</h2>
  )
}

/**
 * A metric tile: mono label, a big tabular number, an optional one-line hint
 * from real data. `live` adds the lime state dot (used for "working now").
 */
export function MetricTile({
  label,
  value,
  hint,
  href,
  live = false,
}: {
  label: string
  value: number
  hint?: string
  href?: string
  live?: boolean
}) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">{label}</p>
        {href && (
          <ArrowUpRight
            className="h-4 w-4 shrink-0 text-text-muted group-hover:text-text-primary transition-colors"
            aria-hidden="true"
          />
        )}
      </div>
      <p className="mt-3 flex items-center gap-2 text-3xl sm:text-4xl font-semibold leading-none tabular-nums text-text-primary">
        {live && <span className="h-2.5 w-2.5 rounded-full bg-accent shrink-0" aria-hidden="true" />}
        {value}
      </p>
      <p className="mt-2 text-xs text-text-secondary truncate min-h-4">{hint ?? ''}</p>
    </>
  )
  const cls =
    'block bg-surface-raised border border-border-default rounded-2xl shadow-sm p-4 sm:p-5'
  if (href) {
    return (
      <Link href={href} className={`group ${cls} hover:border-border-strong transition-colors`}>
        {body}
      </Link>
    )
  }
  return <div className={cls}>{body}</div>
}

/** Skeleton matching MetricTile's height, so the swap does not jump. */
export function MetricTileSkeleton() {
  return <div className="shimmer rounded-2xl h-[117px] sm:h-[135px]" />
}

/** Empty state: one sentence saying what will appear and how. */
export function SectionEmpty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-text-secondary py-6 text-center">{children}</p>
}

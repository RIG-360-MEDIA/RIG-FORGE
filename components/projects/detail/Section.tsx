import type { ReactNode } from 'react'

/**
 * A labelled section of the project page: small mono eyebrow, a real title, an
 * optional action on the right, then the body on a raised card. Every block on
 * the detail page uses this so the parts read as separate things.
 */
export default function Section({
  eyebrow,
  title,
  titleId,
  count,
  action,
  children,
  className = '',
  bodyClassName = 'px-4 sm:px-5 py-4',
}: {
  eyebrow: string
  title: ReactNode
  titleId?: string
  count?: number
  action?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
}) {
  return (
    <section
      aria-labelledby={titleId}
      className={`bg-surface-raised border border-border-default rounded-card shadow-sm min-w-0 ${className}`}
    >
      <header className="flex items-end justify-between gap-3 px-4 sm:px-5 pt-4 pb-3 border-b border-border-default">
        <div className="min-w-0">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">{eyebrow}</p>
          <h2 id={titleId} className="mt-0.5 flex items-center gap-2 text-[16px] font-semibold leading-tight text-text-primary">
            {title}
            {count !== undefined && (
              <span className="rounded-full bg-background-secondary px-2 py-0.5 font-mono text-[11px] font-normal tabular-nums text-text-secondary">
                {count}
              </span>
            )}
          </h2>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </header>
      <div className={bodyClassName}>{children}</div>
    </section>
  )
}

/** Small bordered text button used for section actions (EDIT, ADD MEMBER...). */
export const sectionActionClass =
  'inline-flex items-center gap-1.5 rounded border border-border-default px-2.5 h-8 max-lg:h-10 font-mono text-[11px] uppercase tracking-wider text-text-secondary hover:text-text-primary hover:border-border-strong transition-colors duration-150'

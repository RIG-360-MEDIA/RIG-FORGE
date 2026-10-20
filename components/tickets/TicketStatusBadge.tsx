interface TicketStatusBadgeProps { status: string }

const CONFIG: Record<string, { label: string; className: string }> = {
  OPEN:      { label: 'OPEN',      className: 'text-amber-700 dark:text-yellow-400 border-yellow-400/30 bg-yellow-400/10' },
  ACCEPTED:  { label: 'ACCEPTED',  className: 'text-blue-700 dark:text-blue-400 border-blue-400/30 bg-blue-400/10' },
  COMPLETED: { label: 'COMPLETED', className: 'text-accent-ink border-accent/40 bg-accent/10' },
  CANCELLED: { label: 'CANCELLED', className: 'text-text-muted border-border-default bg-background-tertiary' },
}

export default function TicketStatusBadge({ status }: TicketStatusBadgeProps) {
  const cfg = CONFIG[status] ?? CONFIG.OPEN
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded border font-mono text-[11px] tracking-[0.12em] whitespace-nowrap ${cfg.className}`}>
      {cfg.label}
    </span>
  )
}

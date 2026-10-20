'use client'

import { useRouter } from 'next/navigation'
import { Folder, MessageSquare, Star } from 'lucide-react'
import TicketStatusBadge from './TicketStatusBadge'

interface TicketCardProps {
  ticket: {
    id: string; title: string; description: string; status: string
    projectName: string; raisedByName: string; raisedById: string
    helperName: string | null; helperId?: string | null; createdAt: string
    commentCount?: number; hasResponse?: boolean
  }
  currentUserId: string
}

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

export default function TicketCard({ ticket, currentUserId }: TicketCardProps) {
  const router = useRouter()
  const isOwn = ticket.raisedById === currentUserId
  const isAssignedToMe = ticket.helperId != null && ticket.helperId === currentUserId && !isOwn

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`Open ticket: ${ticket.title}`}
      onClick={() => router.push(`/dashboard/tickets/${ticket.id}`)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); router.push(`/dashboard/tickets/${ticket.id}`) } }}
      className="bg-surface-raised border border-border-default rounded-card p-4 sm:px-5 cursor-pointer hover:border-border-strong hover:bg-surface-highlight transition-colors"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-[15px] font-semibold leading-snug text-text-primary truncate">{ticket.title}</p>
          <p className="text-[13px] leading-relaxed text-text-secondary mt-1 line-clamp-2 break-words">{ticket.description}</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2.5 font-mono text-xs text-text-muted">
            <span>{isOwn ? 'Your ticket' : `by ${ticket.raisedByName}`}</span>
            {isAssignedToMe && (
              <span className="inline-flex items-center gap-1 text-accent-ink font-semibold">
                <Star className="w-3 h-3" aria-hidden="true" /> Assigned to you
              </span>
            )}
            <span className="inline-flex items-center gap-1 min-w-0 max-w-full">
              <Folder className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{ticket.projectName}</span>
            </span>
            <span className="tabular-nums">{timeAgo(ticket.createdAt)}</span>
            {ticket.helperName && (
              <span className="text-text-secondary">Helper: {ticket.helperName}</span>
            )}
            {ticket.commentCount !== undefined && ticket.commentCount > 0 && (
              <span className="inline-flex items-center gap-1 text-accent-ink tabular-nums">
                <MessageSquare className="w-3 h-3" aria-hidden="true" />
                {ticket.commentCount} {ticket.commentCount === 1 ? 'reply' : 'replies'}
              </span>
            )}
            {ticket.hasResponse && !ticket.helperName && (ticket.commentCount ?? 0) === 0 && (
              <span className="text-accent-ink">Responded</span>
            )}
          </div>
        </div>
        <div className="shrink-0">
          <TicketStatusBadge status={ticket.status} />
        </div>
      </div>
    </div>
  )
}

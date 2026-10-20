'use client'

import { useState } from 'react'

import Avatar from '@/components/ui/Avatar'
import type { ProjectDetail } from '@/lib/types'

type Member = ProjectDetail['members'][number]

interface MemberRowProps {
  projectId: string
  member: Member
  isAdmin: boolean
  currentUserId?: string
  onMemberClick?: (userId: string) => void
  onUpdateContribution: (userId: string, contribution: number) => void
  onRemoveMember: (userId: string) => void
}

function formatJoined(d: Date): string {
  return new Date(d as unknown as string).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

const smallBtn =
  'inline-flex items-center rounded border px-2.5 h-8 max-lg:h-10 font-mono text-[11px] uppercase tracking-wider transition-colors duration-150'

export default function MemberRow({
  projectId: _projectId,
  member,
  isAdmin,
  currentUserId,
  onMemberClick,
  onRemoveMember,
}: Omit<MemberRowProps, 'onUpdateContribution'> & { onUpdateContribution?: (userId: string, contribution: number) => void }) {
  const [removeConfirm, setRemoveConfirm] = useState(false)

  const isOwnRow = member.userId === currentUserId
  // Admin can open any profile; employees only their own
  const canOpen = (isAdmin || isOwnRow) && !!onMemberClick
  const working = member.currentStatus === 'WORKING'

  // Spans only: this block can sit inside a <button>.
  const identity = (
    <>
      <span className="relative shrink-0">
        <Avatar name={member.name} avatarUrl={member.avatarUrl} size="md" />
        <span
          className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-surface-raised ${working ? 'bg-status-success' : 'bg-status-offline'}`}
          aria-hidden="true"
        />
      </span>
      <span className="block min-w-0">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[15px] font-medium text-text-primary truncate">{member.name}</span>
          {member.isLead && (
            <span className="rounded border border-accent bg-accent/15 px-1.5 py-px font-mono text-[11px] uppercase tracking-wider text-text-primary">Lead</span>
          )}
          {isOwnRow && (
            <span className="rounded bg-background-secondary px-1.5 py-px font-mono text-[11px] uppercase tracking-wider text-text-secondary">You</span>
          )}
        </span>
        <span className="mt-0.5 block text-[13px] text-text-secondary">
          <span className="font-mono text-[11px] uppercase tracking-wider">{member.role.replace(/_/g, ' ')}</span>
          <span aria-hidden="true"> · </span>
          Joined {formatJoined(member.joinedAt)}
          <span className="sm:hidden">{working ? ' · Working now' : ''}</span>
        </span>
      </span>
    </>
  )

  return (
    <div className="flex items-center justify-between gap-3 px-2 py-3 border-b border-border-default last:border-0">
      {/* The clickable part is a real button (was a div with onClick, not
          reachable by keyboard). Remove sits outside it. */}
      {canOpen ? (
        <button
          type="button"
          onClick={() => onMemberClick?.(member.userId)}
          aria-label={`Open profile: ${member.name}`}
          className="flex flex-1 min-w-0 items-center gap-3 text-left rounded -mx-1 px-1 py-1 hover:bg-background-secondary transition-colors duration-150"
        >
          {identity}
        </button>
      ) : (
        <div className="flex flex-1 min-w-0 items-center gap-3">{identity}</div>
      )}

      <span className={`hidden sm:inline-flex items-center gap-1.5 shrink-0 font-mono text-[11px] uppercase tracking-wider ${working ? 'text-text-primary' : 'text-text-muted'}`}>
        <span className={`h-2 w-2 rounded-full ${working ? 'bg-status-success' : 'bg-status-offline'}`} aria-hidden="true" />
        {working ? 'Working now' : 'Not working'}
      </span>

      {isAdmin && !member.isLead && (
        <div className="shrink-0 flex items-center gap-1.5">
          {removeConfirm ? (
            <>
              <span className="hidden sm:inline text-[13px] text-text-primary">Remove?</span>
              <button
                type="button"
                onClick={() => { onRemoveMember(member.userId); setRemoveConfirm(false) }}
                aria-label={`Confirm removing ${member.name}`}
                className={`${smallBtn} border-status-danger/50 bg-status-danger/10 text-text-primary hover:bg-status-danger/20`}
              >
                Yes, remove
              </button>
              <button
                type="button"
                onClick={() => setRemoveConfirm(false)}
                className={`${smallBtn} border-border-default text-text-secondary hover:text-text-primary`}
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setRemoveConfirm(true)}
              aria-label={`Remove ${member.name} from project`}
              className={`${smallBtn} border-border-default text-text-secondary hover:text-text-primary hover:border-status-danger/50`}
            >
              Remove
            </button>
          )}
        </div>
      )}
    </div>
  )
}

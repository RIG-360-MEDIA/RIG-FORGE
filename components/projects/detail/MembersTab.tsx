'use client'

import { useState } from 'react'
import { UserPlus } from 'lucide-react'

import MemberRow from '@/components/projects/detail/MemberRow'
import MemberSlideOver from '@/components/people/MemberSlideOver'
import Section, { sectionActionClass } from '@/components/projects/detail/Section'
import { useToast } from '@/components/ui/Toast'
import type { ProjectDetail, ApiResponse } from '@/lib/types'

/**
 * The project's team on its own tab: one list (it used to appear twice on
 * Overview, as a card grid and again as "Member contributions").
 */
export default function MembersTab({
  project,
  isAdmin,
  currentUserId,
  onProjectChange,
  onAddMemberClick,
}: {
  project: ProjectDetail
  isAdmin: boolean
  currentUserId?: string
  onProjectChange: (next: ProjectDetail) => void
  onAddMemberClick: () => void
}) {
  const { addToast } = useToast()
  const [slideOverMemberId, setSlideOverMemberId] = useState<string | null>(null)

  function handleMemberClick(userId: string) {
    // Employees can only open their own profile
    if (!isAdmin && userId !== currentUserId) return
    setSlideOverMemberId(userId)
  }

  async function handleRemoveMember(userId: string) {
    // Optimistic; reverted if the server rejects.
    const previousMembers = project.members
    onProjectChange({ ...project, members: project.members.filter((m) => m.userId !== userId) })
    try {
      const res = await fetch(`/api/projects/${project.id}/members/${userId}`, {
        method: 'DELETE',
        credentials: 'include',
      })
      const json = (await res.json()) as ApiResponse<ProjectDetail>
      if (!res.ok || json.error) {
        onProjectChange({ ...project, members: previousMembers })
        addToast('error', json.error ?? 'Failed to remove member')
        return
      }
      if (json.data) onProjectChange(json.data)
      addToast('success', 'Member removed')
    } catch {
      onProjectChange({ ...project, members: previousMembers })
      addToast('error', 'Network error while removing member')
    }
  }

  // Lead first, then working now, then by name.
  const members = [...project.members].sort((a, b) =>
    Number(b.isLead) - Number(a.isLead)
    || Number(b.currentStatus === 'WORKING') - Number(a.currentStatus === 'WORKING')
    || a.name.localeCompare(b.name),
  )
  const working = project.members.filter((m) => m.currentStatus === 'WORKING').length

  return (
    <div className="px-4 sm:px-6 lg:px-8 py-6">
      <Section
        eyebrow="People"
        title="Team"
        titleId="team-title"
        count={project.members.length}
        bodyClassName="px-2 sm:px-3 py-1"
        action={isAdmin ? (
          <button type="button" onClick={onAddMemberClick} className={sectionActionClass}>
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            Add member
          </button>
        ) : undefined}
      >
        {members.length === 0 ? (
          <p className="px-2 py-6 text-sm text-text-secondary">
            No one is on this project yet.{isAdmin ? ' Use Add member to build the team.' : ''}
          </p>
        ) : (
          <>
            <p className="px-2 pt-3 pb-1 font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">
              <span className="tabular-nums">{working}</span> of <span className="tabular-nums">{members.length}</span> working now
            </p>
            {members.map((m) => (
              <MemberRow
                key={m.userId}
                projectId={project.id}
                member={m}
                isAdmin={isAdmin}
                currentUserId={currentUserId}
                onMemberClick={handleMemberClick}
                onRemoveMember={handleRemoveMember}
              />
            ))}
          </>
        )}
      </Section>

      {/* Mounted only while open: closed, it sat translated off-screen but
          still focusable and stuck out past the right edge on mobile. */}
      {slideOverMemberId && (
        <MemberSlideOver
          memberId={slideOverMemberId}
          isAdmin={isAdmin}
          currentUserId={currentUserId}
          onClose={() => setSlideOverMemberId(null)}
        />
      )}
    </div>
  )
}

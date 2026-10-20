'use client'

import Link from 'next/link'
import { ArrowLeft, Pencil, UserPlus } from 'lucide-react'

import ProjectTabs from '@/components/projects/detail/ProjectTabs'
import ProjectFacts from '@/components/projects/detail/ProjectFacts'
import type { ProjectDetail } from '@/lib/types'

interface ProjectHeaderProps {
  project: ProjectDetail
  isAdmin: boolean
  onEditClick: () => void
  onAddMemberClick: () => void
  onProjectChange: (next: ProjectDetail) => void
}

const headerBtn =
  'inline-flex items-center gap-2 rounded border border-border-default bg-surface-raised px-3.5 h-9 max-lg:h-10 font-mono text-[11px] uppercase tracking-wider text-text-primary whitespace-nowrap hover:border-border-strong transition-colors duration-150'

export default function ProjectHeader({
  project,
  isAdmin,
  onEditClick,
  onAddMemberClick,
  onProjectChange,
}: ProjectHeaderProps) {
  const context = [project.clientName, project.siteLocation].filter(Boolean).join(' · ')

  return (
    <header className="w-full bg-background-secondary border-b border-border-default px-4 sm:px-6 lg:px-8 pt-5 pb-0">
      {/* Row 1: back + actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <Link
          href="/dashboard/projects"
          className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-text-secondary hover:text-text-primary transition-colors duration-150 max-lg:min-h-10"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Projects
        </Link>
        {isAdmin && (
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onEditClick} className={headerBtn}>
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              Edit project
            </button>
            <button type="button" onClick={onAddMemberClick} className={headerBtn}>
              <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
              Add member
            </button>
          </div>
        )}
      </div>

      {/* Row 2: identity */}
      <div className="mb-4 min-w-0">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted truncate">
          {context || 'Project'}
        </p>
        <h1 className="mt-1 font-sans font-semibold text-2xl sm:text-[28px] leading-tight tracking-tight text-text-primary break-words">
          {project.name}
        </h1>
      </div>

      {/* Row 3: the facts that matter, readable at a glance and editable in place */}
      <ProjectFacts project={project} isAdmin={isAdmin} onProjectChange={onProjectChange} />

      <ProjectTabs taskCount={project.totalTasks} memberCount={project.members.length} />
    </header>
  )
}

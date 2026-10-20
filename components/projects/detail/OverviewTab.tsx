'use client'

import { useState } from 'react'
import { ExternalLink, Pencil, Plus, Users, X } from 'lucide-react'
import ReactMarkdown from 'react-markdown'

import Avatar from '@/components/ui/Avatar'
import Section, { sectionActionClass } from '@/components/projects/detail/Section'
import type { ProjectDetail, ProjectLink } from '@/lib/types'

// ─── Props ────────────────────────────────────────────────────────────────────

interface OverviewTabProps {
  project: ProjectDetail
  isAdmin: boolean
  isLead: boolean
  currentUserId?: string
  onProjectChange: (next: ProjectDetail) => void
}

const MAX_LINKS = 5

const saveBtn =
  'inline-flex items-center rounded bg-accent hover:bg-accent-hover disabled:opacity-60 text-accent-on font-mono text-[11px] uppercase tracking-wider px-4 h-9 max-lg:h-10 transition-colors duration-150'
const cancelBtn =
  'inline-flex items-center rounded px-3 h-9 max-lg:h-10 font-mono text-[11px] uppercase tracking-wider text-text-secondary hover:text-text-primary transition-colors duration-150'
const inputClass =
  'bg-background-primary border border-border-default rounded px-3 py-2 max-lg:min-h-10 text-sm text-text-primary placeholder:text-text-muted focus:border-accent focus:outline-none transition-colors duration-150'

// ─── Markdown renderers (description) ─────────────────────────────────────────

const markdownComponents: React.ComponentProps<typeof ReactMarkdown>['components'] = {
  p: ({ children }) => (
    <p className="text-[15px] leading-relaxed text-text-primary mb-3 last:mb-0">{children}</p>
  ),
  ul: ({ children }) => <ul className="flex flex-col gap-1.5 mt-1 mb-3 last:mb-0">{children}</ul>,
  li: ({ children }) => (
    <li className="flex gap-2 text-[15px] leading-relaxed text-text-primary">
      <span className="text-text-muted shrink-0" aria-hidden="true">–</span>
      <span>{children}</span>
    </li>
  ),
  strong: ({ children }) => <strong className="font-semibold text-text-primary">{children}</strong>,
}

// ─── About ────────────────────────────────────────────────────────────────────

function AboutSection({
  projectId,
  description,
  canEdit,
  onSaved,
}: {
  projectId: string
  description: string | null
  canEdit: boolean
  onSaved: (description: string | null) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(description ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSave() {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/projects/${projectId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ description: draft.trim() || null }),
      })
      const json = (await res.json()) as { data: unknown; error: string | null }
      if (!res.ok) {
        setError(json.error ?? 'Failed to save')
        return
      }
      onSaved(draft.trim() || null)
      setEditing(false)
    } catch {
      setError('Network error')
    } finally {
      setSaving(false)
    }
  }

  function startEdit() {
    setDraft(description ?? '')
    setError(null)
    setEditing(true)
  }

  const isEmpty = !description || description.trim() === ''

  return (
    <Section
      eyebrow="Overview"
      title="About this project"
      titleId="about-title"
      action={canEdit && !editing && !isEmpty ? (
        <button type="button" onClick={startEdit} className={sectionActionClass} aria-label="Edit description">
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          Edit
        </button>
      ) : undefined}
    >
      {editing ? (
        <div className="flex flex-col gap-3">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={7}
            maxLength={1000}
            aria-label="Project description"
            className={`${inputClass} w-full resize-y text-[15px] leading-relaxed`}
            placeholder="What is this project, who is it for, what has to be delivered? Markdown: **bold**, - bullet"
          />
          <div className="flex items-center justify-between gap-3">
            <span className="font-mono text-[11px] tabular-nums text-text-muted">{draft.length} / 1000</span>
            <div className="flex gap-2">
              <button type="button" onClick={() => { setEditing(false); setError(null) }} className={cancelBtn}>
                Cancel
              </button>
              <button type="button" onClick={() => void handleSave()} disabled={saving} className={saveBtn}>
                {saving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
          {error && <p role="alert" className="text-sm text-text-primary"><span className="text-status-danger" aria-hidden="true">●</span> {error}</p>}
        </div>
      ) : isEmpty ? (
        <div className="flex flex-col items-start gap-3 rounded border border-dashed border-border-strong px-4 py-5">
          <p className="text-sm text-text-secondary">
            No description yet. A few lines on scope and deliverables help everyone joining the project.
          </p>
          {canEdit ? (
            <button type="button" onClick={startEdit} className={sectionActionClass}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add a description
            </button>
          ) : (
            <p className="text-sm text-text-muted">Ask the project lead or an admin to add one.</p>
          )}
        </div>
      ) : (
        <div className="border-l-[3px] border-l-accent pl-4">
          <ReactMarkdown components={markdownComponents}>{description}</ReactMarkdown>
        </div>
      )}
    </Section>
  )
}

// ─── Links ────────────────────────────────────────────────────────────────────

function LinksSection({
  projectId,
  links,
  canEdit,
  onSaved,
}: {
  projectId: string
  links: ProjectLink[]
  canEdit: boolean
  onSaved: (links: ProjectLink[]) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<ProjectLink[]>(links)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function startEdit() {
    setDraft(links.length > 0 ? links.map((l) => ({ ...l })) : [{ label: '', url: '' }])
    setError(null)
    setEditing(true)
  }

  function updateLink(index: number, field: keyof ProjectLink, value: string) {
    setDraft((prev) => prev.map((link, i) => (i === index ? { ...link, [field]: value } : link)))
  }

  async function handleSave() {
    setSaving(true)
    setError(null)
    try {
      const validLinks = draft.filter((l) => l.label.trim() && l.url.trim())
      const res = await fetch(`/api/projects/${projectId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ links: validLinks }),
      })
      const json = (await res.json()) as { data: unknown; error: string | null }
      if (!res.ok) {
        setError(json.error ?? 'Failed to save')
        return
      }
      onSaved(validLinks)
      setEditing(false)
    } catch {
      setError('Network error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Section
      eyebrow="Reference"
      title="Links"
      titleId="links-title"
      count={links.length}
      action={canEdit && !editing ? (
        <button type="button" onClick={startEdit} className={sectionActionClass} aria-label="Edit project links">
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          Edit
        </button>
      ) : undefined}
    >
      {editing ? (
        <div className="flex flex-col gap-2">
          {draft.map((link, i) => (
            <div key={i} className="flex flex-col gap-1.5 rounded border border-border-default p-2">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={link.label}
                  onChange={(e) => updateLink(i, 'label', e.target.value)}
                  placeholder="Label"
                  aria-label={`Link ${i + 1} label`}
                  className={`${inputClass} flex-1 min-w-0 py-1.5 text-xs`}
                />
                <button
                  type="button"
                  onClick={() => setDraft((prev) => prev.filter((_, j) => j !== i))}
                  className="inline-flex h-8 w-8 max-lg:h-10 max-lg:w-10 shrink-0 items-center justify-center rounded text-text-muted hover:text-text-primary hover:bg-background-secondary"
                  aria-label={`Remove link ${i + 1}`}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <input
                type="text"
                value={link.url}
                onChange={(e) => updateLink(i, 'url', e.target.value)}
                placeholder="https://..."
                aria-label={`Link ${i + 1} URL`}
                className={`${inputClass} w-full py-1.5 text-xs font-mono`}
              />
            </div>
          ))}
          {draft.length < MAX_LINKS && (
            <button
              type="button"
              onClick={() => setDraft((prev) => [...prev, { label: '', url: '' }])}
              className={`${sectionActionClass} self-start`}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add link
            </button>
          )}
          {error && <p role="alert" className="text-sm text-text-primary"><span className="text-status-danger" aria-hidden="true">●</span> {error}</p>}
          <div className="flex justify-end gap-2 mt-1">
            <button type="button" onClick={() => { setEditing(false); setError(null) }} className={cancelBtn}>Cancel</button>
            <button type="button" onClick={() => void handleSave()} disabled={saving} className={saveBtn}>
              {saving ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
      ) : links.length === 0 ? (
        <p className="text-sm text-text-secondary">
          No links yet.{canEdit ? ' Add drawings, drive folders or client documents here.' : ''}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border-default -my-1">
          {links.map((link, i) => (
            <li key={i}>
              <a
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex items-center gap-2 py-2.5 max-lg:min-h-11 text-sm font-medium text-text-primary hover:text-accent-ink"
              >
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-text-muted group-hover:text-accent-ink" aria-hidden="true" />
                <span className="truncate underline decoration-border-strong underline-offset-4 group-hover:decoration-current">
                  {link.label || link.url}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

// ─── Team at a glance ─────────────────────────────────────────────────────────

function TeamGlance({ project }: { project: ProjectDetail }) {
  const working = project.members.filter((m) => m.currentStatus === 'WORKING').length
  const shown = project.members.slice(0, 6)
  return (
    <Section
      eyebrow="People"
      title="Team"
      titleId="team-glance-title"
      count={project.members.length}
      action={
        <a href="#members" className={sectionActionClass}>
          <Users className="h-3.5 w-3.5" aria-hidden="true" />
          View team
        </a>
      }
    >
      {project.members.length === 0 ? (
        <p className="text-sm text-text-secondary">No one is on this project yet.</p>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-center">
            {shown.map((m, i) => (
              <span key={m.userId} className="rounded-full ring-2 ring-surface-raised" style={{ marginLeft: i > 0 ? -8 : 0, zIndex: 10 - i }}>
                <Avatar name={m.name} avatarUrl={m.avatarUrl} size="md" />
              </span>
            ))}
            {project.members.length > shown.length && (
              <span className="ml-2 font-mono text-xs tabular-nums text-text-secondary">+{project.members.length - shown.length}</span>
            )}
          </div>
          <p className="text-sm text-text-secondary">
            Led by <span className="font-medium text-text-primary">{project.leadName ?? 'no one yet'}</span>
            <span aria-hidden="true"> · </span>
            <span className="tabular-nums">{working}</span> working now
          </p>
        </div>
      )}
    </Section>
  )
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function OverviewTab({ project, isAdmin, isLead, onProjectChange }: OverviewTabProps) {
  const canEdit = isAdmin || isLead

  return (
    <div className="px-4 sm:px-6 lg:px-8 py-6 grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
      <div className="lg:col-span-2 min-w-0">
        <AboutSection
          projectId={project.id}
          description={project.description}
          canEdit={canEdit}
          onSaved={(description) => onProjectChange({ ...project, description })}
        />
      </div>
      <div className="flex flex-col gap-5 min-w-0">
        <TeamGlance project={project} />
        <LinksSection
          projectId={project.id}
          links={project.links}
          canEdit={canEdit}
          onSaved={(links) => onProjectChange({ ...project, links })}
        />
      </div>
    </div>
  )
}

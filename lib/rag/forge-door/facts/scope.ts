/**
 * The project and the person a question is about. A word the engine did not
 * understand and no visible name explains means: it was asked about something
 * these readers have no such name for, and a count over everything would answer
 * another question.
 */
import { prisma } from '@/lib/db'

import { findNamed, type Named } from './names'
import type { Viewer } from './rights'
import { nothing, type Facts } from './types'

export interface Scope { project: Named | null; person: Named | null }

export interface Asked {
  /** The words of the question. */
  text: string
  /** Words of it the engine could not place: they can only be names. */
  unknown: string[]
  mine: boolean
}

const listed = (all: readonly Named[]): string => all.slice(0, 6).map((n) => n.name).join(', ')

export async function scopeOf(viewer: Viewer, asked: Asked, from: string): Promise<Scope | Facts> {
  const [projects, people] = await Promise.all([
    prisma.project.findMany({ where: viewer.projects, select: { id: true, name: true } }),
    prisma.user.findMany({ where: { AND: [viewer.people, { isOnboarding: false }] }, select: { id: true, name: true, customRole: { select: { isExternal: true } } } }),
  ])
  const project = findNamed(asked.text, projects)
  if (project.several.length > 0) return nothing(from, `Several projects fit: ${listed(project.several)}. Which one do you mean?`)
  const rest = asked.text.split(/\s+/).filter((w) => !project.used.includes(w.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, ''))).join(' ')
  const person = findNamed(rest, people.filter((p) => !p.customRole?.isExternal), true)
  if (person.several.length > 0) return nothing(from, `Several people fit: ${listed(person.several)}. Whom do you mean?`)

  const used = new Set([...project.used, ...person.used])
  const left = asked.unknown.filter((w) => !used.has(w.toLowerCase()))
  if (left.length > 0) return nothing(from, `I found no project or person called "${left.join(' ').slice(0, 80)}" that everyone here can see.`)
  return { project: project.one, person: person.one && { id: person.one.id, name: person.one.name } }
}

export const isFacts = (got: Scope | Facts): got is Facts => 'rows' in got

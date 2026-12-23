import { noHidden } from './letters'
import { MAX_SKILL, MAX_TOPIC, MAX_WHEN } from './sizes'

/** Reads a skill file (a name and description on top, the method below). Only fills the form: the person checks and saves it. */
export function readSkillFile(file: string): { name: string; useWhen: string; steps: string } {
  const text = noHidden(file).replace(/\r\n?/g, '\n')
  const top = /^---\n([\s\S]*?)\n---\n?/.exec(text)
  const field = (k: string): string => (new RegExp(`^${k}:[ \\t]*(.+)$`, 'mi').exec(top?.[1] ?? '')?.[1] ?? '').trim().replace(/^(["'])(.*)\1$/, '$2')
  const body = top ? text.slice(top[0].length) : text
  return { name: (field('name') || /^#\s+(.+)$/m.exec(body)?.[1] || '').replace(/[-_]+/g, ' ').slice(0, MAX_TOPIC), useWhen: field('description').slice(0, MAX_WHEN), steps: body.trim().slice(0, MAX_SKILL) }
}

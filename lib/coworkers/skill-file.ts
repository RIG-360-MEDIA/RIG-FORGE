import { noHidden } from './letters'
import { MAX_SKILL, MAX_TOPIC, MAX_WHEN } from './sizes'

const TOP = /^---\n([\s\S]*?)\n---\n?/
const tidy = (file: string): string => noHidden(file).replace(/\r\n?/g, '\n')
/** The method alone, without what stands on top, and not cut. */
export const bodyOf = (file: string): string => { const text = tidy(file); const top = TOP.exec(text); return (top ? text.slice(top[0].length) : text).trim() }

/** A value as we write it: in quotes, with its own quotes escaped. Others often leave the quotes out. */
function plain(v: string): string {
  if (/^".*"$/.test(v)) { try { const s: unknown = JSON.parse(v); if (typeof s === 'string') return s } catch { /* not ours: only the quotes come off */ } }
  return v.replace(/^(["'])(.*)\1$/, '$2')
}
const words = (v: string): string[] => { try { const s: unknown = JSON.parse(v); return Array.isArray(s) ? s.filter((x): x is string => typeof x === 'string').map((x) => x.replace(/\s+/g, ' ').trim().slice(0, 80)).filter(Boolean).slice(0, 8) : [] } catch { return [] } }

/** Reads a skill file (a name and description on top, the method below). Only fills the form: the person checks and saves it. */
export function readSkillFile(file: string): { name: string; useWhen: string; steps: string; says: string[] } {
  const top = TOP.exec(tidy(file))?.[1] ?? ''
  const field = (k: string): string => (new RegExp(`^${k}:[ \\t]*(.+)$`, 'mi').exec(top)?.[1] ?? '').trim()
  const body = bodyOf(file)
  const name = plain(field('name'))
  // Our own files keep the name as it is written. Others use one word with lines in it.
  return { name: (name ? (/\s/.test(name) ? name : name.replace(/[-_]+/g, ' ')) : /^#\s+(.+)$/m.exec(body)?.[1] || '').slice(0, MAX_TOPIC), useWhen: plain(field('description')).slice(0, MAX_WHEN), steps: body.slice(0, MAX_SKILL), says: words(field('phrases')) }
}

/** The same form, to read it back later or anywhere else. */
export function writeSkillFile(s: { name: string; useWhen: string; steps: string; says: readonly string[] }): string {
  const line = (v: string): string => JSON.stringify(v.replace(/\s+/g, ' ').trim())
  return `---\nname: ${line(s.name)}\ndescription: ${line(s.useWhen)}\n${s.says.length > 0 ? `phrases: ${JSON.stringify(s.says)}\n` : ''}---\n\n${s.steps.trim()}\n`
}

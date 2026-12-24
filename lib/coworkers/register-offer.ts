/**
 * At the start of a job the coworker is told which registers there are for it, by name: the ones this repeating job has
 * worked with before, and the ones that fit what was asked. What it was told is kept with the job, so a second run reads the same.
 */
import type { Query } from './db'
import type { Person } from './passkeys'
import { registersOf, whose, type RegisterLine } from './register-store'
import { meanings } from './skill-words'
import { asData } from './words'

export interface RegisterOffer { id: string; name: string; whose: string; columns: string[]; used: boolean }
const MOST = 3
const MOST_USED = 5
const LOOKED_AT = 1500
/** "List" and "register" stand in every request for one and say nothing about which. */
const EVERYDAY = new Set(meanings('register list row table new add update make'))

const words = (s: string): string[] => [...new Set(meanings(s))].filter((w) => !EVERYDAY.has(w))
/** Its name counts most; the names of its columns help to choose between two. */
export function fittingRegisters(request: string, all: readonly RegisterLine[], scheduleId: string | null): RegisterOffer[] {
  const said = words(request.slice(0, LOOKED_AT))
  const offer = (r: RegisterLine, used: boolean): RegisterOffer => ({ id: r.id, name: r.name, whose: whose(r), used, columns: r.columns.map((c) => `${c.name} (${c.kind}${c.key ? ', key' : ''})`) })
  const used = all.filter((r) => scheduleId !== null && r.usedBy.includes(scheduleId)).slice(0, MOST_USED)
  const rest = all.filter((r) => !used.includes(r)).flatMap((r) => {
    const [name, columns] = [new Set(words(r.name)), new Set(words(r.columns.map((c) => c.name).join('. ')))]
    const strong = said.filter((w) => name.has(w)).length
    return strong > 0 ? [{ r, score: strong * 3 + said.filter((w) => !name.has(w) && columns.has(w)).length }] : []
  }).sort((a, b) => b.score - a.score || (a.r.id < b.r.id ? -1 : 1)).slice(0, MOST)
  return [...used.map((r) => offer(r, true)), ...rest.map(({ r }) => offer(r, false))]
}

export function registerNote(offers: readonly RegisterOffer[]): string {
  if (offers.length === 0) return ''
  const used = offers.some((o) => o.used)
  return `\n\nRegisters that are there already: lists that live on after a job. ${used ? 'This repeating job has worked with the ones marked used: go on with those and never begin a new one for the same thing. ' : ''}Before you add to one or answer from one, open the registers tools. What stands in a register is counted there, not in your notes.\n${asData(offers.map(({ used: u, ...o }) => ({ ...o, ...(u ? { note: 'used' } : {}) })))}`
}

/** `have`: what the job was told at its first start. */
export async function offerRegisters(q: Query, who: Person, job: { id: string; scheduleId: string | null }, request: string, have: RegisterOffer[] | null, tools: readonly string[]): Promise<string> {
  if (have !== null) return registerNote(have)
  const offers = tools.includes('registers.find') ? fittingRegisters(request, await registersOf(q, who), job.scheduleId) : []
  await q(`UPDATE "CoworkerJob" SET "registers" = $3::jsonb WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, job.id, JSON.stringify(offers))
  return registerNote(offers)
}

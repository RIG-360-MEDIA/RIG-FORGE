/**
 * "Always ask me before …": does a rule of this person fit this step? The gate asks here. A rule that fits can only turn
 * "go on" into "ask", so wherever code cannot tell the place, the answer is yes, it fits.
 */
import path from 'node:path'

import type { Query } from './db'

export type RulePlace = { kind: 'project' | 'folder'; id: string }
export interface StepPlace { tool: string; args: unknown; projectId: string | null }

/** Every text in the details of a step, however deep. */
export function textsIn(v: unknown): string[] {
  const out: string[] = []
  const rest: unknown[] = [v]
  while (rest.length > 0) {
    const x = rest.pop()
    if (typeof x === 'string') out.push(x)
    else if (typeof x === 'object' && x !== null) rest.push(...Object.values(x))
  }
  return out
}

const ON_PC = /^(?:\\\\[?.]\\)?[a-z]:/i
/** One way to write a folder, so that X:/Tenders/, x:\TENDERS and X:\Work\..\Tenders are the same. Null: not a full path. */
export function plainPath(text: string): string | null {
  const t = text.trim().replaceAll('/', '\\')
  if (!ON_PC.test(t)) return null
  // Windows itself drops dots and spaces at the end of a name.
  const p = path.win32.normalize(t.replace(/^\\\\[?.]\\/, '')).replace(/([^\\.: ])[. ]+(?=\\|$)/g, '$1').replace(/\\+$/, '')
  return p.toLowerCase()
}
/** The files and folders on the PC that a step names. */
export const pathsIn = (args: unknown): string[] => textsIn(args).filter((t) => plainPath(t) !== null)

export function placeFits(place: RulePlace | null, at: StepPlace): boolean {
  if (!place) return true
  if (place.kind === 'project') return at.projectId === place.id || textsIn(at.args).includes(place.id)
  // A whole drive is kept as "x:". Read by itself that would mean "some folder on X".
  const folder = plainPath(/^[a-z]:$/i.test(place.id) ? `${place.id}\\` : place.id)
  const paths = pathsIn(at.args).map((p) => plainPath(p)!)
  // "X:plan.pdf" means some folder on X, and a search names none at all: nobody can say it is another place.
  return folder === null || paths.length === 0 || paths.some((p) => p === folder || p.startsWith(`${folder}\\`) || (!/^[a-z]:(\\|$)/.test(p) && p[0] === folder[0]))
}

export async function asksFirst(q: Query, who: { orgId: string; userId: string }, action: string, at: StepPlace): Promise<boolean> {
  const rows = await q<{ placeKind: RulePlace['kind'] | null; place: string | null }>(
    `SELECT "placeKind","place" FROM "CoworkerOwnRule" WHERE "organizationId" = $1 AND "userId" = $2 AND "endedAt" IS NULL AND $3 = ANY("acts")`, who.orgId, who.userId, `${at.tool}.${action}`)
  return rows.some((r) => placeFits(r.placeKind && r.place !== null ? { kind: r.placeKind, id: r.place } : null, at))
}

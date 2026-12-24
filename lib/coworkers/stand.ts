/**
 * One place that decides how a job stands: needs you, at work, done, partly, stopped or failed. The list, the count of
 * what waits, and the bell all ask here, so they can never say different things. No model is asked.
 */
import type { Query } from './db'
import { kindOf, type CardKind } from './desk-view'
import { cutText } from './record'
import { actionName } from './visible'
import { isRecord } from './words'

export type Stand = 'you' | 'working' | 'done' | 'partly' | 'stopped' | 'failed'
const OPEN: readonly string[] = ['queued', 'planning', 'working', 'waiting', 'paused']
/** Written by the engine itself under an answer that leaves something open, whatever the model said. */
const NOT_DONE = /\n\nNot done:\n- /

/** `waits`: whether something waits for this very person. `undo`: a change to take back, the only thing that can wait after the end. */
export function standOf(j: { status: string; answer: string | null }, waits: boolean, undo = false): Stand {
  if (OPEN.includes(j.status)) return waits ? 'you' : 'working'
  if (undo) return 'you'
  if (j.status === 'done') return NOT_DONE.test(`\n\n${j.answer ?? ''}`) ? 'partly' : 'done'
  return j.status === 'stopped' ? 'stopped' : 'failed'
}

/** Written by Forge under an answer, not said by the coworker. */
const BY_FORGE = /^(?:Forge's (?:check|count):|Not found in anything read|Not proved by|Taken for true|Read \d+ of |Source:|Sources:)/
const LIST_LINE = /^\s*(?:[-*•|#>]|\d{1,2}[.)]\s|\[)/
/** Short forms that end with a dot but not a sentence. */
const SHORT = /(?:^|[\s(])(?:Rs|M\/s|Mr|Mrs|Ms|Dr|Er|Ar|Smt|Shri|Sri|St|No|Nos|approx|incl|excl|e\.g|i\.e|vs|etc|Pvt|Ltd|Co|sq|ft|Fig|Sec|cl)\.$/i
const POLITE = /^(?:let me know|please let me know|feel free|i hope|happy to|if you (?:need|want|have|would like)|just tell me|bataiye|batao agar|aur kuch (?:chahiye|ho)|kuch aur chahiye)\b/i

function sentences(text: string): string[] {
  const parts = text.replace(/[*_`]+/g, '').split(/(?<=[.?!।][”")]?)\s+(?=\S)/)
  return parts.reduce<string[]>((out, p) => (out.length > 0 && SHORT.test(out.at(-1)!) ? [...out.slice(0, -1), `${out.at(-1)} ${p}`] : [...out, p]), []).map((s) => s.trim()).filter(Boolean)
}

/** The line that tells most about a message: the last question of its last part, else its last sentence. Lists are skipped. */
export function nextLine(text: string): string | null {
  const parts = text.split(/\n\s*\n/).map((p) => p.split('\n').filter((l) => !LIST_LINE.test(l)).join(' ').replace(/\s+/g, ' ').trim()).filter((p) => p !== '' && !p.endsWith(':') && !BY_FORGE.test(p))
  const last = sentences(parts.at(-1) ?? '')
  const real = last.filter((s) => !POLITE.test(s) && !BY_FORGE.test(s))
  const pick = last.findLast((s) => /\?[”")]?$/.test(s)) ?? real.at(-1) ?? sentences(parts.at(-2) ?? '').findLast((s) => !POLITE.test(s)) ?? last.at(-1)
  return pick ? cutText(pick, 160) : null
}

const firstQuestion = (args: unknown): string => { const a = isRecord(args) ? args : {}; const [q] = Array.isArray(a.questions) ? a.questions.filter(isRecord) : []; return typeof q?.question === 'string' ? q.question : '' }
export interface CardLine { tool: string; action: string; args: unknown; undoes?: string | null }

/** What a card wants, in one line. */
export function askLine(c: CardLine): string {
  if (c.undoes) return 'Needs your OK to take a change back'
  const kind = kindOf(c)
  const own = kind === 'question' ? firstQuestion(c.args) : kind === 'help' && isRecord(c.args) && typeof c.args.what === 'string' ? c.args.what : ''
  if (own.trim() !== '') return cutText(own.replace(/\s+/g, ' ').trim(), 160)
  return kind === 'plan' ? 'Shows you its plan' : kind === 'yes' ? `Needs your OK: ${actionName(c.tool, c.action)}` : 'Has a question'
}

const WAITS_FOR: Record<string, string> = { away: 'The model is away', helper: 'The team is at work', other: 'Waits for a colleague' }
const STATUS: Record<string, string> = { queued: 'Starting', planning: 'Planning', working: 'Working', waiting: 'Waiting', paused: 'Paused' }

/** The second line of a job in the list. */
export function lineFor(j: { status: string; stand: Stand; why: string | null; lastWords: string | null }, card: CardLine | null): string {
  const said = j.lastWords === null ? null : nextLine(j.lastWords)
  if (j.stand === 'you' && card) return askLine(card)
  if (j.stand === 'working' || j.stand === 'you') return (j.why && WAITS_FOR[j.why]) || (STATUS[j.status] ?? 'Working')
  if (j.stand === 'done') return said ?? 'Finished'
  if (j.stand === 'partly') return said ? `Partly done. ${said}` : 'Partly done'
  return j.stand === 'stopped' ? 'Stopped' : 'Could not finish'
}

const BELL_YOU: Record<CardKind, string> = { yes: 'needs your OK', question: 'has a question for you', help: 'needs you for something', plan: 'shows you its plan' }
const BELL: Record<Exclude<Stand, 'you' | 'working'>, string> = { done: 'finished', partly: 'finished a part of it', stopped: 'stopped before the end', failed: 'could not finish' }
export const bellWords = (stand: Stand, card: CardLine | null): string => (stand === 'you' || stand === 'working' ? BELL_YOU[card ? kindOf(card) : 'yes'] : BELL[stand])

/** The first thing in this job, its helpers included, that waits for this person. */
export async function firstCard(q: Query, orgId: string, rootId: string, userId: string): Promise<CardLine | null> {
  const [a] = await q<CardLine>(
    `WITH RECURSIVE tree AS (SELECT "id","userId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION SELECT c."id", c."userId" FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)
     SELECT a."tool", a."action", a."args" FROM "CoworkerAction" a JOIN tree t ON t."id" = a."jobId" WHERE a."organizationId" = $1 AND a."status" = 'waiting' AND a."tool" <> 'team'
       AND ((a."seniorUserId" IS NULL AND t."userId" = $3) OR (a."seniorUserId" = $3 AND t."userId" <> $3)) ORDER BY a."createdAt", a."id" LIMIT 1`, orgId, rootId, userId)
  return a ?? null
}

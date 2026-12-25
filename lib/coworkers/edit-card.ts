/**
 * The person changes the words of a letter or message on its card before they say yes. What the coworker asked for is
 * never rewritten: it ends, and a new request with the person's words takes its place, with a new fingerprint. So a yes
 * still covers exactly what was shown, and the record holds both. Only words can be changed, never to whom they go.
 */
import { randomUUID } from 'node:crypto'

import { actionHash } from './canonical'
import { typedAddresses } from './coverage'
import type { CoworkerDb, Query } from './db'
import { lockAction, lockJob, rememberKnown, setStatus, type ActionRow } from './gate'
import { labelOfTyped, labelRank } from './labels'
import { noHidden } from './letters'
import { secretsIn } from './mail-who'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { sameHash } from './same'
import type { CardNote } from './tools'

type Args = Readonly<Record<string, unknown>>
interface Words { min: number; max: number; line?: true }
interface Editable { words: Readonly<Record<string, Words>>; /** Stays as it is with these details. */ fixed?: (a: Args) => readonly string[]; /** Only where the line on the card holds the words themselves. */ summary?: (a: Args) => string }

const TEXT: Words = { min: 1, max: 5000 }
const MAIL_TEXT: Words = { min: 1, max: 50_000 }
/** An answer to an email keeps its subject, or it leaves the talk. */
const answers = (a: Args): readonly string[] => (a.replyTo ? ['subject'] : [])
/** A test holds each of these against the tool itself, so the two cannot drift apart. */
export const EDITABLE: Readonly<Record<string, Editable>> = {
  'mail.send': { words: { subject: { min: 1, max: 300, line: true }, text: MAIL_TEXT }, fixed: answers },
  'mailbox.draft': { words: { subject: { min: 0, max: 300, line: true }, text: MAIL_TEXT }, fixed: answers, summary: (a) => `${a.draft ? 'Change the draft' : 'Write the draft'} "${String(a.subject) || '(no subject)'}"` },
  'chats.send': { words: { text: TEXT } },
  'social.publish': { words: { text: TEXT } },
  'social.reply': { words: { text: TEXT } },
}

/** What the person may change on this card. */
export function editableIn(tool: string, action: string, args: unknown): string[] {
  const e = EDITABLE[`${tool}.${action}`]
  if (!e || typeof args !== 'object' || args === null) return []
  const a = args as Args
  const fixed = e.fixed?.(a) ?? []
  return Object.keys(e.words).filter((k) => typeof a[k] === 'string' && !fixed.includes(k))
}

export type EditFailure = 'not-found' | 'not-your-decision' | 'already-answered' | 'expired' | 'content-changed' | 'job-not-active' | 'cannot-be-changed' | 'nothing-changed' | 'empty' | 'too-long'
export type EditResult = { ok: true; id: string; hash: string } | { ok: false; why: EditFailure }

const ACTIVE = ['queued', 'planning', 'working', 'waiting']
const no = (why: EditFailure): EditResult => ({ ok: false, why })

/** `hash`: the fingerprint of what stood on their screen. `changes`: the new words by the name of the detail. */
export async function editCard(db: CoworkerDb, who: Person, card: { id: string; hash: string }, changes: Readonly<Record<string, string>>, at: number = Date.now()): Promise<EditResult> {
  return db.tx(async (q) => {
    const now = new Date(at)
    const [ref] = await q<{ jobId: string }>(`SELECT "jobId" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, card.id)
    const job = ref ? await lockJob(q, who.orgId, ref.jobId) : null
    const old = job ? await lockAction(q, who.orgId, card.id) : null
    if (!job || !old) return no('not-found')
    // It goes out in the asker's name. A senior says yes or no to it, and never writes it for them.
    if (job.userId !== who.userId) return no('not-your-decision')
    if (old.status !== 'waiting') return no(old.status === 'expired' ? 'expired' : 'already-answered')
    if (old.expiresAt !== null && now >= old.expiresAt) return no('expired')
    if (!ACTIVE.includes(job.status)) return no('job-not-active')
    if (old.hash !== card.hash) return no('content-changed')
    const made = withWords(old, changes)
    if ('why' in made) return no(made.why)
    const { args, edited } = made
    const next = {
      id: randomUUID(), args, edited,
      hash: actionHash({ orgId: who.orgId, userId: job.userId, projectId: job.projectId, coworkerId: job.coworkerId, jobId: job.id, tool: old.tool, action: old.action, args }),
      summary: EDITABLE[`${old.tool}.${old.action}`]!.summary?.(args) ?? old.summary,
    }
    await setStatus(q, old, 'cancelled', 'edited', now)
    await q(`UPDATE "CoworkerAction" SET "requestKey" = "requestKey" || '#was-' || "id", "asideTold" = CASE WHEN "asideAt" IS NOT NULL THEN "finishedAt" END WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, old.id)
    await putInstead(q, old, next)
    const typed = edited.map((k) => added(String((old.args as Args)[k]), String(args[k]))).join('\n')
    await q(`UPDATE "CoworkerJob" SET "label" = GREATEST("label", $3::smallint), "updatedAt" = $4::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, job.id, labelRank(labelOfTyped(typed)), now.toISOString())
    await rememberKnown(q, who.orgId, job.id, typedAddresses(typed))
    await appendRecord(q, { orgId: who.orgId, event: 'edited', jobId: job.id, actionId: next.id, actorId: who.userId, summary: `${next.summary} (they changed the ${edited.join(' and the ')})`, contentHash: next.hash }, now)
    return { ok: true, id: next.id, hash: next.hash }
  })
}

function withWords(old: ActionRow, changes: Readonly<Record<string, string>>): { args: Args; edited: string[] } | { why: EditFailure } {
  const e = EDITABLE[`${old.tool}.${old.action}`]
  const may = editableIn(old.tool, old.action, old.args)
  // Without `asked` the coworker could not find the new one under its step id. Only rows from before that was kept lack it.
  if (!e || old.undoes || !old.asked || Object.keys(changes).some((k) => !may.includes(k))) return { why: 'cannot-be-changed' }
  const had = old.args as Args
  const args: Record<string, unknown> = { ...had }
  for (const [k, words] of Object.entries(changes)) {
    const { min, max, line } = e.words[k]!
    const said = noHidden(line ? words.replace(/\s*[\r\n]+\s*/g, ' ') : words.replace(/\r\n?/g, '\n'))
    if (said.trim() === '' && min > 0) return { why: 'empty' }
    if (said.length > max) return { why: 'too-long' }
    args[k] = said
  }
  const edited = Object.keys(changes).filter((k) => args[k] !== had[k]).sort()
  return edited.length === 0 ? { why: 'nothing-changed' } : { args, edited: [...new Set([...(old.edited ?? []), ...edited])].sort() }
}

/** Lines that were not there before: those the person typed. */
const added = (before: string, after: string): string => { const had = new Set(before.split('\n').map((l) => l.trim())); return after.split('\n').filter((l) => !had.has(l.trim())).join('\n') }

/** Notes about whom it goes to stay; those about words are made afresh. A password in it is the person's own now, so it is pointed at and not refused. */
function notesFor(old: ActionRow, args: Args, edited: readonly string[]): CardNote[] {
  const words = (a: Args): string => edited.map((k) => String(a[k])).join('\n')
  const said = [words(args)]
  const about = (a: Args): CardNote[] => secretsIn(words(a), [words(a), ...said]).notes
  const stale = about(old.args as Args).map((n) => n.text)
  return [...(old.notes ?? []).filter((n) => !stale.includes(n.text)), ...about(args)]
}

async function putInstead(q: Query, old: ActionRow, next: { id: string; args: Args; hash: string; summary: string; edited: string[] }): Promise<void> {
  const notes = notesFor(old, next.args, next.edited)
  const text = JSON.stringify(next.args)
  const rows = await q(
    `INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","reason","needsStepUp","seniorUserId","expiresAt","createdAt","fit","fitWhy","nowhere","asked","sameAs","toWhom","stepsLeft","notes","edited","insteadOf","asideAt")
     SELECT $3,"organizationId","jobId",$4,"tool","action","risk",$5::jsonb,$6,$7,'waiting',$8,"needsStepUp","seniorUserId","expiresAt","createdAt","fit","fitWhy",$9::text[],"asked",$10,"toWhom","stepsLeft",$11::jsonb,$12::text[],"id","asideAt" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "id" = $2 RETURNING "id"`,
    old.organizationId, old.id, next.id, old.requestKey, text, next.hash, next.summary, old.reason, (old.nowhere ?? []).filter((v) => text.includes(v)), sameHash(old.tool, old.action, next.args), notes.length > 0 ? JSON.stringify(notes) : null, next.edited,
  )
  if (rows.length !== 1) throw new Error('the changed request was not stored')
}

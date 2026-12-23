/**
 * What an admin asked to be checked: a connected tool, or a model. The page only writes the wish down. The worker
 * carries it out (check-run.ts), and the page shows what came of it.
 */
import { randomUUID } from 'node:crypto'

import type { Query } from './db'
import type { Person } from './passkeys'

export type CheckKind = 'tool' | 'model'
export interface CheckRow { id: string; organizationId: string; userId: string; kind: CheckKind; target: string; status: 'asked' | 'running' | 'done'; tries: number; result: unknown; askedAt: Date; startedAt: Date | null; doneAt: Date | null }
/** Older ones than these are not kept. */
const KEEP = 5

/** Call as an admin, inside a transaction. Asking again while one is open changes nothing. */
export async function askCheck(q: Query, who: Person, kind: CheckKind, target: string, now: Date): Promise<string> {
  await q(`DELETE FROM "CoworkerCheck" WHERE "organizationId" = $1 AND "status" = 'done' AND "id" IN (SELECT "id" FROM "CoworkerCheck" WHERE "organizationId" = $1 AND "kind" = $2 AND "target" = $3 AND "status" = 'done' ORDER BY "no" DESC OFFSET ${KEEP})`, who.orgId, kind, target)
  await q(`INSERT INTO "CoworkerCheck" ("id","organizationId","userId","kind","target","askedAt") VALUES ($1,$2,$3,$4,$5,$6::timestamptz) ON CONFLICT ("organizationId","kind","target") WHERE "status" <> 'done' DO NOTHING`, randomUUID(), who.orgId, who.userId, kind, target, now.toISOString())
  const [open] = await q<{ id: string }>(`SELECT "id" FROM "CoworkerCheck" WHERE "organizationId" = $1 AND "kind" = $2 AND "target" = $3 AND "status" <> 'done'`, who.orgId, kind, target)
  return open!.id
}

/** The newest finished check of each target, and which ones are still open. */
export async function lastChecks(q: Query, orgId: string, kind: CheckKind): Promise<{ done: Map<string, { at: Date; result: unknown }>; open: Set<string> }> {
  const rows = await q<CheckRow>(`SELECT * FROM (SELECT DISTINCT ON ("target", "status" = 'done') * FROM "CoworkerCheck" WHERE "organizationId" = $1 AND "kind" = $2 ORDER BY "target", "status" = 'done', "no" DESC) x`, orgId, kind)
  return { done: new Map(rows.filter((r) => r.status === 'done').map((r) => [r.target, { at: r.doneAt ?? r.askedAt, result: r.result }])), open: new Set(rows.filter((r) => r.status !== 'done').map((r) => r.target)) }
}

/** What came of one test. `lines`: the first lines of the answer. `said`: the reason in the service's own words. Both come from outside. */
export interface ToolTested { ok: boolean; why: string | null; said: string | null; lines: string | null; ms: number }
/**
 * How a connection stands. `ready`: its last call gave a good answer. `failed`: the last thing known is a fault. Until a
 * call was made it is `not-tried`, whatever the list of its actions says.
 */
export interface Health { state: 'not-tried' | 'trying' | 'ready' | 'failed'; words: string; goodAt: Date | null; faultAt: Date | null; triedAt: Date | null; said: string | null; lines: string | null; ms: number | null }

const FAULTS: Readonly<Record<string, string>> = {
  'key-refused': 'The key was refused. Enter a new one.', 'key-cannot-be-opened': 'Forge cannot open the stored key. Enter it again.', 'account-needs-connecting-again': 'The account must be connected again.', 'account-not-set': 'The account number is missing.',
  'connect-again': 'The sign-in has ended. Please sign in again.', 'sign-in-more': 'The sign-in does not cover this action. Sign in again: the service then asks for more rights.', 'key-for-another': 'It gave a key that is meant for another service. Forge did not use it. Sign in again.',
  'not-found': 'This address does not exist.', 'bad-address': 'This address is not right.', 'not-secure': 'This address is not secure (https).', 'inside-address': 'This address points inside a private network, so it is not used.',
  timeout: 'It did not answer in time.', interrupted: 'The test was cut off. Try again.', 'tool-not-answering': 'It did not answer in a way Forge understands.', 'tool-error': 'It did not answer in a way Forge understands.', 'tool-speaks-another-version': 'It speaks a version Forge does not know yet.',
  'tool-changed': 'What it offers has changed. Read it again before anyone uses it.', 'tool-asks': 'It asks something before it answers. Choose another action for the test.', 'tool-said': 'It said no. See its own words.', 'no-such-tool': 'This tool is not here any more.', 'no-such-action': 'The action of the test is not there any more. Choose another one.',
  'no-test': 'No test is chosen yet.', 'switched-off': 'This kind of tool is switched off in your firm.', 'not-allowed': 'Only an admin can test this.', 'check-failed': 'The test could not be done. Try again later.', 'result-too-large': 'It answered, but with far too much. Choose a smaller question for the test.',
}
export const faultWords = (why: string): string => FAULTS[why] ?? (/^wrong details/.test(why) ? 'The details of the test do not fit.' : /^answered-\d+$/.test(why) ? `It answered with fault ${why.slice(9)}.` : /^platform-said-no/.test(why) ? 'The platform said no.' : 'The test did not work.')

const asTested = (v: unknown): Partial<ToolTested> => (v !== null && typeof v === 'object' ? (v as Partial<ToolTested>) : {})
export function healthOf(p: { goodAt: Date | null; faultAt: Date | null; fault: string | null }, last: { at: Date; result: unknown } | null, open: boolean): Health {
  // A result from before the key was changed says nothing about the new one.
  const mine = last && (p.goodAt ?? p.faultAt) ? asTested(last.result) : {}
  const bad = p.faultAt !== null && (p.goodAt === null || p.faultAt >= p.goodAt)
  const state = open ? 'trying' : !p.goodAt && !p.faultAt ? 'not-tried' : bad ? 'failed' : 'ready'
  const words = { trying: 'It is being tried now.', 'not-tried': 'Not tried yet.', ready: 'It works.', failed: faultWords(p.fault ?? '') }[state]
  return { state, words, goodAt: p.goodAt, faultAt: p.faultAt, triedAt: last?.at ?? null, said: state === 'failed' ? mine.said ?? null : null, lines: state === 'ready' ? mine.lines ?? null : null, ms: mine.ms ?? null }
}

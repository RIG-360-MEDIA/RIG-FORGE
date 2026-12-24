/** What a coworker noted down during this talk, for the person who had it. Shown in the talk, with a way to undo it. */
import type { CoworkerDb, Query } from './db'
import { Notes } from './notes'
import type { Person } from './passkeys'

export interface LearnedView { id: string; kind: 'fact' | 'skill'; scope: 'me' | 'project' | 'firm'; topic: string; text: string; /** Someone still has to accept it. */ proposed: boolean; at: Date }

const TREE = `WITH RECURSIVE tree AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3
  UNION SELECT c."id" FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)`

export function learnedIn(q: Query, who: Person, jobId: string): Promise<LearnedView[]> {
  return q<LearnedView>(
    `${TREE} SELECT "id","kind","scope","topic","text",("status" = 'proposed') AS "proposed","createdAt" AS "at" FROM "CoworkerNote" WHERE "organizationId" = $1 AND "userId" = $3 AND "jobId" IN (SELECT "id" FROM tree) AND "status" <> 'old' ORDER BY "createdAt", "id" LIMIT 50`, who.orgId, jobId, who.userId)
}

const GONE = { ok: false, why: 'already-gone' } as const
/** Back to how it was: the older note returns, or, when there was none, this one goes for good. Only what this talk made. */
export async function unlearn(db: CoworkerDb, who: Person, jobId: string, noteId: string): Promise<{ ok: true } | { ok: false; why: 'already-gone' | 'on-hold' }> {
  const [n] = await db.tx((q) => q<{ kind: 'fact' | 'skill'; status: string; text: string; older: boolean }>(
    `${TREE} SELECT n."kind", n."status", n."text", EXISTS (SELECT 1 FROM "CoworkerNote" o WHERE o."organizationId" = $1 AND o."id" = n."replacesId" AND o."status" = 'old') AS "older"
     FROM "CoworkerNote" n WHERE n."organizationId" = $1 AND n."userId" = $3 AND n."id" = $4 AND n."jobId" IN (SELECT "id" FROM tree) AND n."status" <> 'old'`, who.orgId, jobId, who.userId, noteId))
  if (!n) return GONE
  const notes = new Notes({ db, kind: n.kind })
  if (n.status === 'proposed') return (await notes.answer(who, noteId, false, n.text)).ok ? { ok: true } : GONE
  const r = n.older ? await notes.takeBack(who, noteId) : await notes.forget(who, noteId)
  return r.ok ? r : r.why === 'on-hold' ? { ok: false, why: 'on-hold' } : GONE
}

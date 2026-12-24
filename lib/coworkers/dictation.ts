/**
 * The page's side of tidying dictated words (PJ4). The spoken words are in the person's box already; this only offers a
 * cleaner form of them. They stay on our own machines and are forgotten as soon as the page has fetched them.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb } from './db'
import { MOST_SPOKEN } from './dictation-check'
import { noHidden } from './letters'
import type { Person } from './passkeys'

export type DictationView = { state: 'waiting' } | { state: 'done'; /** Null: the spoken words stay. */ text: string | null }

export async function askTidy(db: CoworkerDb, who: Person, spoken: string, now = new Date()): Promise<string | null> {
  const text = noHidden(spoken, ' ').trim()
  if (text === '' || text.length > MOST_SPOKEN) return null
  const id = randomUUID()
  await db.tx(async (q) => {
    // A newer one takes the place of the older one. Whoever still waits for that keeps the spoken words.
    await q(`DELETE FROM "CoworkerDictation" WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId)
    await q(`INSERT INTO "CoworkerDictation" ("id","organizationId","userId","spoken","createdAt") VALUES ($1,$2,$3,$4,$5::timestamptz) ON CONFLICT ("organizationId","userId") DO UPDATE SET "id" = $1, "spoken" = $4, "tidy" = NULL, "status" = 'waiting', "createdAt" = $5::timestamptz`, id, who.orgId, who.userId, text, now.toISOString())
  })
  return id
}

/** Fetched once: with the answer the row is gone. One that is not there any more has nothing to offer. */
export function tidied(db: CoworkerDb, who: Person, id: string): Promise<DictationView> {
  return db.tx(async (q) => {
    const [d] = await q<{ status: string; tidy: string | null }>(`SELECT "status","tidy" FROM "CoworkerDictation" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 FOR UPDATE`, who.orgId, who.userId, id)
    if (!d) return { state: 'done', text: null }
    if (d.status !== 'done') return { state: 'waiting' }
    await q(`DELETE FROM "CoworkerDictation" WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, id)
    return { state: 'done', text: d.tidy }
  })
}

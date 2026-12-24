/**
 * What a job was offered at its start never changes. A skill the person accepts or changes while a job is still going
 * comes in as one message of Forge at a fixed place of the talk, so a second run reads the same.
 */
import { randomUUID } from 'node:crypto'

import type { Query } from './db'
import { labelRank } from './labels'
import type { Person } from './passkeys'
import { changedLines } from './skill-check'
import { chooseSkills } from './skill-choose'
import type { Skill } from './skills'
import { FINISHED } from './wake'
import { asData } from './words'

const MOST_CHANGES = 3000
interface OpenJob { id: string; goal: string; label: number; own: boolean | null; readNote: string | null; readSkill: boolean }

/** Only jobs of the one who accepted it, and only those that read this skill or that it fits. How many heard it. */
export async function tellOpenJobs(q: Query, who: Person, s: Skill, now: Date): Promise<number> {
  const jobs = await q<OpenJob>(
    `SELECT j."id", j."goal", j."label", (SELECT m."isPrivate" FROM "CoworkerModel" m WHERE m."id" = j."modelId" AND m."organizationId" IN ($1, '*') LIMIT 1) AS "own", u."noteId" AS "readNote", (u."skillId" IS NOT NULL) AS "readSkill"
     FROM "CoworkerJob" j LEFT JOIN "CoworkerSkillUse" u ON u."organizationId" = $1 AND u."jobId" = j."id" AND u."skillId" = $4 AND u."how" <> 'offered'
     WHERE j."organizationId" = $1 AND j."userId" = $2 AND j."parentJobId" IS NULL AND NOT j."status" = ANY($3::text[]) AND j."offered" IS NOT NULL
       AND COALESCE(j."standing"->>'kind', '') NOT IN ('learn','trial','wording','book') AND j."id" IS DISTINCT FROM (SELECT n."jobId" FROM "CoworkerNote" n WHERE n."id" = $5) ORDER BY j."createdAt" LIMIT 20 FOR UPDATE OF j`,
    who.orgId, who.userId, FINISHED, s.skillId, s.id)
  let told = 0
  for (const j of jobs) {
    // On a model outside the firm a job hears nothing that is more private than itself.
    if (j.own !== true && labelRank(s.label) > j.label) continue
    if (j.readSkill ? j.readNote === s.id : chooseSkills(j.goal, [s]).length === 0) continue
    const text = j.readSkill ? await changeNote(q, who, s, j.readNote) : `The person has just accepted a new written way of working:\n${asData({ id: s.id, name: s.name, useWhen: s.useWhen })}\nIf it fits what is still to do, read it with skills__read. What is done already stays as it is.`
    await q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","turn","createdAt","news") VALUES ($1,$2,$3,'news',$4,NULL,$5::timestamptz,$6::jsonb)`, randomUUID(), who.orgId, j.id, text, now.toISOString(), JSON.stringify({ step: null, state: 'done' }))
    await q(`UPDATE "CoworkerJob" SET "label" = GREATEST("label", $3::smallint) WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, j.id, labelRank(s.label))
    told += 1
  }
  return told
}

/** The whole difference in one message. When that is too much, it is read again. */
async function changeNote(q: Query, who: Person, s: { id: string; skillId: string; name: string; steps: string }, readNote: string | null): Promise<string> {
  const [v] = await q<{ steps: string }>(`SELECT "steps" FROM "CoworkerSkillVersion" WHERE "organizationId" = $1 AND "skillId" = $2 AND "noteId" = $3`, who.orgId, s.skillId, readNote)
  const changes = v ? changedLines(v.steps, s.steps).map((c) => ({ ...(c.was ? { was: c.was } : {}), ...(c.now ? { now: c.now } : { now: '(left out)' }) })) : []
  const said = JSON.stringify(changes)
  const what = changes.length > 0 && said.length <= MOST_CHANGES ? `What is new in it:\n${asData(changes)}` : `Read it again with skills__read: ${asData({ id: s.id, name: s.name })}`
  return `The person has just changed the way of working ${asData(s.name)} that you read. ${what}\nWork that way from here on. What is done already stays as it is.`
}

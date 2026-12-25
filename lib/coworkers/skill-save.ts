/**
 * Before a skill a coworker wrote goes to the person. A correction mends the skill that was used before a new one is made;
 * a new version may not quietly lose a rule or much of its text. The coworker is sent back once, with what is missing. The
 * second time it goes to the person as it is, with what got lost shown on the card: they decide, nobody else.
 */
import { blankFault, MAX_BLANKS } from './blanks'
import { isCorrection, wantsKept } from './correction'
import type { Query } from './db'
import type { Person } from './passkeys'
import { alike, lostTooMuch, rulesLost } from './skill-check'
import { skillsFor, type Skill, type SkillInput } from './skills'

/** The beginning of every such answer. It is how the second try is known, also after a restart. */
const AGAIN = 'look-again: '
/** Two ways of working are about the same when this much of what they say is the same. */
const SAME = 0.7

interface JobRow { id: string; goal: string; standing: { kind?: string; jobId?: string; skill?: string } | null }

/** null: it may go to the person. Else what the coworker should do first. */
export async function repairFirst(q: Query, who: Person & { jobId: string }, a: SkillInput): Promise<string | null> {
  const fault = blankFault(`${a.name}\n${a.useWhen}\n${a.steps}`)
  if (fault) return fault === 'broken-blank' ? 'broken-blank: a blank is a short name in curly brackets, such as {client}. It may say what belongs there (text, date, number, amount or choices) and what is usual: {last day: date}, {tone: formal | friendly = formal}. Describe each only once, and use such brackets for nothing else' : `too-many-blanks: at most ${MAX_BLANKS}`
  const [job] = await q<JobRow>(`SELECT "id","goal","standing" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3`, who.orgId, who.jobId, who.userId)
  if (!job) return 'not-found'
  const refused = await q<{ name: string | null }>(`SELECT "body"->>'name' AS "name" FROM "CoworkerOffer" WHERE "organizationId" = $1 AND "userId" = $2 AND "kind" IN ('skill','skill-change') AND "status" = 'no' AND "body" ? 'name' ORDER BY "createdAt" DESC LIMIT 200`, who.orgId, who.userId)
  const all = await skillsFor(q, who)
  const now = all.find((s) => s.name.toLowerCase() === a.name.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()) ?? null
  const said = await wordsOf(q, who, who.jobId)
  if (!now && job.standing?.kind !== 'learn' && ![job.goal, ...said].some(wantsKept) && refused.some((r) => r.name !== null && alike(r.name, `${a.name} ${a.useWhen}`) >= SAME)) return 'said-no-before: the person did not want this kept. Leave it'
  const told = await q(`SELECT 1 AS x FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = 'skills' AND "action" = 'save' AND "status" = 'failed' AND left("reason", ${AGAIN.length}) = $3 LIMIT 1`, who.orgId, who.jobId, AGAIN)
  if (told.length > 0) return null
  if (!now) {
    const mend = await toMend(q, who, job, all)
    return mend && `${AGAIN}this work was done by the skill "${mend.name}" and then corrected. Mend that one before you make a new one: the same name, its whole text, with only the correction worked in`
  }
  const lost = rulesLost(now.steps, a.steps)
  const lines = [...lost.missing.map((r) => `left out: ${r}`), ...lost.weaker.map((w) => `made weaker: ${w.was}`)].slice(0, 5)
  if (lines.length === 0 && !lostTooMuch(now.steps, a.steps)) return null
  return `${AGAIN}the new text of "${now.name}" ${lines.length > 0 ? `loses rules of the old one. ${lines.join(' | ').slice(0, 900)}` : 'is much shorter than the old one'}. Write the whole text again and change only what the correction is about`
}

const wordsOf = async (q: Query, who: Person, jobId: string): Promise<string[]> => (await q<{ text: string }>(`SELECT "text" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" = 'person' ORDER BY "seq" LIMIT 200`, who.orgId, jobId)).map((m) => m.text)

/** The skill this work was done by, when the person corrected the work afterwards. */
async function toMend(q: Query, who: Person, job: JobRow, all: readonly Skill[]): Promise<Skill | null> {
  const from = job.standing?.kind === 'learn' && job.standing.jobId ? job.standing.jobId : job.id
  const used = await q<{ skillId: string; at: Date }>(`SELECT "skillId","at" FROM "CoworkerSkillUse" WHERE "organizationId" = $1 AND "jobId" = $2 AND "userId" = $3 AND "how" IN ('read','chosen') ORDER BY ("how" = 'chosen') DESC, "at" DESC`, who.orgId, from, who.userId)
  if (used.length === 0) return null
  if (!(await wordsOf(q, who, from)).some(isCorrection)) return null
  return used.map((u) => all.find((s) => s.skillId === u.skillId)).find((s) => s !== undefined) ?? null
}

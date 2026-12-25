/** The second half of forgetting: takes the words out of finished jobs, one job at a time, knowing them only by their sums. */
import type { CoworkerDb, Query } from './db'
import { JOB_FAMILY } from './job-family'
import { HELD, holdsFast } from './keep'
import { allEnded, cleanEnded, secretOf, type ForgottenDb } from './memory-forget'
import { dropSetups } from './memory-setups'
import { alsoWipeLooks, wipeStored, withEnded } from './memory-stored'
import { same, wipeAny, wipeText, type Form, type Trace } from './memory-trace'
import { firstWords } from './title'
import { FINISHED } from './wake'
import { isRecord } from './words'

/** Wipes the jobs that are ready for it. Each in its own step, so a crash in between loses nothing. Returns how many. */
export async function wipeJobs(db: CoworkerDb, now: () => number, most = 200, orgId: string | null = null): Promise<number> {
  const [bad, faults]: [string[], unknown[]] = [[], []]
  for (let n = 0; ; ) {
    const at: { job: string | null } = { job: null }
    try {
      if (n >= most || !(await db.tx((q) => wipeNext(q, now, orgId, bad, at)))) { if (faults.length > 0) throw faults[0]; return n }
      n++
    } catch (e) {
      // One that cannot be wiped must not keep the others waiting. It is tried again next time, and the fault is told at the end.
      if (at.job === null || bad.includes(at.job)) throw e
      bad.push(at.job)
      faults.push(e)
    }
  }
}

/** What the person ended after they had something forgotten: their own words in it go then. */
export async function wipeWhatEnded(db: CoworkerDb, now: () => number): Promise<void> {
  for (const who of await db.tx(withEnded)) await db.tx((q) => cleanEnded(q, who, new Date(now())))
}

/** An order to a PC that is under way comes back with words in it. After a day nobody waits for it. A check that was cut off never ends by itself. */
const READY = `NOT EXISTS (SELECT 1 FROM "CoworkerCommand" c WHERE c."organizationId" = j."organizationId" AND c."jobId" = j."id" AND c."createdAt" > $3::timestamptz - interval '1 day' AND (c."status" NOT IN ('ready','done','failed','unsure','cancelled') OR (c."status" = 'ready' AND c."expiresAt" > $3::timestamptz)))`
const CUT_OFF = `(j."checkId" IS NOT NULL AND j."deadlineAt" < $3::timestamptz)`

/** Kept on purpose, it or the job it helps: it waits until that ends. */
const KEPT = `EXISTS (WITH RECURSIVE up AS (SELECT j."id", j."parentJobId", j."userId" UNION SELECT p."id", p."parentJobId", p."userId" FROM "CoworkerJob" p JOIN up ON p."id" = up."parentJobId" WHERE p."organizationId" = j."organizationId") SELECT 1 FROM up WHERE ${HELD('up').replaceAll('$1', 'j."organizationId"')})`

async function wipeNext(q: Query, now: () => number, orgId: string | null, not: readonly string[], at: { job: string | null }): Promise<boolean> {
  at.job = null
  const [next] = await q<{ jobId: string; organizationId: string }>(
    `SELECT f."jobId", f."organizationId" FROM "CoworkerForgetJob" f JOIN "CoworkerJob" j ON j."id" = f."jobId" AND j."organizationId" = f."organizationId" WHERE ($1::text IS NULL OR f."organizationId" = $1) AND (${allEnded('j', '$2')} OR ${CUT_OFF}) AND ${READY} AND NOT ${KEPT} AND NOT f."jobId" = ANY($4::text[]) ORDER BY f."jobId" LIMIT 1 FOR UPDATE OF f SKIP LOCKED`, orgId, FINISHED, new Date(now()).toISOString(), not)
  if (!next) return false
  at.job = next.jobId
  // A hold that is being set just now counts too.
  await holdsFast(q, next.organizationId)
  if ((await q(`SELECT 1 AS x FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" = $2 AND ${KEPT}`, next.organizationId, next.jobId)).length > 0) return true
  const [job] = await q<{ status: string; cutOff: boolean }>(`SELECT "status", COALESCE("checkId" IS NOT NULL AND "deadlineAt" < $3::timestamptz, false) AS "cutOff" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, next.organizationId, next.jobId, new Date(now()).toISOString())
  // Written to again a moment ago: it waits for its end.
  if (!job || !(FINISHED.includes(job.status) || job.cutOff)) return false
  const rows = await q<ForgottenDb & { linked: boolean }>(`SELECT g.*, f."linked" FROM "CoworkerForgetJob" f JOIN "CoworkerForgotten" g ON g."id" = f."forgottenId" WHERE f."organizationId" = $1 AND f."jobId" = $2`, next.organizationId, next.jobId)
  await wipeJob(q, next.organizationId, next.jobId, rows, new Date(now()))
  await alsoWipeLooks(q, next.organizationId, next.jobId)
  await q(`DELETE FROM "CoworkerForgetJob" WHERE "organizationId" = $1 AND "jobId" = $2 AND "forgottenId" = ANY($3::text[])`, next.organizationId, next.jobId, rows.map((r) => r.id))
  return true
}

/** These hand on what was remembered or said. In what the other tools read, one rare word proves nothing. */
const HANDS_ON = ['memory', 'knowledge', 'skills', 'team', 'person', 'plan', 'results']

async function wipeJob(q: Query, orgId: string, jobId: string, forgotten: ReadonlyArray<ForgottenDb & { linked: boolean }>, now: Date): Promise<void> {
  const sum = await secretOf(q, orgId)
  const trace = (g: ForgottenDb, linked: boolean): Trace => ({ values: new Set(g.values), rare: new Set(g.rare), words: new Set(g.words), need: g.need, linked })
  const all = forgotten.map((g) => trace(g, g.linked))
  // A project's or the firm's note was only handed over: what people typed and got as an answer stays theirs.
  const own = forgotten.filter((g) => g.scope === 'me').map((g) => trace(g, g.linked))
  const read = forgotten.filter((g) => g.scope === 'me').map((g) => trace(g, false))
  const text = (v: string | null, t: readonly Trace[]): string | null => (v === null ? null : wipeText(v, t, sum))
  const form = (v: unknown, t: readonly Trace[], how: Form): string | null => (v === null || v === undefined ? null : JSON.stringify(wipeAny(v, t, sum, how)))
  const mine = [orgId, jobId] as const

  const [j] = await q<{ goal: string; title: string | null; statusReason: string | null; answer: string | null; remembered: string | null; method: string | null; give: string[] | null; fields: unknown; brought: unknown; shownBy: unknown; offered: unknown; books: unknown; registers: unknown; standing: unknown; handOn: unknown }>(`SELECT * FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2`, ...mine)
  if (!j) return
  const goal = wipeText(j.goal, own, sum)
  let typed = goal !== j.goal
  await q(
    `UPDATE "CoworkerJob" SET "goal" = $3, "statusReason" = $4, "answer" = $5, "remembered" = $6, "method" = $7, "fields" = $8::jsonb, "brought" = $9::jsonb, "give" = $10::text[], "title" = $11, "shownBy" = $12::jsonb, "offered" = $13::jsonb, "books" = $14::jsonb, "standing" = $15::jsonb, "handOn" = $16::jsonb, "registers" = $17::jsonb WHERE "organizationId" = $1 AND "id" = $2`,
    ...mine, goal, text(j.statusReason, own), text(j.answer, own), text(j.remembered, all), text(j.method, read), form(j.fields, own, 'stored'), form(j.brought, own, 'stored'), j.give?.map((g) => wipeText(g, own, sum)) ?? null,
    // A title is one short thought: with a word of it gone, the first words of the request are its title.
    j.title === null || wipeText(j.title, own, sum) === j.title ? j.title : firstWords(goal), form(j.shownBy, own, 'stored'),
    // Skills, documents and registers that were offered to it, what the repeating job told it, and what it hands on to the next run.
    ...[j.offered, j.books, j.standing, j.handOn, j.registers].map((v) => form(v, own, 'stored')))
  await dropSetups(q, orgId, jobId, (words) => wipeText(words, own, sum) !== words)

  for (const m of await q<{ id: string; text: string; drops: string[] | null; extra: string | null }>(`SELECT "id","text","drops","extra" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2`, ...mine)) {
    const [words, drops] = [wipeText(m.text, own, sum), m.drops?.map((d) => wipeText(d, own, sum)) ?? null]
    const extra = text(m.extra, all)
    typed ||= words !== m.text
    if (words !== m.text || extra !== m.extra || !same(drops, m.drops)) await q(`UPDATE "CoworkerMessage" SET "text" = $3, "drops" = $4::text[], "extra" = $5 WHERE "organizationId" = $1 AND "id" = $2`, orgId, m.id, words, drops, extra)
  }
  const refused = new Set((await q<{ k: string }>(`SELECT "requestKey" AS k FROM "CoworkerRefused" WHERE "organizationId" = $1 AND "jobId" = $2`, ...mine)).map((r) => r.k))
  for (const c of await q<{ id: string; requestKey: string; answer: unknown; reason: string | null }>(`SELECT "id","requestKey","answer","reason" FROM "CoworkerModelCall" WHERE "organizationId" = $1 AND "jobId" = $2`, ...mine)) {
    const answer = emptyRefused(wipeAny(c.answer, all, sum, 'stored'), c.requestKey, refused, (v) => !same(wipeAny(v, all, sum, 'loose'), v))
    const reason = text(c.reason, all)
    if (!same([answer, reason], [c.answer, c.reason])) await q(`UPDATE "CoworkerModelCall" SET "answer" = $3::jsonb, "reason" = $4 WHERE "organizationId" = $1 AND "id" = $2`, orgId, c.id, answer === null ? null : JSON.stringify(answer), reason)
  }
  for (const r of await q<{ requestKey: string; message: string }>(`SELECT "requestKey","message" FROM "CoworkerRefused" WHERE "organizationId" = $1 AND "jobId" = $2`, ...mine)) {
    const message = wipeText(r.message, all, sum)
    if (message !== r.message) await q(`UPDATE "CoworkerRefused" SET "message" = $4 WHERE "organizationId" = $1 AND "jobId" = $2 AND "requestKey" = $3`, ...mine, r.requestKey, message)
  }
  // An action that may still turn out to have happened is looked up by what it was asked with: it is left until then.
  for (const a of await q<{ id: string; tool: string; args: unknown; summary: string; result: unknown; words: string | null; fitWhy: string | null; cover: unknown; nowhere: string[]; proof: string | null; wayBack: unknown; reason: string | null; notes: unknown }>(
    `SELECT "id","tool","args","summary","reason","result","words","fitWhy","cover","nowhere","proof","wayBack","notes" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND ("status" IN ('done','failed','rejected','expired','cancelled','refused') OR ("status" = 'unsure' AND "lookAt" IS NULL))`, ...mine)) {
    const t = a.tool === 'memory' || a.tool === 'knowledge' ? all : own
    const next = { args: wipeAny(a.args, t, sum, 'asked'), summary: wipeText(a.summary, t, sum), result: wipeAny(a.result, HANDS_ON.includes(a.tool) ? t : read, sum, 'loose'), words: text(a.words, own), fitWhy: text(a.fitWhy, own), cover: wipeAny(a.cover, own, sum, 'stored'), nowhere: a.nowhere.map((n) => wipeText(n, t, sum)),
      // Why it did not work can say what was asked: "no-such-file: …".
      reason: text(a.reason, t),
      // The way back would write the forgotten words again, so it goes whole. So do the proof and what was found out before the yes.
      proof: text(a.proof, t) === a.proof ? a.proof : null, wayBack: same(wipeAny(a.wayBack, t, sum, 'loose'), a.wayBack) ? a.wayBack : null, notes: same(wipeAny(a.notes, t, sum, 'loose'), a.notes) ? a.notes : null }
    if (same(next, { args: a.args, summary: a.summary, result: a.result, words: a.words, fitWhy: a.fitWhy, cover: a.cover, nowhere: a.nowhere, reason: a.reason, proof: a.proof, wayBack: a.wayBack, notes: a.notes })) continue
    typed ||= t === own && !same([next.args, next.words], [a.args, a.words])
    // The guard wants a new time for each wiping, also when two things are forgotten in one moment.
    await q(
      `UPDATE "CoworkerAction" SET "args" = $3::jsonb, "summary" = $4, "result" = $5::jsonb, "words" = $6, "fitWhy" = $7, "cover" = $8::jsonb, "wipedAt" = GREATEST($9::timestamptz, "wipedAt" + interval '1 millisecond'), "nowhere" = $10::text[], "proof" = $11, "wayBack" = $12::jsonb, "reason" = $13, "notes" = $14::jsonb WHERE "organizationId" = $1 AND "id" = $2`,
      orgId, a.id, JSON.stringify(next.args), next.summary, next.result === null ? null : JSON.stringify(next.result), next.words, next.fitWhy, next.cover === null ? null : JSON.stringify(next.cover), now.toISOString(), next.nowhere, next.proof, next.wayBack === null ? null : JSON.stringify(next.wayBack), next.reason, next.notes === null ? null : JSON.stringify(next.notes))
  }
  for (const l of await q<{ id: string; quote: string }>(`SELECT "id","quote" FROM "CoworkerLimit" WHERE "organizationId" = $1 AND "jobId" = $2`, ...mine)) {
    if (wipeText(l.quote, own, sum) !== l.quote) await q(`DELETE FROM "CoworkerLimit" WHERE "organizationId" = $1 AND "id" = $2`, orgId, l.id)
  }
  // Orders to the person's PC are signed, so a word cannot be taken out: one that is over and holds it goes whole.
  for (const c of await q<{ id: string; body: unknown; result: unknown }>(`SELECT "id","body","result" FROM "CoworkerCommand" WHERE "organizationId" = $1 AND "jobId" = $2`, ...mine)) {
    if (!same(wipeAny([c.body, c.result], read, sum, 'loose'), [c.body, c.result])) await q(`DELETE FROM "CoworkerCommand" WHERE "organizationId" = $1 AND "id" = $2`, orgId, c.id)
  }
  for (const c of await q<{ card: unknown }>(`SELECT "card" FROM "CoworkerJobCard" WHERE "organizationId" = $1 AND "jobId" = $2`, ...mine)) {
    const card = wipeAny(c.card, own, sum, 'stored')
    if (!same(card, c.card)) await q(`UPDATE "CoworkerJobCard" SET "card" = $3::jsonb, "sound" = NULL WHERE "organizationId" = $1 AND "jobId" = $2`, ...mine, JSON.stringify(card))
  }
  await wipeStored(q, orgId, jobId, { own, read, sum }, now)
  // Plain sums of what was typed, word by word: anyone could try a word on them. Helpers got them all. From now on this talk asks once more before it sends something out.
  if (typed) await q(`${JOB_FAMILY} DELETE FROM "CoworkerKnownValue" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM family)`, ...mine)
  // The bell shows the first words of the task. That table is Forge's own.
  const [bell] = await q<{ there: boolean }>(`SELECT to_regclass('"Notification"') IS NOT NULL AS there`)
  if (bell?.there) for (const b of await q<{ id: string; body: string | null }>(`SELECT "id","body" FROM "Notification" WHERE "organizationId" = $1 AND "linkTo" = $2`, orgId, `/dashboard/coworkers?job=${encodeURIComponent(jobId)}`)) {
    if (b.body && wipeText(b.body, own, sum) !== b.body) await q(`UPDATE "Notification" SET "body" = $3 WHERE "organizationId" = $1 AND "id" = $2`, orgId, b.id, wipeText(b.body, own, sum))
  }
}

/** What the gate said no to was never done, so nothing has to add up any more: also the names of its fields may go. In a step that was done they stay, the database guards them. */
function emptyRefused(answer: unknown, key: string, refused: ReadonlySet<string>, holds: (v: unknown) => boolean): unknown {
  if (!isRecord(answer) || !Array.isArray(answer.toolCalls)) return answer
  const turn = key.replace(/b$/, '')
  return { ...answer, toolCalls: answer.toolCalls.map((c: unknown, i) => (isRecord(c) && refused.has(`${turn}c${i}`) && holds(c.args) ? { ...c, args: '{}' } : c)) }
}

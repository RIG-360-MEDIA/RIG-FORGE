/**
 * Forgetting for real. The note goes with all its versions, and so do its copies: what jobs were told at the start, what
 * coworkers looked up, wrote and stored, shortened talks, and what the person typed. A job at work is wiped when it ends:
 * until then a second run of it must read the same. The firm's record cannot be changed; what stands there is counted
 * and said. After the first step no words are kept, only keyed sums, so the rest can be done later or after a crash.
 */
import { randomBytes, randomUUID } from 'node:crypto'

import type { Query } from './db'
import { HELD, onHold } from './keep'
import { capitals, contentMarks, isCommon, marksOf, plainValues, same, subjectMark, summer, wipeAny, wipeText, wordMark, type Sum, type Trace } from './memory-trace'
import { subjectOf } from './memory-pick'
import { jobsSetUpWith } from './memory-setups'
import { wordsOf } from './memory-sound'
import { lookAgainAtEnded, REPEATS, stillKept, storedIn, wipeEnded, wordsOfRepeat, type Repeat, type StillKept } from './memory-stored'
import { pageTables } from './memory-stored-work'
import type { NoteDb } from './notes'
import type { Person } from './passkeys'
import { FINISHED } from './wake'

/** Where else a note stands, for the page to show before it is forgotten. */
export interface NotePlaces {
  /** Talks that will be cleaned at once, and jobs at work that are cleaned when they end. */
  talks: number; atWork: number
  /** Of these, talks that are kept on purpose. They are cleaned when that ends. */
  held: number
  /** These are left as they are: the person decides about each. */
  files: string[]; repeats: Array<{ id: string; goal: string }>; otherNotes: Array<{ id: string; topic: string }>; coworkers: string[]; pages: string[]; reminders: string[]
  /** Made by the person in other places: addresses that start jobs, calls that wait, "ask me first", words for the microphone, recordings, PCs, rules for emails, emails held back, awaited answers, skills, learned documents, boards, reminders with dates. */
  kept: StillKept[]
  /** Lines of the firm's record that hold it. They cannot be changed. */
  record: number
}
export interface ForgottenDb { id: string; scope: string; userId: string; values: string[]; rare: string[]; words: string[]; need: number }
interface Read { marks: ReturnType<typeof marksOf>; rare: string[]; raw: string[]; linked: string[]; others: string[]; /** Found in what the other parts keep. */ stored: string[] }

export async function secretOf(q: Query, orgId: string): Promise<Sum> {
  await q(`INSERT INTO "CoworkerMemoryKey" ("organizationId","secret") VALUES ($1,$2) ON CONFLICT DO NOTHING`, orgId, randomBytes(32).toString('base64'))
  const [k] = await q<{ secret: string }>(`SELECT "secret" FROM "CoworkerMemoryKey" WHERE "organizationId" = $1`, orgId)
  return summer(k!.secret)
}

/** The whole family of the jobs given: who asked, and every helper. */
const FAMILY = `WITH RECURSIVE up AS (SELECT "id","parentJobId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = ANY($2::text[]) UNION SELECT p."id", p."parentJobId" FROM "CoworkerJob" p JOIN up ON up."parentJobId" = p."id" WHERE p."organizationId" = $1),
  tree AS (SELECT "id" FROM up WHERE "parentJobId" IS NULL UNION SELECT c."id" FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)`
/** The job and everything it belongs to has ended, and no card of it is open: an undo can wait for a yes after the end. `done`: the place of the list of end states. */
export const allEnded = (j: string, done: string): string => `NOT EXISTS (WITH RECURSIVE up AS (SELECT ${j}."id", ${j}."parentJobId" UNION SELECT p."id", p."parentJobId" FROM "CoworkerJob" p JOIN up ON up."parentJobId" = p."id" WHERE p."organizationId" = ${j}."organizationId"),
  tree AS (SELECT "id" FROM up WHERE "parentJobId" IS NULL UNION SELECT c."id" FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = ${j}."organizationId") SELECT 1 FROM "CoworkerJob" x WHERE x."id" IN (SELECT "id" FROM tree) AND NOT x."status" = ANY(${done}::text[])
  UNION ALL SELECT 1 FROM "CoworkerAction" o WHERE o."organizationId" = ${j}."organizationId" AND o."jobId" IN (SELECT "id" FROM tree) AND o."undoes" IS NOT NULL AND o."status" IN ('waiting','approved','running'))`
/** The text is made small once, not once for each word: a page can be a million letters. */
const ANY_WORD = (text: string): string => `EXISTS (SELECT 1 FROM (SELECT lower(${text}) AS t OFFSET 0) x, unnest($3::text[]) w WHERE strpos(x.t, w) > 0)`

/** What the note says and which jobs hold it. Reads only. `had`: what was found a moment ago in the same step. The pages somebody read are many, and are not searched twice for the same words. */
/** Jobs that were only told the name of a note of the project or the firm: "there are also notes on …". $3 the name. */
const saysName = (text: string): string => `(strpos(${text} || E'\\n', E'\\n- ' || $3::text || E'\\n') > 0 OR strpos(${text}, 'among them: ' || $3::text) > 0 OR strpos(${text}, '; ' || $3::text) > 0)`
const NAMED_IN = `SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND ${saysName('"remembered"')} UNION SELECT "jobId" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "extra" IS NOT NULL AND ${saysName('"extra"')}`

async function look(q: Query, n: NoteDb, versions: readonly NoteDb[], had: Read | null = null): Promise<Read> {
  const texts = [...versions.map((v) => v.text), ...versions.flatMap((v) => (v.quote ? [v.quote] : []))]
  const names = await q<{ name: string | null }>(`SELECT "name" FROM "User" WHERE "organizationId" = $1 UNION SELECT "name" FROM "Project" WHERE "organizationId" = $1`, n.organizationId)
  const known = new Set(names.flatMap((x) => wordsOf(x.name ?? '')).map(wordMark))
  const marks = marksOf(n.topic, texts, known)
  const ids = versions.map((v) => v.id)
  const from = await q<{ id: string }>(
    `SELECT "jobId" AS id FROM "CoworkerNoteUse" WHERE "organizationId" = $1 AND "noteId" = ANY($2::text[]) UNION SELECT "jobId" FROM "CoworkerNote" WHERE "organizationId" = $1 AND "id" = ANY($2::text[]) AND "jobId" IS NOT NULL${n.scope === 'me' ? '' : ` UNION ${NAMED_IN}`}`, n.organizationId, ids, ...(n.scope === 'me' ? [] : [n.topic]))
  const linked = (await q<{ id: string }>(`${FAMILY} SELECT "id" FROM tree`, n.organizationId, from.map((f) => f.id))).map((r) => r.id)
  const all = [n.topic, ...texts].join('\n')
  const said = subjectOf(all).filter((w) => !known.has(wordMark(w)))
  const own = said.filter((w) => w.length >= 4 && !/^\d+$/.test(w) && !isCommon(w))
  // A word the person also uses in other talks is no sign of this note.
  const often = n.scope !== 'me' || own.length === 0 ? [] : await q<{ w: string }>(
    `SELECT w FROM unnest($3::text[]) w WHERE (SELECT count(*) FROM (SELECT 1 FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."userId" = $2 AND j."parentJobId" IS NULL AND NOT j."id" = ANY($4::text[]) AND strpos(lower(j."goal"), w) > 0 LIMIT 3) x) > 1`, n.organizationId, n.userId, own, linked)
  const rare = own.filter((w) => !often.some((o) => o.w === w))
  const big = new Set(capitals(all).map((c) => c.toLowerCase()))
  const values = [...new Set([...marks.values, ...rare.filter((w) => big.has(w)).map(wordMark)])]
  // The letters as they were typed: only to choose which other talks to open. Each is then judged by its sentences.
  const raw = [...new Set([...said.filter((w) => w.length >= 3), ...plainValues(all).map((v) => v.slice(2))].map((w) => w.toLowerCase()))].slice(0, 40)
  const others = n.scope !== 'me' || raw.length === 0 ? [] : (await q<{ id: string }>(
    `SELECT j."id" FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."userId" = $2 AND NOT j."id" = ANY($4::text[]) AND (
       ${ANY_WORD(`concat_ws(' ', j."goal", j."title", j."answer", j."statusReason", j."remembered", j."method", j."fields"::text, j."brought"::text, j."give"::text, j."shownBy"::text)`)}
       OR EXISTS (SELECT 1 FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" = j."id" AND ${ANY_WORD('m."text"')})
       OR EXISTS (SELECT 1 FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" = j."id" AND ${ANY_WORD(`concat_ws(' ', a."args"::text, a."summary", a."reason", a."words", a."result"::text, a."fitWhy", a."cover"::text, a."nowhere"::text, a."proof", a."wayBack"::text, a."notes"::text)`)})
       OR EXISTS (SELECT 1 FROM "CoworkerRefused" r WHERE r."organizationId" = $1 AND r."jobId" = j."id" AND ${ANY_WORD('r."message"')})
       OR EXISTS (SELECT 1 FROM "CoworkerModelCall" c WHERE c."organizationId" = $1 AND c."jobId" = j."id" AND ${ANY_WORD(`concat_ws(' ', c."answer"::text, c."reason")`)}))`, n.organizationId, n.userId, raw, linked)).map((r) => r.id)
  const seen: Trace = { values: new Set(values), rare: new Set(rare.map(wordMark)), words: new Set(marks.words), need: marks.need, linked: false }
  // Also a part of a number: people write one with spaces in it.
  const tells = (w: string): boolean => values.includes(wordMark(w)) || values.some((v) => !v.startsWith('w:') && (v.slice(2) === w || (/^\d{4,}$/.test(w) && v.includes(w))))
  const stored = had && same(had.raw, raw) ? had.stored : n.scope !== 'me' || raw.length === 0 ? [] : await storedIn(q, { orgId: n.organizationId, userId: n.userId }, { raw, telling: raw.filter(tells), need: marks.need })
  const setUp = n.scope !== 'me' || raw.length === 0 ? [] : await jobsSetUpWith(q, { orgId: n.organizationId, userId: n.userId }, raw, (text) => wipeText(text, [seen], (m) => m) !== text)
  return { marks: { ...marks, values }, rare: rare.map(wordMark), raw, linked, stored, others: [...new Set([...others, ...[...stored, ...setUp].filter((id) => !linked.includes(id))])] }
}

const VERSIONS = `SELECT * FROM "CoworkerNote" WHERE "organizationId" = $1 AND "kind" = 'fact' AND ("id" = $2 OR ("status" = 'old' AND "scope" = $3 AND lower("topic") = lower($4) AND "projectId" IS NOT DISTINCT FROM $5 AND ($3 <> 'me' OR "userId" = $6)))
  ORDER BY ("id" = $2) DESC, "changedAt" DESC`

/**
 * Before the note itself is locked. A job is always locked before what belongs to it: one that is just starting holds
 * itself and wants the note, and the other way round the two would wait for each other. Older ones first: a lead before its helpers.
 */
export async function lockJobsOf(q: Query, n: NoteDb): Promise<Read> {
  const versions = await q<NoteDb>(VERSIONS, n.organizationId, n.id, n.scope, n.topic, n.projectId, n.userId)
  const r = await look(q, n, versions)
  await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = ANY($2::text[]) ORDER BY "createdAt", "parentJobId" IS NOT NULL, "id" FOR KEY SHARE`, n.organizationId, [...r.linked, ...r.others])
  return r
}

/** The person of this job left after it, or the firm is leaving: nothing is written down or learned from it any more. */
export const LEFT = (j: string): string => `EXISTS (SELECT 1 FROM "CoworkerLeaving" l WHERE l."organizationId" = ${j}."organizationId" AND ((l."kind" = 'person' AND l."userId" = ${j}."userId" AND l."askedAt" >= ${j}."createdAt") OR (l."kind" = 'firm' AND l."status" <> 'called-off')))`

/** Before the id of a note that was forgotten, in the list of what is gone. An old version that was only tidied up stands there without it: after a restore that must not make anybody forget the note of today. */
export const FORGOT = 'forgotten:'

/** For when a person leaves, and when it is done again after a restore. A skill has no copies to look for. */
export async function forgetById(q: Query, orgId: string, noteId: string, now: Date): Promise<void> {
  const find = async (lock: string): Promise<NoteDb | undefined> => (await q<NoteDb>(`SELECT * FROM "CoworkerNote" WHERE "organizationId" = $1 AND "id" = $2 AND "kind" = 'fact' ${lock}`, orgId, noteId))[0]
  const seen = await find('')
  const found = seen && (await lockJobsOf(q, seen))
  const n = found && (await find('FOR UPDATE'))
  if (n) await forgetNote(q, n, now, null, found)
}

/** Inside the caller's transaction, with the note locked and the person's right checked. `byJob`: the job in which it was asked for. `had`: what `lockJobsOf` found. */
export async function forgetNote(q: Query, n: NoteDb, now: Date, byJob: string | null, had: Read | null): Promise<void> {
  const versions = await q<NoteDb>(`${VERSIONS} FOR UPDATE`, n.organizationId, n.id, n.scope, n.topic, n.projectId, n.userId)
  const r = await look(q, n, versions, had)
  const sum = await secretOf(q, n.organizationId)
  const trace: Trace = { values: new Set(r.marks.values.map(sum)), rare: new Set(r.rare.map(sum)), words: new Set(r.marks.words.map(sum)), need: r.marks.need, linked: true }
  const linked = [...new Set([...r.linked, ...(byJob ? [byJob] : [])])]
  // The messages it was said in: nothing is learned from them again, in whatever words.
  const talks = await q<{ id: string; text: string }>(
    `SELECT "id","text" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = ANY($2::text[]) AND "role" = 'person' UNION ALL SELECT 'goal:' || "id", "goal" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, n.organizationId, linked)
  const sources = talks.filter((m) => wipeText(m.text, [trace], sum) !== m.text).map((m) => m.id)
  const id = randomUUID()
  await q(
    `INSERT INTO "CoworkerForgotten" ("id","organizationId","scope","userId","projectId","subject","values","rare","words","need","sources","at") VALUES ($1,$2,$3,$4,$5,$6,$7::text[],$8::text[],$9::text[],$10::int,$11::text[],$12::timestamptz)`,
    id, n.organizationId, n.scope, n.userId, n.projectId, sum(r.marks.subject), [...trace.values], [...trace.rare], [...trace.words], trace.need, sources, now.toISOString())
  await q(`INSERT INTO "CoworkerForgetJob" ("organizationId","jobId","forgottenId","linked") SELECT $1, j, $2, j = ANY($4::text[]) FROM unnest($3::text[]) j ON CONFLICT DO NOTHING`, n.organizationId, id, [...new Set([...linked, ...r.others])], linked)
  const ids = versions.map((v) => v.id)
  // Whoever is at work with it now hears that it was taken back. The line is wiped with the rest when the job ends.
  for (const j of await q<{ id: string }>(`SELECT DISTINCT u."jobId" AS id FROM "CoworkerNoteUse" u JOIN "CoworkerJob" j ON j."id" = u."jobId" AND j."organizationId" = $1 WHERE u."organizationId" = $1 AND u."noteId" = ANY($2::text[]) AND NOT j."status" = ANY($3::text[]) AND u."jobId" IS DISTINCT FROM $4`, n.organizationId, ids, FINISHED, byJob)) {
    await q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","turn","createdAt","news") VALUES ($1,$2,$3,'news',$4,NULL,$5::timestamptz,'{"step":null,"state":"done"}'::jsonb)`, randomUUID(), n.organizationId, j.id, `The person took back something you were told to remember: "${n.topic}". Do not use it any more, and do not write it down again.`, now.toISOString())
  }
  // A word that was changed in drafts, and is one of its own.
  await q(`DELETE FROM "CoworkerHabit" WHERE "organizationId" = $1 AND ($2 <> 'me' OR "userId" = $3) AND "kind" = 'word' AND (lower("before") = ANY($4::text[]) OR lower("after") = ANY($4::text[]))`, n.organizationId, n.scope, n.userId, r.raw)
  if (n.scope === 'me') await dropHabits(q, n, (v) => wipeText(v, [{ ...trace, linked: false }], sum) !== v)
  if (n.scope === 'me') { await lookAgainAtEnded(q, { orgId: n.organizationId, userId: n.userId }); await cleanEnded(q, { orgId: n.organizationId, userId: n.userId }, now) }
  await q(`DELETE FROM "CoworkerNoteUse" WHERE "organizationId" = $1 AND "noteId" = ANY($2::text[])`, n.organizationId, ids)
  // Every version: an older copy of the database may hold only an old one. Before the notes go, so it is read first.
  await q(`INSERT INTO "CoworkerGone" ("organizationId","kind","ref") SELECT $1, 'note', $3 || v FROM unnest($2::text[]) v`, n.organizationId, ids, FORGOT)
  await q(`DELETE FROM "CoworkerNote" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, n.organizationId, ids)
}

/** Also a greeting or an ending with the name in it. */
async function dropHabits(q: Query, n: NoteDb, holds: (v: string) => boolean): Promise<void> {
  const rows = await q<{ id: string; before: string; after: string; same: string }>(`SELECT "id","before","after","same" FROM "CoworkerHabit" WHERE "organizationId" = $1 AND "userId" = $2`, n.organizationId, n.userId)
  await q(`DELETE FROM "CoworkerHabit" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, n.organizationId, rows.filter((h) => [h.before, h.after, h.same].some(holds)).map((h) => h.id))
}

/** What the person has ended themselves holds nothing they had forgotten, before or after. */
export async function cleanEnded(q: Query, who: Person, now: Date): Promise<void> {
  // Kept on purpose. The worker comes back to it when that ends.
  if (await onHold(q, who.orgId, { userId: who.userId })) return
  const rows = await q<ForgottenDb & { at: Date }>(`SELECT * FROM "CoworkerForgotten" WHERE "organizationId" = $1 AND "userId" = $2 AND "scope" = 'me'`, who.orgId, who.userId)
  const sum = await secretOf(q, who.orgId)
  await wipeEnded(q, who, (since) => { const t = rows.filter((g) => since === null || g.at >= since).map((g): Trace => ({ values: new Set(g.values), rare: new Set(g.rare), words: new Set(g.words), need: g.need, linked: false })); return { own: t, read: t, sum } }, now)
}

/** Where it stands now. Changes nothing. */
export async function placesOf(q: Query, n: NoteDb): Promise<NotePlaces> {
  const versions = await q<NoteDb>(VERSIONS, n.organizationId, n.id, n.scope, n.topic, n.projectId, n.userId)
  const r = await look(q, n, versions)
  const plain: Sum = (m) => m
  const trace: Trace = { values: new Set(r.marks.values), rare: new Set(r.rare), words: new Set(r.marks.words), need: r.marks.need, linked: false }
  const holds = (text: string | null): boolean => text !== null && wipeText(text, [trace], plain) !== text
  const holdsAny = (v: unknown): boolean => !same(wipeAny(v, [trace], plain, 'loose'), v)
  const jobs = await q<{ id: string; ended: boolean; held: boolean }>(`SELECT "id", ${allEnded('j', '$3')} AS ended, ${HELD('j')} AS held FROM "CoworkerJob" j WHERE "organizationId" = $1 AND "parentJobId" IS NULL AND "checkId" IS NULL AND "id" = ANY($2::text[])`, n.organizationId, [...r.linked, ...r.others], FINISHED)
  const record = await q<{ summary: string }>(`SELECT "summary" FROM "CoworkerRecord" WHERE "organizationId" = $1 AND "jobId" = ANY($2::text[]) AND ${ANY_WORD('"summary"')} LIMIT 5000`, n.organizationId, [...r.linked, ...r.others], r.raw)
  const counted = { talks: jobs.filter((j) => j.ended).length, atWork: jobs.filter((j) => !j.ended).length, held: jobs.filter((j) => j.held).length, record: record.filter((x) => holds(x.summary)).length }
  // A project's note is not looked for in anyone's own things.
  if (n.scope !== 'me') return { ...counted, files: [], repeats: [], otherNotes: [], coworkers: [], pages: [], reminders: [], kept: [] }
  const mine = [n.organizationId, n.userId, r.raw] as const
  const files = await q<{ name: string; text: string | null }>(`SELECT "name","text" FROM "CoworkerFile" WHERE "organizationId" = $1 AND "userId" = $2 AND ${ANY_WORD(`concat_ws(' ', "name", "text")`)} LIMIT 200`, ...mine)
  const repeats = await q<Repeat>(`SELECT * FROM (${REPEATS}) r WHERE ${ANY_WORD(`concat_ws(' ', r."goal", r."watch"::text, r."state"::text, r."openParts"::text, r."lastFault", r."runFault", r."doneWhen", r."notes"::text)`)} LIMIT 50`, ...mine)
  const others = await q<{ id: string; topic: string; text: string }>(`SELECT "id","topic", concat_ws(E'\n', "text", "useWhen", array_to_string("says", E'\n'), "why") AS "text" FROM "CoworkerNote" WHERE "organizationId" = $1 AND "userId" = $2 AND "scope" = 'me' AND "status" <> 'old' AND NOT ("kind" = 'skill' AND "status" = 'kept') AND "id" <> $4 AND ${ANY_WORD(`concat_ws(' ', "topic", "text", "useWhen", "says"::text, "why")`)} LIMIT 200`, ...mine, n.id)
  // Also its older texts: one of them can be taken back.
  const older = (await pageTables(q)).version ? `(SELECT string_agg(concat_ws(E'\\n', v."name", v."does", v."instructions"), E'\\n') FROM "CoworkerMateVersion" v WHERE v."mateId" = m."id")` : 'NULL'
  const mates = await q<{ name: string; text: string }>(`SELECT * FROM (SELECT m."name", concat_ws(E'\\n', m."name", m."does", m."instructions", m."firstTask", ${older}) AS text FROM "CoworkerMate" m WHERE m."organizationId" = $1 AND m."userId" = $2 AND m."removedAt" IS NULL) c WHERE ${ANY_WORD('c.text')} LIMIT 50`, ...mine)
  const pages = await q<{ address: string; text: string }>(`SELECT "address", concat_ws(E'\n', "now"::text, "before"::text) AS text FROM "CoworkerPage" WHERE "organizationId" = $1 AND "userId" = $2 AND ${ANY_WORD(`concat_ws(' ', "now"::text, "before"::text)`)} LIMIT 50`, ...mine)
  const reminders = await q<{ say: string; text: string }>(`SELECT "say", concat_ws(' ', "say", "phrases"::text) AS text FROM "CoworkerCue" WHERE "organizationId" = $1 AND "userId" = $2 AND ${ANY_WORD(`concat_ws(' ', "say", "phrases"::text)`)} LIMIT 100`, ...mine)
  return {
    ...counted, kept: await stillKept(q, { orgId: n.organizationId, userId: n.userId }, r.raw, holdsAny), reminders: reminders.filter((x) => holds(x.text)).map((x) => x.say), files: [...new Set(files.filter((f) => holds(`${f.name}\n${f.text ?? ''}`)).map((f) => f.name))], repeats: repeats.filter((s) => holdsAny(wordsOfRepeat(s))).map(({ id, goal }) => ({ id, goal })), otherNotes: others.filter((o) => holds(`${o.topic}: ${o.text}`)).map((o) => ({ id: o.id, topic: o.topic })),
    coworkers: mates.filter((m) => holds(m.text)).map((m) => m.name), pages: pages.filter((p) => holds(p.text)).map((p) => p.address),
  }
}

export type Learn = 'yes' | /** Only as a question to the person. */ 'ask' | 'no'
/** The person asks for something to be remembered. */
export const REMEMBER = /(?<![\p{L}\p{N}])(?:remember|don['’]?t forget|note (?:this|that|down)|keep in mind|yaad\s+rakh\p{L}*|bh?ulna mat|mat bh?ul\p{L}*)(?![\p{L}\p{N}])|याद\s*रख|भूलना मत|मत भूल/iu

/**
 * May this be stored? What was forgotten is not learned again, in whatever words, unless the person themselves types
 * "remember …" about it after they had it forgotten. `typed`: what they typed since, or true when they write it on the page.
 */
export async function mayLearn(q: Query, who: Person, a: { scope: string; projectId: string | null; topic: string; text: string; typed: true | ReadonlyArray<{ text: string; at: Date }> }): Promise<Learn> {
  const rows = await q<ForgottenDb & { subject: string; at: Date }>(`SELECT * FROM "CoworkerForgotten" WHERE "organizationId" = $1 AND (("scope" = 'me' AND "userId" = $2) OR ("scope" <> 'me' AND "scope" = $3 AND "projectId" IS NOT DISTINCT FROM $4))`, who.orgId, who.userId, a.scope, a.projectId)
  if (rows.length === 0) return 'yes'
  const sum = await secretOf(q, who.orgId)
  const [all, subject] = [marksIn(`${a.topic}\n${a.text}`, sum), sum(subjectMark(a.topic))]
  let answer: Learn = 'yes'
  for (const g of rows) {
    const [sameSubject, how] = [g.subject === subject, carries(g, all)]
    if (!sameSubject && how === 'no') continue
    if (a.typed === true || a.typed.some((t) => t.at > g.at && REMEMBER.test(t.text) && carries(g, marksIn(t.text, sum)) !== 'no')) {
      // They want it back. Copies that still wait to be wiped are wiped all the same.
      await q(`DELETE FROM "CoworkerForgotten" WHERE "organizationId" = $1 AND "id" = $2 AND NOT EXISTS (SELECT 1 FROM "CoworkerForgetJob" WHERE "forgottenId" = $2)`, who.orgId, g.id)
      continue
    }
    if ((sameSubject && how !== 'no') || how === 'words') return 'no'
    answer = 'ask'
  }
  return answer
}
const marksIn = (text: string, sum: Sum): Set<string> => new Set([...plainValues(text), ...contentMarks(text)].map(sum))
function carries(g: ForgottenDb, marks: ReadonlySet<string>): 'words' | 'value' | 'no' {
  const [said, telling] = [g.words.filter((w) => marks.has(w)), new Set([...g.values, ...g.rare])]
  const told = [...telling].some((v) => marks.has(v))
  // Its name or number, and with it one more word of the note: that is the same thing said again.
  if (said.length >= g.need || (told && said.some((w) => !telling.has(w)))) return 'words'
  return told ? 'value' : 'no'
}

/**
 * Forgetting in what the other parts keep: pages that were read, news of a watch, calls from outside, the look over
 * finished work, reports, tables and recordings. What belongs to a job is wiped with the job. What the person made
 * themselves and can still open stays, and they are told where. Once they have ended it, nobody can open it any more,
 * so then its words go too. Every column that can hold words stands in tests/integration/coworkers/word-columns.ts.
 */
import type { Query } from './db'
import { dropFilesOfRepeat, wipeMateVersions, wipeNotesOfRepeat, wipeWork, wipeWorkEnded, WORK_KEPT, WORK_OVER, workIn } from './memory-stored-work'
import { GONE_ADDRESS, same, wipeAny, wipeText, type Form, type Sum, type Trace } from './memory-trace'
import { isRecord } from './words'

/** What the person keeps, for them to decide about: a caller, a call that waits, an "ask me first", a word for the microphone, a recording, a PC with the names of its folders, a rule for emails, an email that was held back, an answer they wait for, a skill, a document that was learned, a board, a reminder with dates, a file of a repeating job, ready steps for a website, a sign-in that is kept, a register. */
export interface StillKept { kind: 'caller' | 'call' | 'ask-first' | 'word' | 'recording' | 'computer' | 'mail-rule' | 'mail' | 'answer' | 'skill' | 'book' | 'board' | 'reminder' | 'repeat-file' | 'folder-file' | 'recipe' | 'sign-in' | 'register'; id: string; name: string }
export interface Marks { /** What people typed, and what was made of it. */ own: readonly Trace[]; /** What came from outside: one rare word proves nothing there. */ read: readonly Trace[]; sum: Sum }
type Who = { orgId: string; userId: string }

const wiper = (sum: Sum) => ({
  text: (v: string | null, t: readonly Trace[]): string | null => (v === null ? null : wipeText(v, t, sum)),
  form: (v: unknown, t: readonly Trace[], how: Form): unknown => wipeAny(v, t, sum, how),
})
const json = (v: unknown): string | null => (v === null || v === undefined ? null : JSON.stringify(v))

/** Everything of one job that has ended. */
export async function wipeStored(q: Query, orgId: string, jobId: string, m: Marks, now: Date): Promise<void> {
  // A report is made of all the rest. One that is ready goes, and one that is being made is made again.
  await q(`DELETE FROM "CoworkerReport" WHERE "organizationId" = $1 AND "jobId" = $2 AND "status" IN ('done','failed')`, orgId, jobId)
  await q(`UPDATE "CoworkerReport" SET "status" = 'asked', "bytes" = NULL WHERE "organizationId" = $1 AND "jobId" = $2 AND "status" = 'running'`, orgId, jobId)
  if (m.own.length === 0) return
  await wipePages(q, orgId, jobId, m)
  await wipeWork(q, orgId, jobId, m, now)
  const { text, form } = wiper(m.sum)
  for (const n of await q<{ id: string; body: unknown; line: string }>(`SELECT "id","body","line" FROM "CoworkerNews" WHERE "organizationId" = $1 AND "jobId" = $2`, orgId, jobId)) await wipeNews(q, n, m)
  for (const c of await q<{ id: string; body: string | null; thing: string | null }>(`SELECT "id","body","thing" FROM "CoworkerCall" WHERE "organizationId" = $1 AND "jobId" = $2`, orgId, jobId)) await wipeCall(q, c, m)
  for (const l of await q<{ id: string; name: string; result: unknown }>(
    `SELECT "id","name","result" FROM "CoworkerLookOver" WHERE "organizationId" = $1 AND ("jobId" = $2 OR "id" = (SELECT "checkId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2))`, orgId, jobId)) {
    const next = [text(l.name, m.own), form(l.result, m.own, 'stored')] as const
    if (!same(next, [l.name, l.result])) await q(`UPDATE "CoworkerLookOver" SET "name" = $2, "result" = $3::jsonb WHERE "id" = $1`, l.id, next[0], json(next[1]))
  }
  // A row starts with its number in the file. That is a place, not something that was said, and it is read again as one.
  for (const e of await q<{ userId: string; mailId: string; from: string; subject: string }>(`SELECT "userId","mailId","from","subject" FROM "CoworkerMailSeen" WHERE "organizationId" = $1 AND "jobId" = $2`, orgId, jobId)) await wipeMail(q, orgId, e, m)
  for (const a of await q<{ userId: string; mailId: string; from: string }>(`SELECT "userId","mailId","from" FROM "CoworkerMailAnswer" WHERE "organizationId" = $1 AND "jobId" = $2`, orgId, jobId)) {
    if (text(a.from, m.read) !== a.from) await q(`UPDATE "CoworkerMailAnswer" SET "from" = $4 WHERE "organizationId" = $1 AND "userId" = $2 AND "mailId" = $3`, orgId, a.userId, a.mailId, text(a.from, m.read))
  }
  for (const t of await q<{ id: string; name: string; columns: unknown; rows: unknown[][]; notes: string[] }>(`SELECT "id","name","columns","rows","notes" FROM "CoworkerTable" WHERE "organizationId" = $1 AND "jobId" = $2`, orgId, jobId)) {
    const next = { name: text(t.name, m.read), columns: form(t.columns, m.read, 'stored'), rows: t.rows.map(([at, ...cells]) => [at, ...(form(cells, m.read, 'loose') as unknown[])]), notes: form(t.notes, m.read, 'stored') as string[] }
    if (!same(next, { name: t.name, columns: t.columns, rows: t.rows, notes: t.notes })) await q(`UPDATE "CoworkerTable" SET "name" = $2, "columns" = $3::jsonb, "rows" = $4::jsonb, "notes" = $5::text[] WHERE "id" = $1`, t.id, next.name, json(next.columns), json(next.rows), next.notes)
  }
  for (const s of await q<{ id: string; aloud: string }>(`SELECT "id","aloud" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "aloud" IS NOT NULL`, orgId, jobId)) {
    const next = text(s.aloud, m.own)
    if (next !== s.aloud) await q(`UPDATE "CoworkerMessage" SET "aloud" = $3 WHERE "organizationId" = $1 AND "id" = $2`, orgId, s.id, next)
  }
}

/** The row stays, also when its address goes: answers name it by its number, and the next page must not get that number. No page is found by `gone-1`. */
async function wipePages(q: Query, orgId: string, jobId: string, m: Marks): Promise<void> {
  const rows = await q<{ no: number }>(`SELECT "no" FROM "CoworkerKeptPage" WHERE "organizationId" = $1 AND "jobId" = $2 ORDER BY "no"`, orgId, jobId)
  const { text, form } = wiper(m.sum)
  // One after the other: a page can be a million letters long, and a job can have two hundred.
  for (const { no } of rows) {
    const [p] = await q<{ asked: string; address: string; title: string; text: string; links: unknown[]; notes: string[] }>(`SELECT "asked","address","title","text","links","notes" FROM "CoworkerKeptPage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "no" = $3::int`, orgId, jobId, no)
    if (!p) continue
    const next = { title: text(p.title, m.read), text: text(p.text, m.read), links: p.links.filter((l) => same(form(l, m.read, 'loose'), l)), notes: form(p.notes, m.read, 'stored') as string[] }
    const where = [p.asked, p.address].some((a) => text(a, m.read) !== a)
    if (where) await q(`UPDATE "CoworkerKeptPage" SET "asked" = $4, "address" = $4, "askedHash" = $5, "addressHash" = $5 WHERE "organizationId" = $1 AND "jobId" = $2 AND "no" = $3::int`, orgId, jobId, no, GONE_ADDRESS, `gone-${no}`)
    if (!same(next, { title: p.title, text: p.text, links: p.links, notes: p.notes })) await q(`UPDATE "CoworkerKeptPage" SET "title" = $4, "text" = $5, "links" = $6::jsonb, "notes" = $7::text[] WHERE "organizationId" = $1 AND "jobId" = $2 AND "no" = $3::int`, orgId, jobId, no, next.title, next.text, json(next.links), next.notes)
  }
}

/** The database takes no longer text here, and the word that is put in can be longer than the one that goes. */
const tooLong = (v: unknown, most: number): boolean => Buffer.byteLength(typeof v === 'string' ? v : JSON.stringify(v, null, 1)) > most
async function wipeNews(q: Query, n: { id: string; body: unknown; line: string }, m: Marks): Promise<void> {
  const body = wipeAny(n.body, m.read, m.sum, 'stored')
  const next = [!same(body, n.body) && tooLong(body, 200_000) && isRecord(body) ? { ...body, added: [], gone: [], links: [], files: [], mails: [] } : body, wipeText(n.line, m.read, m.sum)] as const
  if (!same(next, [n.body, n.line])) await q(`UPDATE "CoworkerNews" SET "body" = $2::jsonb, "line" = $3 WHERE "id" = $1`, n.id, json(next[0]), next[1])
}

/** `thing` is compared with that of other calls, so it goes whole: two forgotten ones are not the same thing. */
async function wipeCall(q: Query, c: { id: string; body: string | null; thing: string | null }, m: Marks): Promise<void> {
  const body = c.body === null ? null : wipeAny(c.body, m.read, m.sum, 'stored')
  const next = [body !== c.body && tooLong(body, 400_000) ? null : body, c.thing !== null && wipeText(c.thing, m.read, m.sum) !== c.thing ? null : c.thing] as const
  if (!same(next, [c.body, c.thing])) await q(`UPDATE "CoworkerCall" SET "body" = $2, "thing" = $3 WHERE "id" = $1`, c.id, next[0], next[1])
}

/** An email that started a job, or was held back: who sent it and what about. */
async function wipeMail(q: Query, orgId: string, e: { userId: string; mailId: string; from: string; subject: string }, m: Marks): Promise<void> {
  const next = [wipeText(e.from, m.read, m.sum), wipeText(e.subject, m.read, m.sum).slice(0, 300)] as const
  if (!same(next, [e.from, e.subject])) await q(`UPDATE "CoworkerMailSeen" SET "from" = $4, "subject" = $5 WHERE "organizationId" = $1 AND "userId" = $2 AND "mailId" = $3`, orgId, e.userId, e.mailId, ...next)
}

/** The jobs in which finished work of this job was looked over. They are jobs of their own, so they are wiped as such. */
export async function alsoWipeLooks(q: Query, orgId: string, jobId: string): Promise<void> {
  await q(
    `INSERT INTO "CoworkerForgetJob" ("organizationId","jobId","forgottenId","linked") SELECT $1, k."id", f."forgottenId", f."linked" FROM "CoworkerForgetJob" f JOIN "CoworkerLookOver" l ON l."organizationId" = $1 AND l."jobId" = f."jobId"
       JOIN "CoworkerJob" k ON k."organizationId" = $1 AND k."checkId" = l."id" WHERE f."organizationId" = $1 AND f."jobId" = $2 ON CONFLICT DO NOTHING`, orgId, jobId)
}

export interface Letters { /** As they were typed. */ raw: readonly string[]; /** Names and numbers among them: one is enough. */ telling: readonly string[]; /** Of the others, so many must stand there: a web page says "paint" for many reasons. */ need: number }
/** Which of the person's jobs may hold it beside what they typed and got as an answer. Each is then judged by its sentences. */
export async function storedIn(q: Query, who: Who, l: Letters): Promise<string[]> {
  // The text is made small once, not once for each word: a page can be a million letters.
  const has = (text: string): string => `(SELECT count(*) >= $5::int OR COALESCE(bool_or(w = ANY($4::text[])), false) FROM (SELECT lower(${text}) AS t OFFSET 0) x, unnest($3::text[]) w WHERE strpos(x.t, w) > 0)`
  const work = workIn(has).map((s) => `
     UNION ${s}`).join('')
  return (await q<{ id: string }>(
    `SELECT p."jobId" AS id FROM "CoworkerKeptPage" p WHERE p."organizationId" = $1 AND p."userId" = $2 AND ${has(`concat_ws(' ', p."asked", p."address", p."title", p."text", p."links"::text, p."notes"::text)`)}
     UNION SELECT n."jobId" FROM "CoworkerNews" n WHERE n."organizationId" = $1 AND n."userId" = $2 AND n."jobId" IS NOT NULL AND ${has(`concat_ws(' ', n."body"::text, n."line")`)}
     UNION SELECT c."jobId" FROM "CoworkerCall" c WHERE c."organizationId" = $1 AND c."userId" = $2 AND c."jobId" IS NOT NULL AND ${has(`concat_ws(' ', c."body", c."thing")`)}
     UNION SELECT l."jobId" FROM "CoworkerLookOver" l WHERE l."organizationId" = $1 AND l."userId" = $2 AND ${has(`concat_ws(' ', l."name", l."result"::text)`)}
     UNION SELECT e."jobId" FROM "CoworkerMailSeen" e WHERE e."organizationId" = $1 AND e."userId" = $2 AND e."jobId" IS NOT NULL AND ${has(`concat_ws(' ', e."from", e."subject")`)}
     UNION SELECT e."jobId" FROM "CoworkerMailAnswer" e WHERE e."organizationId" = $1 AND e."userId" = $2 AND ${has('e."from"')}
     UNION SELECT m."jobId" FROM "CoworkerMessage" m JOIN "CoworkerJob" j ON j."id" = m."jobId" AND j."organizationId" = $1 AND j."userId" = $2 WHERE m."organizationId" = $1 AND ${has(`concat_ws(' ', m."extra", m."drops"::text, m."aloud")`)}
     UNION SELECT q."jobId" FROM "CoworkerLimit" q JOIN "CoworkerJob" j ON j."id" = q."jobId" AND j."organizationId" = $1 AND j."userId" = $2 WHERE q."organizationId" = $1 AND ${has('q."quote"')}
     UNION SELECT t."jobId" FROM "CoworkerTable" t JOIN "CoworkerJob" j ON j."id" = t."jobId" AND j."organizationId" = $1 AND j."userId" = $2 WHERE t."organizationId" = $1 AND ${has(`concat_ws(' ', t."name", t."columns"::text, t."rows"::text, t."notes"::text)`)}${work}`, who.orgId, who.userId, l.raw, l.telling, l.need)).map((r) => r.id)
}

/** What stays because it is the person's own to keep or to end. */
export async function stillKept(q: Query, who: Who, raw: readonly string[], holds: (v: unknown) => boolean): Promise<StillKept[]> {
  const mine = `"organizationId" = $1 AND "userId" = $2`
  const rows = await q<{ kind: StillKept['kind']; id: string; name: string; all: unknown }>(
    `SELECT 'caller' AS kind, "id", "name", jsonb_build_array("name", "goal", "fits", "thing") AS "all" FROM "CoworkerCaller" WHERE ${mine} AND "status" <> 'ended'
     UNION ALL SELECT 'call', x."id", c."name", jsonb_build_array(x."body", x."thing") FROM "CoworkerCall" x JOIN "CoworkerCaller" c ON c."id" = x."callerId" WHERE x."organizationId" = $1 AND x."userId" = $2 AND x."state" IN ('waits','held')
     UNION ALL SELECT 'ask-first', "id", "place", jsonb_build_array("place") FROM "CoworkerOwnRule" WHERE ${mine} AND "endedAt" IS NULL AND "place" IS NOT NULL
     UNION ALL SELECT 'word', "id", "word", jsonb_build_array("word") FROM "CoworkerWord" WHERE ${mine}
     UNION ALL SELECT 'recording', "id", "name", jsonb_build_array("name", "text") FROM "CoworkerSound" WHERE ${mine}
     UNION ALL SELECT 'computer', "id", "name", jsonb_build_array("name", "about") FROM "CoworkerComputer" WHERE ${mine} AND "removedAt" IS NULL
     UNION ALL SELECT 'mail-rule', "id", "from", jsonb_build_array("from", "words", "goal") FROM "CoworkerMailStart" WHERE ${mine}
     UNION ALL SELECT 'mail', "mailId", "from", jsonb_build_array("from", "subject") FROM "CoworkerMailSeen" WHERE ${mine} AND "state" = 'held' AND "jobId" IS NULL
     UNION ALL SELECT 'answer', "id", "name", jsonb_build_array("name", "address", "about", "quote") FROM "CoworkerReplyWait" WHERE ${mine} AND "state" = 'waiting'${WORK_KEPT.map((s) => `
     UNION ALL ${s}`).join('')}`, who.orgId, who.userId, raw)
  const near = (v: unknown): boolean => { const t = JSON.stringify(v).toLowerCase(); return raw.some((w) => t.includes(w)) }
  return rows.filter((r) => near(r.all) && holds(r.all)).map(({ kind, id, name }) => ({ kind, id, name }))
}

/** Rows nobody can open any more. The last run of a repeating job still writes to its row, so that one waits for it. */
const OVER = {
  mate: `SELECT "id" FROM "CoworkerMate" WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NOT NULL`,
  repeat: `SELECT s."id" FROM "CoworkerSchedule" s WHERE s."organizationId" = $1 AND s."userId" = $2 AND s."status" = 'ended' AND NOT EXISTS (SELECT 1 FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."scheduleId" = s."id" AND NOT j."status" IN ('done','stopped','failed'))`,
  caller: `SELECT "id" FROM "CoworkerCaller" WHERE "organizationId" = $1 AND "userId" = $2 AND "status" = 'ended'`,
  rule: `SELECT "id" FROM "CoworkerOwnRule" WHERE "organizationId" = $1 AND "userId" = $2 AND "endedAt" IS NOT NULL`,
  call: `SELECT "id" FROM "CoworkerCall" WHERE "organizationId" = $1 AND "userId" = $2 AND "jobId" IS NULL AND "state" IN ('dropped','left-out')`,
  computer: `SELECT "id" FROM "CoworkerComputer" WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NOT NULL`,
  mail: `SELECT "userId" || ':' || "mailId" AS "id" FROM "CoworkerMailSeen" WHERE "organizationId" = $1 AND "userId" = $2 AND "state" = 'put-away' AND "jobId" IS NULL`,
  answer: `SELECT "id" FROM "CoworkerReplyWait" WHERE "organizationId" = $1 AND "userId" = $2 AND "state" <> 'waiting'`,
  ...WORK_OVER,
} as const
type Over = keyof typeof OVER
const OVERS = Object.keys(OVER) as Over[]

/** Those that were not looked at since the person last had something forgotten. From now on they count as looked at. */
async function fresh(q: Query, who: Who, what: Over, now: Date): Promise<string[]> {
  return (await q<{ id: string }>(`INSERT INTO "CoworkerEndedSeen" ("organizationId","userId","what","rowId","at") SELECT $1, $2, $3, o."id", $4::timestamptz FROM (${OVER[what]}) o ON CONFLICT DO NOTHING RETURNING "rowId" AS id`, who.orgId, who.userId, what, now.toISOString())).map((r) => r.id)
}

/** After something new was forgotten, what had ended before is looked at once more. */
export async function lookAgainAtEnded(q: Query, who: Who): Promise<void> {
  // What was just dictated is only a cleaner form of words that stand in the person's box already. Without it they stay as they are.
  await q(`DELETE FROM "CoworkerDictation" WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId)
  await q(`DELETE FROM "CoworkerEndedSeen" WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId)
}

/** People who had something forgotten, and ended something since. */
export async function withEnded(q: Query): Promise<Who[]> {
  const left = OVERS.map((what) => `EXISTS (SELECT 1 FROM (${OVER[what].replaceAll('$1', 'g."organizationId"').replaceAll('$2', 'g."userId"')}) o WHERE NOT EXISTS (SELECT 1 FROM "CoworkerEndedSeen" e WHERE e."organizationId" = g."organizationId" AND e."what" = '${what}' AND e."rowId" = o."id"))`)
  return q<Who>(`SELECT g."organizationId" AS "orgId", g."userId" FROM (SELECT DISTINCT "organizationId", "userId" FROM "CoworkerForgotten" WHERE "scope" = 'me') g WHERE (${left.join(' OR ')})
    AND NOT EXISTS (SELECT 1 FROM "CoworkerHold" h WHERE h."organizationId" = g."organizationId" AND h."endedAt" IS NULL AND (h."scope" = 'firm' OR (h."scope" = 'person' AND h."target" = g."userId"))) LIMIT 50`)
}

/** What the person has ended themselves, and what came in and was never used: no job wipes it. `since`: only what was forgotten after that day. */
export async function wipeEnded(q: Query, who: Who, marks: (since: Date | null) => Marks, now: Date): Promise<void> {
  const all = marks(null)
  const { text, form } = wiper(all.sum)
  for (const c of await q<{ id: string; name: string; does: string; instructions: string; firstTask: string | null }>(`SELECT "id","name","does","instructions","firstTask" FROM "CoworkerMate" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, who.orgId, await fresh(q, who, 'mate', now))) {
    const had = [c.name, c.does, c.instructions, c.firstTask]
    const next = had.map((v) => text(v, all.own))
    if (!same(had, next)) await q(`UPDATE "CoworkerMate" SET "name" = $2, "does" = $3, "instructions" = $4, "firstTask" = $5 WHERE "id" = $1`, c.id, ...next)
    await wipeMateVersions(q, who.orgId, c.id, all)
  }
  for (const s of await q<{ id: string; goal: string; watch: unknown; lastFault: string | null; runFault: string | null; doneWhen: string | null; notes: string; driveFolder: string | null; driveFolderOwner: string | null }>(`SELECT "id","goal","watch","lastFault","runFault","doneWhen","notes","driveFolder","driveFolderOwner" FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, who.orgId, await fresh(q, who, 'repeat', now))) {
    // How it looked last and what was still open are only for the next look, and there is none.
    await q(`UPDATE "CoworkerSchedule" SET "goal" = $2, "watch" = $3::jsonb, "state" = NULL, "openParts" = '{}', "lastFault" = $4, "runFault" = $5, "doneWhen" = $6, "notes" = $7, "driveFolder" = $8, "driveFolderOwner" = $9 WHERE "id" = $1`, s.id, text(s.goal, all.own), json(form(s.watch, all.own, 'stored')), text(s.lastFault, all.read), text(s.runFault, all.read), text(s.doneWhen, all.own), text(s.notes, all.own), text(s.driveFolder, all.own), text(s.driveFolderOwner, all.own))
    await wipeNotesOfRepeat(q, who.orgId, s.id, all)
    await dropFilesOfRepeat(q, who.orgId, s.id)
  }
  for (const c of await q<{ id: string; name: string; goal: string; fits: unknown; thing: string | null }>(`SELECT "id","name","goal","fits","thing" FROM "CoworkerCaller" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, who.orgId, await fresh(q, who, 'caller', now))) {
    await q(`UPDATE "CoworkerCaller" SET "name" = $2, "goal" = $3, "fits" = $4::jsonb, "thing" = $5 WHERE "id" = $1`, c.id, text(c.name, all.own), text(c.goal, all.own), json(form(c.fits, all.own, 'stored')), text(c.thing, all.own))
  }
  for (const r of await q<{ id: string; place: string | null }>(`SELECT "id","place" FROM "CoworkerOwnRule" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, who.orgId, await fresh(q, who, 'rule', now))) await q(`UPDATE "CoworkerOwnRule" SET "place" = $2 WHERE "id" = $1`, r.id, text(r.place, all.own))
  // What programs and folders a PC has is of no use once it was taken away.
  for (const c of await q<{ id: string; name: string }>(`SELECT "id","name" FROM "CoworkerComputer" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, who.orgId, await fresh(q, who, 'computer', now))) await q(`UPDATE "CoworkerComputer" SET "name" = $2, "about" = NULL WHERE "id" = $1`, c.id, text(c.name, all.own))
  // What came in after that day is news, whatever it says.
  for (const c of await q<{ id: string; body: string | null; thing: string | null; at: Date }>(`SELECT "id","body","thing","at" FROM "CoworkerCall" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, who.orgId, await fresh(q, who, 'call', now))) await wipeCall(q, c, marks(c.at))
  for (const e of await q<{ userId: string; mailId: string; from: string; subject: string; at: Date }>(`SELECT "userId","mailId","from","subject","at" FROM "CoworkerMailSeen" WHERE "organizationId" = $1 AND "userId" = $2 AND "userId" || ':' || "mailId" = ANY($3::text[])`, who.orgId, who.userId, await fresh(q, who, 'mail', now))) await wipeMail(q, who.orgId, e, marks(e.at))
  for (const w of await q<{ id: string; name: string; address: string; about: string; quote: string; sentence: string | null; cameAt: Date | null }>(`SELECT "id","name","address","about","quote","sentence","cameAt" FROM "CoworkerReplyWait" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, who.orgId, await fresh(q, who, 'answer', now))) {
    await q(`UPDATE "CoworkerReplyWait" SET "name" = $2, "address" = $3, "about" = $4, "quote" = $5, "sentence" = $6 WHERE "id" = $1`, w.id, text(w.name, all.own), text(w.address, all.own), text(w.about, all.own)!.slice(0, 200), text(w.quote, all.own), text(w.sentence, marks(w.cameAt).read))
  }
  await wipeWorkEnded(q, who, marks, { boards: await fresh(q, who, 'board', now), reminders: await fresh(q, who, 'reminder', now), registers: await fresh(q, who, 'register', now) }, now)
  for (const n of await q<{ id: string; body: unknown; line: string; at: Date }>(`SELECT "id","body","line","at" FROM "CoworkerNews" WHERE "organizationId" = $1 AND "userId" = $2 AND "jobId" IS NULL`, who.orgId, who.userId)) await wipeNews(q, n, marks(n.at))
  await wipePassing(q, who, all)
  // The bell of a watch shows the first lines of what was new. That table is Forge's own.
  const [bell] = await q<{ there: boolean }>(`SELECT to_regclass('"Notification"') IS NOT NULL AS there`)
  if (bell?.there) for (const b of await q<{ id: string; title: string; body: string | null; at: Date }>(`SELECT "id","title","body","createdAt" AS "at" FROM "Notification" WHERE "organizationId" = $1 AND "userId" = $2 AND "linkTo" LIKE '/dashboard/coworkers%'`, who.orgId, who.userId)) {
    const next = [b.title, b.body].map((v) => text(v, marks(b.at).read))
    if (!same(next, [b.title, b.body])) await q(`UPDATE "Notification" SET "title" = $3, "body" = $4 WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, b.id, ...next)
  }
}

/** Lines that only repeat for some days what stands elsewhere: the list of the week, and what Google had to tell. */
async function wipePassing(q: Query, who: Who, m: Marks): Promise<void> {
  const { text, form } = wiper(m.sum)
  for (const w of await q<{ lines: unknown }>(`SELECT "lines" FROM "CoworkerWeekRound" WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId)) await q(`UPDATE "CoworkerWeekRound" SET "lines" = $3::jsonb WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId, json(form(w.lines, m.own, 'stored')))
  for (const n of await q<{ key: string; line: string; place: string | null }>(`SELECT "key","line","place" FROM "CoworkerGoogleNews" WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId)) {
    const next = [n.line, n.place].map((v) => text(v, m.own))
    if (!same(next, [n.line, n.place])) await q(`UPDATE "CoworkerGoogleNews" SET "line" = $4, "place" = $5 WHERE "organizationId" = $1 AND "userId" = $2 AND "key" = $3`, who.orgId, who.userId, n.key, ...next)
  }
  // The times stay, so that the same event is not taken for a new one. Its title goes.
  for (const l of await q<{ events: Record<string, string> | null }>(`SELECT "events" FROM "CoworkerGoogleLook" WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId)) if (l.events) {
    const kept = Object.entries(l.events).map(([id, e]) => { const [from, to, ...title] = e.split('|'); const t = title.join('|'); return [id, text(t, m.own) === t ? e : `${from}|${to}|`] })
    await q(`UPDATE "CoworkerGoogleLook" SET "events" = $3::jsonb WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId, JSON.stringify(Object.fromEntries(kept)))
  }
}

export interface Repeat { id: string; goal: string; watch: unknown; state: unknown; openParts: unknown; lastFault: string | null; runFault: string | null; doneWhen: string | null; /** What the person wrote there themselves. What a run wrote is wiped, not shown. */ notes: unknown }
const HANDED = `EXISTS (SELECT 1 FROM "CoworkerScheduleNotes" n WHERE n."scheduleId" = s."id" AND n."no" = s."notesNo" AND n."jobId" IS NOT NULL)`
/** $1 the firm, $2 the person. */
export const REPEATS = `SELECT s."id", s."goal", s."watch", s."state", s."openParts", s."lastFault", s."runFault", s."doneWhen", jsonb_build_array(CASE WHEN ${HANDED} THEN NULL ELSE s."notes" END, (SELECT jsonb_agg(n."text") FROM "CoworkerScheduleNotes" n WHERE n."scheduleId" = s."id" AND n."jobId" IS NULL), s."driveFolder", s."driveFolderOwner") AS "notes"
  FROM "CoworkerSchedule" s WHERE s."organizationId" = $1 AND s."userId" = $2 AND s."status" <> 'ended'`
/** What a repeating job or a watch does, how it looked last, what is still open and why it did not work. For the list of what stays. */
export const wordsOfRepeat = (s: Repeat): unknown => [s.goal, s.watch, s.state, s.openParts, s.lastFault, s.runFault, s.doneWhen, s.notes]

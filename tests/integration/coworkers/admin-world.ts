// Two small firms for the tests of keeping, leaving and watching, on a real Postgres. `fill` puts a row into every table of
// coworkers, with the same word in every text column, so a test can look for what was forgotten and for what leaked.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'

import { NO_FIRM, TABLES } from '../../../lib/coworkers/tables'
import { appendRecord } from '../../../lib/coworkers/record'
import { freshDatabase, PG_URL, type TestDb } from './harness'

export const P = (orgId: string, userId: string) => ({ orgId, userId })
export const [boss, asha, ravi, meera, zoya, omar] = [P('firm-a', 'boss'), P('firm-a', 'asha'), P('firm-a', 'ravi'), P('firm-a', 'meera'), P('firm-b', 'zoya'), P('firm-b', 'omar')]
export const must = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => { assert.ok(r.ok, JSON.stringify(r)); return r as Extract<T, { ok: true }> }
export const why = (r: { ok: true } | { ok: false; why: string }): string | null => (r.ok ? null : r.why)

/** Forge's own tables that these parts touch, as small as they can be. */
const FORGE = [
  `CREATE TYPE "NotificationType" AS ENUM ('TASK_DONE','TASK_OVERDUE','ADMIN_MESSAGE')`,
  `CREATE TABLE "Notification" ("id" text PRIMARY KEY, "organizationId" text NOT NULL, "userId" text NOT NULL, "type" "NotificationType" NOT NULL, "title" text NOT NULL, "body" text NOT NULL, "read" boolean NOT NULL DEFAULT false, "linkTo" text, "createdAt" timestamp NOT NULL DEFAULT now())`,
  `CREATE TABLE "Organization" ("id" text PRIMARY KEY, "name" text NOT NULL, "isActive" boolean NOT NULL DEFAULT true)`,
]
const PEOPLE: ReadonlyArray<readonly [string, string, string]> = [['boss', 'firm-a', 'ADMIN'], ['asha', 'firm-a', 'EMPLOYEE'], ['ravi', 'firm-a', 'EMPLOYEE'], ['meera', 'firm-a', 'EMPLOYEE'], ['zoya', 'firm-b', 'ADMIN'], ['omar', 'firm-b', 'EMPLOYEE']]

type Row = Record<string, unknown>
export interface AdminWorld {
  t: TestDb; q: TestDb['q']; db: TestDb['db']; clock: { ms: number }; now: () => number; at: (daysAgo: number) => Date
  /** Puts a row in. What is not named is filled in, with `mark` in every text. */
  put: (table: string, row: Row, mark?: string, soft?: boolean) => Promise<Row>
  /** One row for each table for this person, all hanging on one finished job. Returns the job. */
  fill: (who: { orgId: string; userId: string }, mark: string, over?: Record<string, Row>) => Promise<string>
  job: (who: { orgId: string; userId: string }, daysAgo: number, over?: Row) => Promise<string>
  /** Rows of a table for a firm. */
  count: (table: string, orgId: string, more?: string) => Promise<number>
  /** How many rows every table holds for this firm. */
  counts: (orgId: string) => Promise<Record<string, number>>
  /** Lines in the record, so many days ago. */
  lines: (orgId: string, n: number, daysAgo: number) => Promise<void>
  /** A real copy of the whole database as it is now. Calling what comes back puts that copy in its place. */
  copy: () => Promise<() => Promise<void>>
  /** Empties everything but the record. */
  clear: () => Promise<void>
  close: () => Promise<void>
}

/** Forge as small as these parts need it. */
async function small(t: TestDb): Promise<void> {
  for (const s of FORGE) await t.prisma.$executeRawUnsafe(s)
  for (const [id, org, role] of PEOPLE) await t.q(`INSERT INTO "User" ("id","organizationId","name","role","isActive") VALUES ($1,$2,$3,$4,true)`, id, org, id[0]!.toUpperCase() + id.slice(1), role)
  await t.q(`INSERT INTO "Organization" ("id","name") VALUES ('firm-a','Asha & Sons'), ('firm-b','Zoya Builders')`)
  // Forge asks for these when it looks who still works here.
  for (const c of ['"customRoleId" text', '"isOnboarding" boolean NOT NULL DEFAULT false', '"mustChangePassword" boolean NOT NULL DEFAULT false']) await t.prisma.$executeRawUnsafe(`ALTER TABLE "User" ADD COLUMN ${c}`)
  await t.prisma.$executeRawUnsafe(`CREATE TABLE "CustomRole" ("id" text PRIMARY KEY, "name" text, "isExternal" boolean)`)
  await t.prisma.$executeRawUnsafe(`ALTER TABLE "Project" ADD COLUMN "isActive" boolean NOT NULL DEFAULT true`)
}

/** `forge`: with all of Forge's own tables, for the browser test. It puts its people in itself. */
export async function adminWorld(forge?: (t: TestDb) => Promise<void>): Promise<AdminWorld> {
  const t = await freshDatabase({ withForge: Boolean(forge) })
  await (forge ?? small)(t)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","workAllowed","paidNoTraining","contextTokens","maxOutput","inMicros","outMicros","enabled","marks") VALUES ('*','qwen','Qwen','q','http://x',true,true,true,100000,4000,0,0,true,'{chat,tools}')`)
  const clock = { ms: forge ? Date.now() : Date.parse('2026-12-23T04:00:00Z') }
  const at = (daysAgo: number): Date => new Date(clock.ms - daysAgo * 86_400_000)
  const columns = await t.q<{ t: string; c: string; type: string; need: boolean; auto: boolean }>(`SELECT table_name::text AS t, column_name::text AS c, udt_name::text AS type, is_nullable = 'NO' AS need, column_default IS NOT NULL AS auto FROM information_schema.columns WHERE table_schema = current_schema() AND table_name LIKE 'Coworker%' ORDER BY ordinal_position`)
  const sql = (type: string): string => (type.startsWith('_') ? `${type.slice(1)}[]` : type)
  const made = (type: string, mark: string): unknown => ({ text: mark, jsonb: { said: mark }, _text: [mark], bytea: Buffer.from(mark), timestamptz: at(0), bool: false, int4: 1, int8: 1, int2: 1, float8: 1 })[type]
  const put = async (table: string, given: Row, mark = 'x', soft = false): Promise<Row> => {
    const row = { ...PLAIN(mark, at)[table], ...given }
    const mine = columns.filter((c) => c.t === table)
    assert.ok(mine.length > 0, `no such table: ${table}`)
    for (const k of Object.keys(row)) assert.ok(mine.some((c) => c.c === k), `${table} has no ${k}`)
    const full = mine.filter((c) => c.c in row || !(c.auto && ['int4', 'int8', 'int2', 'float8', 'bool'].includes(c.type))).map((c) => ({ ...c, v: c.c in row ? row[c.c] : c.c === 'id' ? randomUUID() : c.need || ['text', 'jsonb', '_text'].includes(c.type) ? made(c.type, mark) : null }))
    const values = full.map((c) => (c.v === null || c.v === undefined ? null : c.type === 'jsonb' ? JSON.stringify(c.v) : c.v instanceof Date ? c.v.toISOString() : c.v))
    const [out] = await t.q<Row>(`INSERT INTO "${table}" (${full.map((c) => `"${c.c}"`).join(',')}) VALUES (${full.map((c, i) => `$${i + 1}::${sql(c.type)}`).join(',')}) ${soft ? 'ON CONFLICT DO NOTHING' : ''} RETURNING *`, ...values)
    return out!
  }
  const count = async (table: string, orgId: string, more = 'true'): Promise<number> => (await t.q<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}" WHERE "organizationId" = $1 AND ${more}`, orgId))[0]!.n
  const plain = { parentJobId: null, titleBy: null, title: null, planFirst: null, scheduleId: null, dueAt: null, skillId: null, method: null, checkId: null, statusReason: null, leaseBy: null, toolsAtOnce: null, brought: null, fields: null, shownBy: null, give: null, without: null, strongModelId: null, projectId: null, room: null, remembered: null, stepsGoneAt: null, modelBy: null, modelWhy: null, mode: null, outcome: null, standing: null, handOn: null, offered: null, books: null, modelBefore: null, stands: null }
  const job = async (who: { orgId: string; userId: string }, daysAgo: number, over: Row = {}): Promise<string> =>
    String((await put('CoworkerJob', { ...plain, organizationId: who.orgId, userId: who.userId, coworkerId: 'w03', modelId: 'qwen', goal: 'Write the letter', answer: 'Here it is', status: 'done', createdAt: at(daysAgo), updatedAt: at(daysAgo), deadlineAt: at(daysAgo - 7), ...over })).id)

  const fill = async (who: { orgId: string; userId: string }, mark: string, over: Record<string, Row> = {}): Promise<string> => {
    const [org, user] = [who.orgId, who.userId]
    const jobId = await job(who, 1, { goal: mark, answer: mark, title: mark, titleBy: 'person', statusReason: mark, remembered: mark, method: mark, brought: { mark }, fields: { mark }, shownBy: [{ what: mark, step: mark }], give: [mark], offered: [{ id: mark, name: mark }], books: [{ id: mark, name: mark }], registers: [{ id: mark, name: mark }], projectId: mark, coworkerId: 'w03', ...over.CoworkerJob })
    const base: Row = { organizationId: org, userId: user, jobId }
    const own: Record<string, Row> = {
      CoworkerAction: { id: `act-${jobId}`, risk: 'C', hash: 'a'.repeat(64), status: 'done', fit: 'fits', undoes: null, sameAs: null, requestKey: `t1c1-${mark}`, finishedAt: at(1) },
      CoworkerModelCall: { modelId: 'qwen', status: 'done', reason: null, reservedMicros: 5, costMicros: 5, finishedAt: at(1), createdAt: at(1) },
      CoworkerMessage: { id: `msg-${jobId}`, role: 'person' }, CoworkerMark: { messageId: `msg-${jobId}`, why: 'slow' }, CoworkerAside: { status: 'done' }, CoworkerMateVersion: { mateId: `own-${mark}-${user}`, no: 1, tools: ['web'] }, CoworkerFile: { source: 'coworker', type: 'txt', name: `${mark}.txt`, size: mark.length, no: 1, actionId: `act-${jobId}`, goneAt: null, scheduleFile: null },
      CoworkerCommand: { computerId: `pc-${mark}`, actionId: `act-${jobId}`, hasEffect: true, status: 'done', expiresAt: at(-1) },
      CoworkerComputer: { id: `pc-${mark}`, kind: 'windows', publicKey: `pub-${mark}`, removedAt: null, seenAt: at(0) }, CoworkerPasskey: { id: `key-${mark}`, removedAt: null }, CoworkerPasskeySetup: { kind: 'add', expiresAt: at(-1), challenge: `c-${mark}`, usedAt: null },
      CoworkerStepUp: { challenge: `s-${mark}`, expiresAt: at(-1), usedAt: null }, CoworkerPairing: { codeHash: `h-${mark}`, expiresAt: at(-1), usedAt: null },
      CoworkerRule: { kind: 'senior', userId: null, place: null, seniorUserId: user, expiresAt: null, revokedAt: null, tool: 'mail', action: 'send' }, CoworkerSwitch: { scope: 'tool', target: mark, offBy: user },
      CoworkerModel: { id: `own-${mark}`, address: 'https://models.example/v1', isPrivate: false, contextTokens: 8000, maxOutput: 1000, inMicros: 1, outMicros: 1, backupId: null, enabled: true }, CoworkerBudget: { scope: 'user', target: user, limitMicros: 1000 },
      CoworkerNote: { scope: 'me', projectId: null, kind: 'fact', status: 'kept', replacesId: null, topic: mark, text: mark }, CoworkerPerson: { memoryOn: true }, CoworkerSchedule: { id: `sched-${jobId}`, kind: 'job', status: 'on', coworkerId: 'w03', modelId: 'qwen', projectId: null, statusReason: null, rule: { every: 'day', time: '09:00' }, nextAt: at(-1), dueAt: null, lastAt: null },
      CoworkerPlugin: { kind: 'service', status: 'on', name: mark, address: 'https://shop.example/api', secret: `v1:${mark}`, createdBy: user, actions: [], older: [], notes: [], settings: {} }, CoworkerMate: { id: `own-${mark}-${user}`, name: mark.slice(0, 40), removedAt: null, tools: ['web'] },
      CoworkerShown: { expiresAt: at(-1) }, CoworkerPage: { lookedAt: at(0), shortSince: null, beforeAt: null }, CoworkerSetup: { hash: `set-${mark}` }, CoworkerJobSetup: { hash: `set-${mark}`, place: 0 }, CoworkerCheck: { kind: 'tool', status: 'done' },
      CoworkerSignIn: { status: 'over', clientSecret: null, code: null, refresh: null, access: null, verifier: null, busyUntil: null, keyEndsAt: null }, CoworkerSignInClient: { from: 'admin' }, CoworkerMicrosoft: { parts: ['files'], granted: ['files'], refresh: `v1:${mark}`, access: `v1:${mark}`, busyUntil: null, ask: null, askParts: null, askVerifier: null, askCode: null, askedAt: null, askBusyUntil: null }, CoworkerMicrosoftFirm: { byUserId: user }, CoworkerAutodeskFirm: { on: true }, CoworkerAutodeskSignIn: { status: 'over', why: 'refused', account: null, stateHash: `ad-${mark}-${user}`, verifier: null, code: null, access: null, refresh: null, busyUntil: null, keyEndsAt: null }, CoworkerSiteSignIn: { site: `${mark}.example`, locked: `v1:${mark}`, expiresAt: at(-1) }, CoworkerRecipe: { site: `${mark}.example`, status: 'kept', keptAt: at(1) }, CoworkerOpened: { actionId: `act-${jobId}`, said: 'opened' }, CoworkerOwnRule: { placeKind: null, place: null, endedAt: null },
      CoworkerRight: { forKind: 'person', forId: user, byUserId: user, endedAt: null }, CoworkerWouldHave: { would: 'tell' }, CoworkerGoogleNews: { kind: 'event' }, CoworkerScheduleFile: { scheduleId: `sched-${jobId}`, type: 'txt', name: `${mark}.txt` }, CoworkerFirmCheck: { projectId: null, clientId: null, kinds: ['word'], level: 'low', status: 'ended', endedAt: at(0) }, CoworkerLookOver: { status: 'done', target: `target-${jobId}`, doneAt: at(0) }, CoworkerReport: { status: 'done', doneAt: at(0) },
      CoworkerCaller: { id: `call-${mark}`, secret: `v1:${mark}`, status: 'on', projectId: null, fits: [] }, CoworkerCall: { callerId: `call-${mark}`, state: 'started', why: null, tryAt: null },
      CoworkerKeep: { talkDays: null, stepDays: 180, pictureDays: 1, fileDays: null, recordDays: 1095 }, CoworkerHold: { scope: 'job', target: 'something else', endedAt: at(0), byUserId: user }, CoworkerRefused: {}, CoworkerLimit: { goneAt: null },
      CoworkerLeaving: { kind: 'person', userId: 'someone-gone', status: 'done', confirmedAt: null, stuck: null, doneAt: at(0) }, CoworkerGone: { kind: 'note' }, CoworkerCompare: { leftJob: jobId, rightJob: jobId }, CoworkerNews: { scheduleId: `sched-${jobId}`, held: null }, CoworkerScheduleNotes: { scheduleId: `sched-${jobId}`, no: 1 }, CoworkerHappened: { scheduleId: `sched-${jobId}` }, CoworkerJobComputer: { computerId: `pc-${mark}` }, CoworkerModelKey: { modelId: `own-${mark}`, setBy: user }, CoworkerModelUse: { modelId: `own-${mark}`, setBy: user }, ...EXTRA(mark, user, at),
    }
    // In the order in which one hangs on the other: the other way round from how they are taken away.
    for (const table of Object.keys(TABLES).reverse()) {
      if (['CoworkerJob', 'CoworkerRecord', 'CoworkerRecordStart'].includes(table) || !columns.some((c) => c.t === table)) continue
      const has = (c: string): boolean => columns.some((x) => x.t === table && x.c === c)
      const row = { ...Object.fromEntries(Object.entries(base).filter(([k]) => has(k))), ...own[table], ...over[table] }
      // Some tables have one row for a firm: the second person finds it there.
      await put(table, row, mark, true)
    }
    await t.db.tx((q) => appendRecord(q, { orgId: org, event: 'job-started', jobId, actorId: user, summary: mark }, at(1)))
    return jobId
  }
  const copies: string[] = []
  const admin = async (...sql: string[]): Promise<void> => {
    const a = new PrismaClient({ datasourceUrl: PG_URL })
    try { for (const s of sql) await a.$executeRawUnsafe(s) } finally { await a.$disconnect() }
  }
  const name = /\/(cw_[0-9a-f]{12})\?/.exec(t.url)![1]!
  const copy = async (): Promise<() => Promise<void>> => {
    const c = `${name}_c${copies.length}`
    copies.push(c)
    // A copy can only be made while nobody is connected.
    await t.prisma.$disconnect()
    await admin(`CREATE DATABASE "${c}" TEMPLATE "${name}"`)
    return async () => { await t.prisma.$disconnect(); await admin(`DROP DATABASE "${name}" WITH (FORCE)`, `CREATE DATABASE "${name}" TEMPLATE "${c}"`) }
  }
  return {
    copy, t, q: t.q, db: t.db, clock, now: () => clock.ms, at, put, fill, job, count,
    counts: async (orgId) => Object.fromEntries(await Promise.all(Object.keys(TABLES).filter((x) => columns.some((c) => c.t === x)).map(async (x) => [x, await count(x, orgId)] as const))),
    lines: async (orgId, n, daysAgo) => { await t.db.tx(async (q) => { for (let i = 0; i < n; i++) await appendRecord(q, { orgId, event: 'job-started', jobId: null, actorId: 'boss', summary: `line ${i}` }, new Date(at(daysAgo).getTime() + i)) }) },
    clear: async () => {
      for (const name of new Set([...Object.keys(TABLES).filter((x) => columns.some((c) => c.t === x)), ...columns.map((c) => c.t)])) if (!['CoworkerRecord', 'CoworkerRecordStart', 'CoworkerModel'].includes(name)) await t.q(`DELETE FROM "${name}"`)
      await t.q(`DELETE FROM "CoworkerModel" WHERE "organizationId" <> '*'`)
      for (const x of ['Notification', 'CoworkerGone']) await t.q(`DELETE FROM "${x}"`)
    },
    close: async () => { await admin(...copies.map((c) => `DROP DATABASE IF EXISTS "${c}" WITH (FORCE)`)); await t.close() },
  }
}

/** What the rules of the database want of a row, for every test that does not say it itself. */
const PLAIN = (mark: string, at: (d: number) => Date): Record<string, Row> => ({
  CoworkerModel: { service: null, addedBy: null, addedAt: null, passedAt: null, changedAt: null, removedAt: null, settings: {}, marks: ['chat', 'tools'] }, CoworkerPerson: { notices: 'all', mailNotes: 'off', mailNotesWhy: null }, CoworkerComputer: { state: 'open', about: null }, CoworkerCommand: { goingAt: null, heardAt: null },
  CoworkerTable: { no: 1, part: 0, columns: ['Item'], rows: [{ at: 1, cells: [mark] }] }, CoworkerJobComputer: { kind: 'windows' }, CoworkerSound: { status: 'done', why: null, lease: null, leaseUntil: null }, CoworkerDictation: { status: 'done' }, CoworkerWord: { word: `word ${mark}`.slice(0, 60) },
  CoworkerMailStart: { from: 'ravi@build.example', status: 'on', statusReason: null }, CoworkerMailSeen: { state: 'started', why: null }, CoworkerReplyWait: { address: 'ravi@build.example', state: 'over', hint: null },
  CoworkerMailNote: { mark: `${mark}`.padEnd(26, 'm').slice(0, 26), state: 'sent' }, CoworkerMailAnswer: { state: 'taken', why: null },
  CoworkerModelExam: { mark: 'hindi' }, CoworkerModelLook: { state: 'done' }, CoworkerModelChange: { state: 'counts' }, CoworkerMoneyAsk: { scope: 'job', state: 'refused' }, CoworkerModelChoice: { modelId: 'qwen' }, CoworkerCompare: { leftModel: 'qwen', rightModel: 'other', pick: 'left' },
  CoworkerModelCall: { finishedAt: at(1) }, CoworkerAction: { insteadOf: null },
  CoworkerSkill: { id: `skill-${mark}`, scope: 'me', state: 'in-use' }, CoworkerSkillVersion: { skillId: `skill-${mark}`, no: 1 }, CoworkerSkillFile: { skillId: `skill-${mark}`, type: 'txt' }, CoworkerSkillUse: { skillId: `skill-${mark}`, how: 'read', ended: 'well' },
  CoworkerRegister: { id: `register-${mark}`, scope: 'me', projectId: null, state: 'in-use', columns: [{ name: 'No', kind: 'text', key: true }] }, CoworkerRegisterRow: { registerId: `register-${mark}`, state: 'open', cells: [mark], byUserId: mark, changedByUserId: mark }, CoworkerRegisterChange: { registerId: `register-${mark}`, kind: 'added', before: null, byUserId: mark },
  CoworkerBook: { id: `book-${mark}`, scope: 'me', state: 'in-use' }, CoworkerOffer: { kind: 'work', status: 'no', endedAt: at(1) }, CoworkerOfferKind: { kind: 'work' }, CoworkerAgain: { status: 'done', on: null, projectId: null, waitId: null },
  // Memory. Of what was forgotten only sums are kept, never a word.
  CoworkerNote: { area: 'work', writtenBy: 'person', phrases: [] }, CoworkerNoteUse: { place: 'start', why: 'words' }, CoworkerForgotten: { id: `forgotten-${mark}`, scope: 'me', projectId: null, subject: 'sum', values: ['sum'], rare: ['sum'], words: ['sum'], sources: [] }, CoworkerForgetJob: { forgottenId: `forgotten-${mark}` }, CoworkerMemoryKey: { secret: 'sum' },
  CoworkerCue: { id: `cue-${mark}`, status: 'on', projectId: null }, CoworkerCueTold: { reminderId: `cue-${mark}` }, CoworkerHabit: { kind: 'word', status: 'seen' }, CoworkerMemoryAsk: { kind: 'same' }, CoworkerSaidNo: { scope: 'me', projectId: null }, CoworkerDraftMark: { how: 'small' }, CoworkerEndedSeen: { what: 'mate' },
  CoworkerSchedule: { mode: null, doneWhen: null, endsOn: null, quietFrom: null, quietTo: null, onlyIf: null, timesLeft: null, tryUntil: null },
  CoworkerBoard: { id: `board-${mark}`, perDay: 10, state: 'done', coworkerId: 'w03', modelId: 'qwen' }, CoworkerReminder: { id: `reminder-${mark}` }, CoworkerReminderDate: { reminderId: `reminder-${mark}`, on: '2026-12-20', time: '09:00', state: 'told', ringAt: null },
})
/** Rows for the tables of leaving and watching. */
const EXTRA = (mark: string, user: string, at: (d: number) => Date): Record<string, Row> => ({
  CoworkerHandOver: { fromUserId: 'someone-gone', toUserId: user, byUserId: user, status: 'refused', job: null, scheduleId: `sched-${mark}`, newId: null }, CoworkerExportPart: { leavingId: `old-${mark}`, no: 1, sha256: 'c'.repeat(64) }, CoworkerFirmGone: { firm: mark, byName: mark },
  CoworkerProblem: { status: 'new' }, CoworkerRigAccess: { at: at(0), until: at(-1), endedAt: null, byUserId: user }, CoworkerAlert: { kind: 'yes', target: mark, overAt: at(0) }, CoworkerAlertTo: { userOrgId: 'firm-a', userId: 'someone', byUserId: user },
})
export const unknownTables = (names: readonly string[]): string[] => names.filter((n) => !(n in TABLES) && !(n in NO_FIRM))

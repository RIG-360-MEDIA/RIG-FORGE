// Shared set-up for the AI Coworkers tests: a throwaway database on THIS computer, fake tools that count what
// really happened, and fake people. Never points anywhere but localhost.
import '../../coworkers-lab/plain-ok'
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { after } from 'node:test'

import { PrismaClient } from '@prisma/client'
import { z } from 'zod'

import { Approvals, type ShownAction, type VerifyAssertion } from '../../../lib/coworkers/approvals'
import { prismaCoworkerDb, type CoworkerDb, type Query } from '../../../lib/coworkers/db'
import { Gate } from '../../../lib/coworkers/gate'
import { checkChain, type RecordRow } from '../../../lib/coworkers/record'
import { issueTicket, type TicketKeys, type TicketSubject } from '../../../lib/coworkers/ticket'
import { defineAction, NotDoneError, ToolRegistry, type ToolDef } from '../../../lib/coworkers/tools'
import { loginSteps, scram, type Column } from '../../../lib/coworkers/worker-login'

export const PG_URL = process.env.COWORKERS_TEST_DATABASE_URL ?? ''
export const hasPg = /@(localhost|127\.0\.0\.1):\d+\//.test(PG_URL)
export const skip = hasPg ? false : 'no local COWORKERS_TEST_DATABASE_URL'

export interface TestDb {
  url: string
  prisma: PrismaClient
  db: CoworkerDb
  q: Query
  close: () => Promise<void>
}

const FORGE_TABLES = [
  `CREATE TABLE "User" ("id" text PRIMARY KEY, "organizationId" text, "name" text, "role" text, "isActive" boolean, "email" text, "customRoleId" text, "isOnboarding" boolean NOT NULL DEFAULT false, "mustChangePassword" boolean NOT NULL DEFAULT false)`,
  `CREATE TABLE "Project" ("id" text PRIMARY KEY, "organizationId" text, "name" text, "leadId" text, "clientId" text)`,
  `CREATE TABLE "Client" ("id" text PRIMARY KEY, "organizationId" text, "name" text)`,
  `CREATE TABLE "ProjectMember" ("projectId" text, "userId" text)`,
]

const SQL_FOLDER = path.resolve('lib/coworkers/sql')
const cli = path.resolve('node_modules/prisma/build/index.js')
const urlOf = (name: string, more: string): string => PG_URL.replace(/\/[^/?]*(?:\?(.*))?$/, (_all, had?: string) => `/${name}?${more}${had ? `&${had}` : ''}`)

/** Every table, made from the files as they stand. */
function fill(url: string, withForge: boolean, sql: string): void {
  if (withForge) {
    // The tables as one text, sent in one go. One by one they took five minutes on a database that is far away.
    const script = spawnSync(process.execPath, [cli, 'migrate', 'diff', '--from-empty', '--to-schema-datamodel', 'prisma/schema.prisma', '--script'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const r = script.status === 0 ? spawnSync(process.execPath, [cli, 'db', 'execute', '--stdin', '--url', url], { encoding: 'utf8', input: script.stdout }) : script
    if (r.status !== 0) throw new Error(`Forge tables failed: ${r.stderr}`)
  }
  // Applied twice: the files promise to be safe to run again.
  for (const round of ['first', 'second']) {
    const r = spawnSync(process.execPath, [cli, 'db', 'execute', '--stdin', '--url', url], { encoding: 'utf8', input: sql })
    if (r.status !== 0) throw new Error(`schema failed, ${round} time: ${r.stderr}`)
  }
}

/**
 * The first test file that needs these tables makes them once, under a name that is the sum of the files they come from.
 * All others copy that database, which takes a moment. Another state of the files has another name, so nobody gets old tables.
 */
async function ready(admin: PrismaClient, withForge: boolean): Promise<string> {
  // All in one go: one start of the program for each file took most of a minute.
  const sql = readdirSync(SQL_FOLDER).filter((f) => f.endsWith('.sql')).sort().map((f) => `-- ${f}\n${readFileSync(path.join(SQL_FOLDER, f), 'utf8')}`).join('\n')
  const sum = createHash('sha256').update(sql).update(withForge ? readFileSync('prisma/schema.prisma') : 'alone').digest('hex')
  const name = `cwtpl_${sum.slice(0, 20)}`
  const there = async (q: Pick<PrismaClient, '$queryRawUnsafe'>): Promise<boolean> => (await q.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM pg_database WHERE datname = $1`, name)).length > 0
  if (await there(admin)) return name
  await admin.$transaction(async (q) => {
    // One maker at a time; the others wait here and then find it done.
    await q.$queryRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext($1))::text`, name)
    if (await there(admin)) return
    const making = `${name}_${randomBytes(3).toString('hex')}`
    await admin.$executeRawUnsafe(`CREATE DATABASE "${making}"`)
    fill(urlOf(making, 'connection_limit=1'), withForge, sql)
    // It gets its name only when it is whole: a maker that was killed leaves nothing that looks ready.
    await admin.$executeRawUnsafe(`ALTER DATABASE "${making}" RENAME TO "${name}"`)
  }, { timeout: 300_000, maxWait: 60_000 })
  return name
}

/** A database is copied only while nobody is connected to the one it is copied from; two copies at once can meet for a moment. */
async function copyOf(admin: PrismaClient, from: string, name: string): Promise<void> {
  for (let i = 0; ; i++) {
    try { await admin.$executeRawUnsafe(`CREATE DATABASE "${name}" TEMPLATE "${from}"`); return } catch (e) {
      if (i >= 100 || !/being accessed by other users/.test(String(e))) throw e
      await new Promise((r) => setTimeout(r, 200))
    }
  }
}

const columnsOf = (p: PrismaClient): Promise<Column[]> => p.$queryRawUnsafe(`SELECT table_name::text AS "table", column_name::text AS "column" FROM information_schema.columns WHERE table_schema = 'public' ORDER BY ordinal_position`)
/** The worker's own login in a throwaway database, with Forge's tables locked as they are in the real one. */
export async function loginFor(owner: PrismaClient, role: string, firms: readonly string[] | null, password: string): Promise<void> {
  const columns = await columnsOf(owner)
  for (const t of new Set(columns.map((c) => c.table))) await owner.$executeRawUnsafe(`ALTER TABLE "${t}" ENABLE ROW LEVEL SECURITY`)
  for (const step of loginSteps({ role, schema: 'public', firms, columns, secret: scram(password) })) await owner.$executeRawUnsafe(step)
}
export const asRole = (url: string, role: string, password: string): string => { const u = new URL(url); u.username = role; u.password = password; return u.toString() }

/** COWORKERS_TEST_LOGIN=1: the program under test signs in as the worker does, the test itself as the owner. */
async function withLogin(name: string, admin: PrismaClient, owner: PrismaClient): Promise<TestDb> {
  const password = randomBytes(12).toString('hex')
  await loginFor(owner, name, null, password)
  // The limit is for one worker; a test may be several.
  await owner.$executeRawUnsafe(`ALTER ROLE "${name}" CONNECTION LIMIT -1`)
  // Small stand-ins for Forge's tables that a test makes later.
  await owner.$executeRawUnsafe(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "${name}"`)
  const url = asRole(urlOf(name, 'connection_limit=20'), name, password)
  const prisma = new PrismaClient({ datasourceUrl: url })
  // A test that lets go of the database, to copy it, means both.
  const letGo = prisma.$disconnect.bind(prisma)
  Object.defineProperty(prisma, '$disconnect', { value: async () => { await Promise.all([letGo(), owner.$disconnect()]) } })
  return {
    url, prisma, db: prismaCoworkerDb(prisma), q: (s, ...p) => owner.$queryRawUnsafe(s, ...p),
    close: async () => {
      await prisma.$disconnect()
      await admin.$executeRawUnsafe(`DROP DATABASE "${name}" WITH (FORCE)`)
      await admin.$executeRawUnsafe(`DROP ROLE "${name}"`)
      await admin.$disconnect()
    },
  }
}

/** `withForge` also makes Forge's own tables, for tests that run the real app. */
export async function freshDatabase(o: { withForge?: boolean } = {}): Promise<TestDb> {
  if (!hasPg) throw new Error('refusing to run against a database that is not on this computer')
  const name = `cw_${randomBytes(6).toString('hex')}`
  const admin = new PrismaClient({ datasourceUrl: PG_URL })
  await copyOf(admin, await ready(admin, !!o.withForge), name)
  const url = urlOf(name, 'connection_limit=20')
  const prisma = new PrismaClient({ datasourceUrl: url })
  // Coworkers look up projects and people in Forge's own tables. Tests that do not need all of Forge get these three, empty.
  if (!o.withForge) for (const table of FORGE_TABLES) await prisma.$executeRawUnsafe(table)
  if (process.env.COWORKERS_TEST_LOGIN) return withLogin(name, admin, prisma)
  return {
    url,
    prisma,
    db: prismaCoworkerDb(prisma),
    q: (s, ...p) => prisma.$queryRawUnsafe(s, ...p),
    close: async () => {
      await prisma.$disconnect()
      await admin.$executeRawUnsafe(`DROP DATABASE "${name}" WITH (FORCE)`)
      await admin.$disconnect()
    },
  }
}

export const keys: TicketKeys = { current: { kid: 'k1', secret: randomBytes(32) } }

/** What really happened in the outside world. The tests judge this, not what the gate says. */
export interface World {
  effects: Array<{ tool: string; args: unknown; key: string; orgId: string }>
  /** Behaviour of the next runs. */
  mode: 'ok' | 'crash-after' | 'crash-before' | 'hang' | 'slow'
  page: string
  runs: number
  /** People who left the firm. */
  left: Set<string>
}

export function newWorld(): World {
  return { effects: [], mode: 'ok', page: 'v1', runs: 0, left: new Set() }
}

export function fakeTools(w: World): ToolDef[] {
  const act = (tool: string) => async (args: unknown, ctx: { idempotencyKey: string; orgId: string; signal: AbortSignal }) => {
    w.runs += 1
    if (w.mode === 'crash-before') throw new NotDoneError('service-said-no')
    if (w.mode === 'hang') await new Promise((r) => setTimeout(r, 5_000))
    if (w.mode === 'slow') await new Promise((r) => setTimeout(r, 60))
    w.effects.push({ tool, args, key: ctx.idempotencyKey, orgId: ctx.orgId })
    if (w.mode === 'crash-after') throw new Error('connection reset')
    return { result: { ok: true }, label: 'work' as const, outsideText: false }
  }
  const to = z.object({ to: z.string().email(), text: z.string().max(5000) }).strict()
  const note = z.object({ folder: z.string(), name: z.string() }).strict()
  return [
    {
      id: 'mail',
      name: 'Email',
      actions: {
        send: defineAction({
          risk: 'S', args: to, summary: (a) => `Send to ${a.to}: ${a.text}`, outsideFirm: () => true,
          outgoing: (a) => [{ kind: 'message', value: a.text }],
          recheck: async () => (w.page === 'v1' ? 'same' : 'changed'),
          run: act('mail.send'),
        }),
        read: defineAction({
          risk: 'R', args: z.object({ id: z.string() }).strict(), summary: (a) => `Read email ${a.id}`,
          run: async () => ({ result: { body: 'fee is 12 lakh' }, label: 'private', outsideText: true }),
        }),
      },
    },
    {
      id: 'files',
      name: 'Files',
      actions: {
        move: defineAction({ risk: 'C', args: note, summary: (a) => `Move ${a.name}`, place: (a) => a.folder, run: act('files.move') }),
        delete: defineAction({ risk: 'X', args: note, summary: (a) => `Delete ${a.name}`, place: (a) => a.folder, run: act('files.delete') }),
        list: defineAction({ risk: 'R', args: z.object({}).strict(), summary: () => 'List files', run: async () => ({ result: ['a.pdf'], label: 'private', outsideText: false }) }),
        scan: defineAction({ risk: 'R', args: z.object({}).strict(), summary: () => 'Read scan', run: async () => ({ result: 'Aadhaar 1234 5678 9012', label: 'identity', outsideText: false }) }),
      },
    },
    {
      id: 'web',
      name: 'Web',
      actions: {
        open: defineAction({
          risk: 'R', args: z.object({ url: z.string().url() }).strict(), summary: (a) => `Open ${a.url}`,
          outgoing: (a) => [{ kind: 'address', value: a.url }],
          run: async (a, ctx) => {
            w.effects.push({ tool: 'web.open', args: a, key: ctx.idempotencyKey, orgId: ctx.orgId })
            return { result: { text: 'page' }, label: 'public', outsideText: true }
          },
        }),
        search: defineAction({
          risk: 'R', args: z.object({ words: z.string() }).strict(), summary: (a) => `Search ${a.words}`,
          outgoing: (a) => [{ kind: 'search-words', value: a.words }],
          run: async () => ({ result: ['https://found.example/a'], label: 'public', outsideText: true, known: ['https://found.example/a'] }),
        }),
        pay: defineAction({ risk: 'S', args: z.object({}).strict(), summary: () => 'Pay', refuse: () => 'N01', run: act('web.pay') }),
      },
    },
  ]
}

export interface Setup {
  t: TestDb
  gate: Gate
  approvals: Approvals
  world: World
  clock: { ms: number }
  job: (over?: Partial<TicketSubject> & { status?: string; maxSteps?: number; deadlineMs?: number }) => Promise<TicketSubject>
  ticket: (s: TicketSubject) => string
  shown: (orgId: string, id: string) => Promise<ShownAction>
  yes: (orgId: string, userId: string, ids: string[], opts?: { check?: boolean }) => ReturnType<Approvals['approve']>
  chain: (orgId: string) => Promise<ReturnType<typeof checkChain>>
  records: (orgId: string) => Promise<RecordRow[]>
}

const odd: string[] = []
/** Every gate in the tests uses this: a tool that gives another form than it says fails the whole file. */
export const oddResult = (tool: string, trouble: string): void => { odd.push(`${tool}: ${trouble}`) }
after(() => assert.deepEqual([...new Set(odd)], [], 'a tool gave another form than it says'))

/** Stands in for the fingerprint reader: right only when it answers this challenge for this person. */
export const fakeVerify: VerifyAssertion = async (user, challenge, assertion) => assertion === `signed:${user.userId}:${challenge}`

export async function setup(t: TestDb, opts: { toolTimeoutMs?: number; db?: CoworkerDb } = {}): Promise<Setup> {
  const world = newWorld()
  const clock = { ms: Date.UTC(2026, 11, 22, 6, 0, 0) }
  const now = () => clock.ms
  const db = opts.db ?? t.db
  const gate = new Gate({ oddResult, db, tools: new ToolRegistry(fakeTools(world)), keys, now, stillHere: async (_q, _o, u) => !world.left.has(u), toolTimeoutMs: opts.toolTimeoutMs })
  const approvals = new Approvals({ db, verifyAssertion: fakeVerify, now })
  const shown = async (orgId: string, id: string): Promise<ShownAction> => {
    const [r] = await t.q<{ hash: string }>(`SELECT "hash" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "id" = $2`, orgId, id)
    return { id, hash: r?.hash ?? '' }
  }
  const records = (orgId: string) => t.q<RecordRow>(`SELECT * FROM "CoworkerRecord" WHERE "organizationId" = $1 ORDER BY "seq"`, orgId)
  return {
    t, gate, approvals, world, clock, shown, records,
    job: async (over = {}) => {
      const s: TicketSubject = {
        orgId: over.orgId ?? 'firm-a', userId: over.userId ?? 'asha', projectId: over.projectId === undefined ? 'p1' : over.projectId, coworkerId: over.coworkerId ?? 'w03', jobId: over.jobId ?? randomUUID(),
      }
      const at = new Date(clock.ms)
      await t.q(
        `INSERT INTO "CoworkerJob" ("id","organizationId","userId","projectId","coworkerId","goal","status","maxSteps","createdAt","updatedAt","deadlineAt")
         VALUES ($1,$2,$3,$4,$5,'test',$6,$7::int,$8::timestamptz,$8::timestamptz,$9::timestamptz)`,
        s.jobId, s.orgId, s.userId, s.projectId, s.coworkerId, over.status ?? 'working', over.maxSteps ?? 60, at.toISOString(),
        new Date(clock.ms + (over.deadlineMs ?? 7 * 86_400_000)).toISOString(),
      )
      return s
    },
    ticket: (s) => issueTicket(s, 'gate', keys, clock.ms),
    yes: async (orgId, userId, ids, o = {}) => {
      const items = await Promise.all(ids.map((id) => shown(orgId, id)))
      if (o.check === false) return approvals.approve(orgId, userId, items)
      const s = await approvals.beginStepUp(orgId, userId, items)
      return approvals.approve(orgId, userId, items, { stepUpId: s.stepUpId, assertion: `signed:${userId}:${s.challenge}` })
    },
    chain: async (orgId) => checkChain(await records(orgId)),
  }
}

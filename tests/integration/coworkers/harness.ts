// Shared set-up for the AI Coworkers tests: a throwaway database on THIS computer, fake tools that count what
// really happened, and fake people. Never points anywhere but localhost.
import '../../coworkers-lab/plain-ok'
import { spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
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
  `CREATE TABLE "User" ("id" text PRIMARY KEY, "organizationId" text, "name" text, "role" text, "isActive" boolean)`,
  `CREATE TABLE "Project" ("id" text PRIMARY KEY, "organizationId" text, "name" text, "leadId" text, "clientId" text)`,
  `CREATE TABLE "Client" ("id" text PRIMARY KEY, "organizationId" text, "name" text)`,
  `CREATE TABLE "ProjectMember" ("projectId" text, "userId" text)`,
]

/** `withForge` also makes Forge's own tables, for tests that run the real app. */
export async function freshDatabase(o: { withForge?: boolean } = {}): Promise<TestDb> {
  if (!hasPg) throw new Error('refusing to run against a database that is not on this computer')
  const name = `cw_${randomBytes(6).toString('hex')}`
  const admin = new PrismaClient({ datasourceUrl: PG_URL })
  await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`)
  const url = PG_URL.replace(/\/[^/?]*(?:\?(.*))?$/, (_all, more?: string) => `/${name}?connection_limit=20${more ? `&${more}` : ''}`)
  const cli = path.resolve('node_modules/prisma/build/index.js')
  if (o.withForge) {
    // The tables as one text, sent in one go. One by one they took five minutes on a database that is far away.
    const script = spawnSync(process.execPath, [cli, 'migrate', 'diff', '--from-empty', '--to-schema-datamodel', 'prisma/schema.prisma', '--script'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const r = script.status === 0 ? spawnSync(process.execPath, [cli, 'db', 'execute', '--stdin', '--url', url], { encoding: 'utf8', input: script.stdout }) : script
    if (r.status !== 0) throw new Error(`Forge tables failed: ${r.stderr}`)
  }
  // Applied twice: the files promise to be safe to run again.
  const files = readdirSync(path.resolve('lib/coworkers/sql')).filter((f) => f.endsWith('.sql')).sort()
  // All in one go: one start of the program for each file took most of a minute.
  const sql = files.map((f) => `-- ${f}\n${readFileSync(path.resolve('lib/coworkers/sql', f), 'utf8')}`).join('\n')
  for (const round of ['first', 'second']) {
    const r = spawnSync(process.execPath, [cli, 'db', 'execute', '--stdin', '--url', url], { encoding: 'utf8', input: sql })
    if (r.status !== 0) throw new Error(`schema failed, ${round} time: ${r.stderr}`)
  }
  const prisma = new PrismaClient({ datasourceUrl: url })
  // Coworkers look up projects and people in Forge's own tables. Tests that do not need all of Forge get these three, empty.
  if (!o.withForge) for (const table of FORGE_TABLES) await prisma.$executeRawUnsafe(table)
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

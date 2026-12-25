// Forge's real routes on a throwaway database: a signed-in person of one firm, a colleague, an admin, and somebody of
// another firm. Whoever tests a route goes in where the page goes in: login, origin, input check and answer included.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'

import type { NextRequest, NextResponse } from 'next/server'

import { freshDatabase, type TestDb } from './harness'

export type User = 'asha' | 'ravi' | 'boss' | 'zoya'
export const FIRM: Readonly<Record<User, string>> = { asha: 'firm-a', ravi: 'firm-a', boss: 'firm-a', zoya: 'firm-b' }
export const whoIs = (u: User): { orgId: string; userId: string } => ({ orgId: FIRM[u], userId: u })
export interface Answer { status: number; data: unknown; error: string | null; which?: string[]; headers: Headers; bytes: Buffer }
type Handler = (r: NextRequest, ctx: { params: Record<string, string> }) => Promise<NextResponse>
export interface Routes {
  t: TestDb
  get: (u: User | null, at: string) => Promise<Answer>
  post: (u: User | null, at: string, body?: unknown, more?: Record<string, string>) => Promise<Answer>
  /** The answer when it must be good. */
  ok: <T = Record<string, unknown>>(a: Promise<Answer>) => Promise<T>
  no: (a: Promise<Answer>, status: number, why?: string) => Promise<Answer>
  close: () => Promise<void>
}
const SITE = 'https://forge.example'
const PROJECTS = [['p1', 'firm-a', 'asha'], ['p2', 'firm-a', 'ravi'], ['pz', 'firm-b', 'zoya']] as const

/** `boards/abc` is `boards/[id]`, unless a folder has that name. */
function fileOf(at: string): { file: string; params: Record<string, string> } {
  const [params, parts] = [{} as Record<string, string>, [] as string[]]
  for (const p of at.split('/')) {
    if (existsSync(path.resolve('app/api/coworkers', ...parts, p))) parts.push(p)
    else { params.id = decodeURIComponent(p); parts.push('[id]') }
  }
  return { file: path.resolve('app/api/coworkers', ...parts, 'route.ts'), params }
}

export async function routeWorld(): Promise<Routes> {
  const t = await freshDatabase({ withForge: true })
  // Set before Forge's own database file is loaded, so it can only ever reach this throwaway database.
  Object.assign(process.env, { DATABASE_URL: t.url, DIRECT_URL: t.url, JWT_SECRET: 'x'.repeat(40), COWORKERS_ORG_IDS: 'firm-a,firm-b', COWORKERS_SITE_ID: 'forge.example', COWORKERS_ORIGINS: SITE, FIELD_ENCRYPTION_KEY: 'only for this test' })
  const { prisma } = await import('../../../lib/db')
  const { signToken, COOKIE_NAME } = await import('../../../lib/auth')
  const { NextRequest: Real } = await import('next/server')
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const u of Object.keys(FIRM) as User[]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$1 || '@example.com','x',$3::"Role",false,now())`, u, FIRM[u], u === 'boss' ? 'ADMIN' : 'EMPLOYEE')
  for (const [id, org, lead] of PROJECTS) await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ($1,$2,'School ' || $1,'ACTIVE','MEDIUM',$3,now())`, id, org, lead)
  for (const [id, org, lead] of PROJECTS) await t.q(`INSERT INTO "ProjectMember" ("id","organizationId","userId","projectId") VALUES ($1 || $3,$2,$3,$1)`, id, org, lead)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','Qwen','q','http://x',true,60000,4000,0,0,'{tools}',true)`)
  const cookie = (u: User | null): Record<string, string> => (u ? { cookie: `${COOKIE_NAME}=${signToken({ userId: u, email: `${u}@example.com`, role: u === 'boss' ? 'ADMIN' : 'EMPLOYEE', isOnboarding: false, mustChangePassword: false, organizationId: FIRM[u] })}` } : {})
  const go = async (method: 'GET' | 'POST', u: User | null, at: string, body?: unknown, more: Record<string, string> = {}): Promise<Answer> => {
    const [where = '', query = ''] = at.split('?')
    const { file, params } = fileOf(where)
    assert.ok(existsSync(file), `no route for ${at}`)
    const handler = ((await import(file)) as Record<string, Handler | undefined>)[method]
    assert.ok(handler, `${at} takes no ${method}`)
    const raw = Buffer.isBuffer(body)
    const init = method === 'GET' ? { headers: cookie(u) } : { headers: { ...cookie(u), origin: SITE, 'content-type': raw ? 'application/octet-stream' : 'application/json', ...more }, body: raw ? new Uint8Array(body) : JSON.stringify(body ?? {}) }
    const res = await handler(new Real(`${SITE}/api/coworkers/${where}${query ? `?${query}` : ''}`, { method, ...init } as never), { params })
    const bytes = Buffer.from(await res.arrayBuffer())
    const json = /json/.test(res.headers.get('content-type') ?? '') ? (JSON.parse(bytes.toString('utf8')) as { data: unknown; error: string | null; which?: string[] }) : { data: null, error: null }
    return { status: res.status, headers: res.headers, bytes, ...json }
  }
  return {
    t, get: (u, at) => go('GET', u, at), post: (u, at, body, more) => go('POST', u, at, body, more),
    ok: async <T>(a: Promise<Answer>) => { const r = await a; assert.equal(r.status, 200, JSON.stringify([r.status, r.error, r.which])); assert.equal(r.headers.get('cache-control'), 'no-store'); return r.data as T },
    no: async (a, status, why) => { const r = await a; assert.deepEqual([r.status, why === undefined ? undefined : r.error], [status, why]); return r },
    close: async () => { await prisma.$disconnect(); await t.close() },
  }
}

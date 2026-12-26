/**
 * The Coworkers page's way in: checks who is asking, then hands over to the desk and the approvals. Off unless
 * this installation turns it on for the person's firm, so merging this code changes nothing by itself.
 */
import { NextResponse, type NextRequest } from 'next/server'
import type { z } from 'zod'

import { errorResponse, successResponse } from '@/lib/api-helpers'
import { getTokenFromCookies, verifyToken } from '@/lib/auth'
import { authenticateActive } from '@/lib/authz'
import { prisma } from '@/lib/db'

import { Approvals } from './approvals'
import { autodeskApp } from './autodesk-sign-in'
import { prismaCoworkerDb, type CoworkerDb } from './db'
import { Desk } from './desk'
import { Link, type SignedRequest } from './link'
import { Passkeys, type Person } from './passkeys'
import { speechFrom, type SpeechPlace } from './speech'
import type { CallHead } from './call-sign'
import { staffOf } from './staff'
import { isRestoring } from './book'
import type { StillHere, Taken } from './calls'
import { firmGoing } from './firm-leaves'
import { noticeSilence } from './alerts'
import { onRigList } from './rig-view'

const FRESH_SIGN_IN_MS = 10 * 60_000
const MAX_BODY = 64 * 1024
const MAX_RESULT_BODY = 1024 * 1024

export interface Coworkers { who: Person; email: string; desk: Desk; approvals: Approvals; passkeys: Passkeys; link: Link; canConnect: boolean; fresh: boolean; db: CoworkerDb; /** Forge's own addresses. */ origins: readonly string[]; speech: SpeechPlace | null; /** On RIG's own list: sees numbers of every firm. */ rig: boolean; rigPeople: string[]; /** The firms that have coworkers on. */ orgs: string[]; /** Forge's number at Autodesk, never the secret. Null: not set up. */ autodeskId: string | null }

const list = (v: string | undefined): string[] => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean)
const settings = () => ({ orgs: list(process.env.COWORKERS_ORG_IDS), siteId: process.env.COWORKERS_SITE_ID ?? '', origins: list(process.env.COWORKERS_ORIGINS), commandKey: process.env.COWORKERS_COMMAND_PUBLIC_KEY ?? '', rigPeople: list(process.env.COWORKERS_RIG_PEOPLE) })
const linkOf = (db: CoworkerDb, orgs: string[], commandKey: string) => new Link({ db, commandKey, stillHere: staffOf(orgs) })

type Handler<B> = (c: Coworkers, body: B, params: Record<string, string>, request: NextRequest) => Promise<NextResponse | unknown>

async function jsonBody<B>(request: NextRequest, schema?: z.ZodType<B>): Promise<{ body: B } | { no: NextResponse }> {
  if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) return { no: errorResponse('Send JSON.', 415) }
  const text = await request.text()
  if (text.length > MAX_BODY) return { no: errorResponse('That is too long.', 413) }
  let raw: unknown
  try {
    raw = JSON.parse(text || '{}')
  } catch {
    return { no: errorResponse('Send JSON.', 400) }
  }
  const parsed = schema?.safeParse(raw)
  if (parsed && !parsed.success) return { no: errorResponse('Something is missing or wrong in this request.', 400) }
  return { body: (parsed ? parsed.data : undefined) as B }
}

let lookedAt = 0
/** A worker that stands still cannot say so itself. While somebody uses the page, the page looks for it: at most once a minute. */
async function lookForWorker(db: CoworkerDb): Promise<void> {
  if (Date.now() - lookedAt < 60_000) return
  lookedAt = Date.now()
  // The person's own request goes on, whatever comes of this.
  await noticeSilence(db).catch((e: unknown) => console.error('[coworkers] could not look for the worker:', e instanceof Error ? e.name : 'unknown'))
}

/** Every Coworkers route goes through here, so none can forget a check. */
export function route<B = undefined>(handler: Handler<B>, schema?: z.ZodType<B>, bytesUpTo = 0) {
  return async (request: NextRequest, ctx?: { params?: Record<string, string> }): Promise<NextResponse> => {
    const { orgs, siteId, origins, commandKey, rigPeople } = settings()
    if (orgs.length === 0 || !siteId || origins.length === 0) return errorResponse('Not found', 404)
    const token = getTokenFromCookies(request)
    const claims = token ? verifyToken(token) : null
    if (!claims) return errorResponse('Please sign in.', 401)
    const orgId = claims.organizationId ?? ''
    if (!orgs.includes(orgId) || claims.isExternal || claims.isOnboarding || claims.mustChangePassword) return errorResponse('Not found', 404)
    if (!(await authenticateActive(request))) return errorResponse('Please sign in.', 401)
    let body = undefined as B
    if (request.method !== 'GET') {
      // Another website open in the same browser must not be able to act here with the person's sign-in.
      if (!origins.includes(request.headers.get('origin') ?? '')) return errorResponse('This request did not come from Forge.', 403)
      if (bytesUpTo > 0) {
        // This type makes a browser ask first before another site may send it; the check above refuses that site anyway.
        if (request.headers.get('content-type') !== 'application/octet-stream') return errorResponse('Send a file.', 415)
        const bytes = await bodyUpTo(request, bytesUpTo)
        if (!bytes) return errorResponse('too-big', 413)
        body = bytes as B
      } else {
        const got = await jsonBody(request, schema)
        if ('no' in got) return got.no
        body = got.body
      }
    }
    const db = prismaCoworkerDb(prisma as never)
    const signedInAt = ((claims as { iat?: number }).iat ?? 0) * 1000
    const fresh = Date.now() - signedInAt < FRESH_SIGN_IN_MS
    const passkeys = new Passkeys({ db, siteId, origins, signedInRecently: async () => fresh })
    const c: Coworkers = { who: { orgId, userId: claims.userId }, email: claims.email, desk: new Desk({ db }), approvals: new Approvals({ db, verifyAssertion: passkeys.verify }), passkeys, link: linkOf(db, orgs, commandKey), canConnect: commandKey !== '', fresh, db, origins, speech: speechFrom(process.env), autodeskId: autodeskApp(process.env)?.clientId ?? null, orgs, rigPeople, rig: onRigList(rigPeople, { orgId, userId: claims.userId }) }
    await lookForWorker(db)
    try {
      // An older copy of the database is being put right: a yes given now could be for something done long ago.
      if (request.method !== 'GET' && (await db.tx(isRestoring))) return refused('restoring', 503)
      // While everything of a firm is being deleted nothing new may be written for it. Only the page about that still answers.
      if (!request.nextUrl.pathname.startsWith('/api/coworkers/leave-firm') && (await db.tx((q) => firmGoing(q, orgId))) === 'deleting') return refused('firm-leaves')
      const out = await handler(c, body, ctx?.params ?? {}, request)
      const res = out instanceof Response ? (out as NextResponse) : successResponse(out)
      res.headers.set('cache-control', 'no-store')
      return res
    } catch (error) {
      // The type only: a database message can hold the content of a job.
      console.error('[coworkers] request failed:', error instanceof Error ? error.name : 'unknown')
      return errorResponse('Something went wrong. Nothing was approved or sent.', 500)
    }
  }
}

/** For other services, without a login. Only for a place that is Forge's own, and only while this installation has coworkers on. */
export function aboutForge(request: NextRequest, make: (origin: string) => Record<string, unknown>): NextResponse {
  const { orgs, origins } = settings()
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host')
  const own = origins.find((o) => URL.canParse(o) && new URL(o).host === host)
  // Plain, not in Forge's usual envelope: the form of this document is fixed by the standard.
  return orgs.length > 0 && own ? NextResponse.json(make(own), { headers: { 'cache-control': 'public, max-age=3600' } }) : errorResponse('Not found', 404)
}

/**
 * The add-on's way in. It has no login: each request is signed with the computer's own key instead. No cookies are
 * read here, so nothing on a web page can use the person's sign-in to get in.
 */
export function linkRoute<B>(schema: z.ZodType<B>, handler: (link: Link, signed: (path: string) => SignedRequest, body: B) => Promise<unknown | null>) {
  return async (request: NextRequest): Promise<NextResponse> => {
    const { orgs, commandKey } = settings()
    if (orgs.length === 0 || !commandKey) return errorResponse('Not found', 404)
    const text = await request.text()
    if (text.length > MAX_RESULT_BODY) return errorResponse('That is too long.', 413)
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch {
      return errorResponse('Send JSON.', 400)
    }
    const parsed = schema.safeParse(raw)
    if (!parsed.success) return errorResponse('Something is missing or wrong in this request.', 400)
    const h = (n: string): string => (request.headers.get(`x-forge-${n}`) ?? '').slice(0, 500)
    const signed = (path: string): SignedRequest => ({ computerId: h('computer'), counter: Number(h('counter')), signature: h('signature'), path, body: text })
    try {
      const out = await handler(linkOf(prismaCoworkerDb(prisma as never), orgs, commandKey), signed, parsed.data)
      const res = out === null ? errorResponse('This computer is not connected.', 401) : successResponse(out)
      res.headers.set('cache-control', 'no-store')
      return res
    } catch (error) {
      console.error('[coworkers] link failed:', error instanceof Error ? error.name : 'unknown')
      return errorResponse('Something went wrong.', 500)
    }
  }
}

/**
 * Another program that starts a job. It has no login and no cookie is read, so a page in somebody's browser gains nothing
 * here: only the signature counts. "Not there", "not on" and "not signed" get the same answer.
 */
export function callRoute(take: (o: { db: CoworkerDb; stillHere: StillHere }, id: string, head: CallHead, body: Uint8Array) => Promise<Taken>) {
  return async (request: NextRequest, ctx?: { params?: Record<string, string> }): Promise<NextResponse> => {
    const { orgs } = settings()
    if (orgs.length === 0) return errorResponse('Not found', 404)
    const h = (n: string): string => (request.headers.get(`webhook-${n}`) ?? '').slice(0, 1000)
    try {
      const body = await bodyUpTo(request, MAX_BODY)
      if (!body) return errorResponse('That is too long.', 413)
      const out = await take({ db: prismaCoworkerDb(prisma as never), stillHere: staffOf(orgs) }, ctx?.params?.id ?? '', { id: h('id'), time: h('timestamp'), signature: h('signature') }, body)
      const res = out === 'taken' ? NextResponse.json({ ok: true }, { status: 202 }) : out === 'later' ? errorResponse('Too many calls. Try again later.', 429) : out === 'not-json' ? errorResponse('Send JSON.', 400) : errorResponse('Not found', 404)
      if (out === 'later') res.headers.set('retry-after', '900')
      res.headers.set('cache-control', 'no-store')
      return res
    } catch (error) {
      console.error('[coworkers] call failed:', error instanceof Error ? error.name : 'unknown')
      return errorResponse('Something went wrong. Please send it again.', 500)
    }
  }
}

/** Stops reading as soon as it is too long, so nobody can fill the memory. */
async function bodyUpTo(request: NextRequest, max: number): Promise<Buffer | null> {
  if (Number(request.headers.get('content-length') ?? 0) > max) return null
  const parts: Uint8Array[] = []
  let size = 0
  const reader = request.body?.getReader()
  for (let r = await reader?.read(); r && !r.done; r = await reader?.read()) {
    size += r.value.length
    if (size > max) { await reader?.cancel(); return null }
    parts.push(r.value)
  }
  return Buffer.concat(parts)
}

/** A file to keep. Always saved, never shown inside Forge: it may come from anyone. */
export const saved = (name: string, bytes: Buffer): Response => new Response(new Uint8Array(bytes), {
  headers: {
    'content-type': 'application/octet-stream', 'content-length': String(bytes.length), 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'",
    'content-disposition': `attachment; filename="file"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`)}`,
  },
})

/** "No" with a reason the page can explain. */
export const refused = (why: string, status = 409): NextResponse => errorResponse(why, status)

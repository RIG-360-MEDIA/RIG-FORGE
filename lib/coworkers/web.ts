/**
 * The Coworkers page's way in: checks who is asking, then hands over to the desk and the approvals. Off unless
 * this installation turns it on for the person's firm, so merging this code changes nothing by itself.
 */
import type { NextRequest, NextResponse } from 'next/server'
import type { z } from 'zod'

import { errorResponse, successResponse } from '@/lib/api-helpers'
import { getTokenFromCookies, verifyToken } from '@/lib/auth'
import { authenticateActive } from '@/lib/authz'
import { prisma } from '@/lib/db'

import { Approvals } from './approvals'
import { prismaCoworkerDb, type CoworkerDb } from './db'
import { Desk } from './desk'
import { Passkeys, type Person } from './passkeys'

const FRESH_SIGN_IN_MS = 10 * 60_000
const MAX_BODY = 64 * 1024

export interface Coworkers { who: Person; email: string; desk: Desk; approvals: Approvals; passkeys: Passkeys; db: CoworkerDb }

const list = (v: string | undefined): string[] => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean)
const settings = () => ({ orgs: list(process.env.COWORKERS_ORG_IDS), siteId: process.env.COWORKERS_SITE_ID ?? '', origins: list(process.env.COWORKERS_ORIGINS) })

type Handler<B> = (c: Coworkers, body: B, params: Record<string, string>) => Promise<NextResponse | unknown>

/** Every Coworkers route goes through here, so none can forget a check. */
export function route<B = undefined>(handler: Handler<B>, schema?: z.ZodType<B>) {
  return async (request: NextRequest, ctx?: { params?: Record<string, string> }): Promise<NextResponse> => {
    const { orgs, siteId, origins } = settings()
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
      if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) return errorResponse('Send JSON.', 415)
      const text = await request.text()
      if (text.length > MAX_BODY) return errorResponse('That is too long.', 413)
      let raw: unknown
      try {
        raw = JSON.parse(text || '{}')
      } catch {
        return errorResponse('Send JSON.', 400)
      }
      const parsed = schema?.safeParse(raw)
      if (parsed && !parsed.success) return errorResponse('Something is missing or wrong in this request.', 400)
      if (parsed) body = parsed.data
    }
    const db = prismaCoworkerDb(prisma as never)
    const signedInAt = ((claims as { iat?: number }).iat ?? 0) * 1000
    const passkeys = new Passkeys({ db, siteId, origins, signedInRecently: async () => Date.now() - signedInAt < FRESH_SIGN_IN_MS })
    const c: Coworkers = { who: { orgId, userId: claims.userId }, email: claims.email, desk: new Desk({ db }), approvals: new Approvals({ db, verifyAssertion: passkeys.verify }), passkeys, db }
    try {
      const out = await handler(c, body, ctx?.params ?? {})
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

/** "No" with a reason the page can explain. */
export const refused = (why: string, status = 409): NextResponse => errorResponse(why, status)

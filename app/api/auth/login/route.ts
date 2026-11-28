import { type NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { comparePassword, signToken, COOKIE_NAME } from '@/lib/auth'
import { resolveCapabilities } from '@/lib/permissions'
import { getOrgBranding } from '@/lib/org-branding'
import { featuresForOrg } from '@/lib/org-features'
import { successResponse, errorResponse } from '@/lib/api-helpers'
import { istDateOnly } from '@/lib/date-ist'
import { clearLoginFailures, loginRetryAfter, recordLoginFailure } from '@/lib/login-throttle'
import type { AuthUser, ApiResponse } from '@/lib/types'

const COOKIE_MAX_AGE = 60 * 60 * 24 * 7
// bcrypt hash of a random string nobody knows (cost 12, like real hashes).
const DUMMY_HASH = '$2a$12$KmOTaKIounA6cZl8Xq5drugrWxaAd8rKNFlhW0HqIsAKwZBPGAPeC'

export async function POST(request: NextRequest): Promise<NextResponse<ApiResponse<AuthUser> | ApiResponse<never>>> {
  try {
    let body: unknown
    try { body = await request.json() } catch { return errorResponse('Request body must be valid JSON', 400) }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return errorResponse('Request body must be a JSON object', 400)
    const { email, password } = body as Record<string, unknown>
    if (!email || typeof email !== 'string' || email.trim().length === 0) return errorResponse('email is required', 400)
    if (!password || typeof password !== 'string' || password.length === 0) return errorResponse('password is required', 400)

    const wait = loginRetryAfter(email)
    if (wait > 0) {
      const res = errorResponse('Too many failed sign-in attempts. Try again in a few minutes.', 429)
      res.headers.set('Retry-After', String(wait))
      return res
    }

    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() },
      include: { customRole: { select: { permissions: true, isExternal: true } } },
    })
    // Compare against a dummy hash when the account does not exist, so an
    // unknown email takes as long as a wrong password and the two cannot be
    // told apart by timing.
    const valid = await comparePassword(password, user?.passwordHash ?? DUMMY_HASH)
    if (!user || !valid) {
      recordLoginFailure(email)
      return errorResponse('Invalid email or password', 401)
    }
    // Only after the password is right: otherwise anyone could learn that an
    // email belongs to a deactivated account without knowing its password.
    if (!user.isActive) return errorResponse('Account is deactivated', 403)
    clearLoginFailures(email)

    // Embed capabilities in the token ONLY for users with a custom role, so
    // normal admins/employees keep their legacy (undefined) access shape.
    const capabilities = user.customRole
      ? [...resolveCapabilities(user.role, user.customRole)]
      : undefined
    const isExternal = user.customRole?.isExternal === true

    const token = signToken({ userId: user.id, email: user.email, role: user.role, isOnboarding: user.isOnboarding, mustChangePassword: user.mustChangePassword, organizationId: user.organizationId, capabilities, ...(isExternal && { isExternal: true }) })
    if (!token) return errorResponse('Authentication service unavailable', 503)

    // If approved user: set WORKING + create daily activity.
    // Fire-and-forget: a transient DB blip on these presence writes must NOT
    // fail the whole login response — the user is already authenticated.
    if (!user.isOnboarding) {
      const today = istDateOnly()
      void Promise.all([
        prisma.user.update({ where: { id: user.id }, data: { currentStatus: 'WORKING' } }),
        prisma.dailyActivity.upsert({
          where: { userId_date: { userId: user.id, date: today } },
          update: { wasActive: true, lastSeenAt: new Date() },
          // organizationId set explicitly: login runs BEFORE any company is
          // known, so without it the row fell back to the rig360 default — every
          // Trijya login created a row filed under the wrong company (58 found).
          create: { userId: user.id, organizationId: user.organizationId, date: today, wasActive: true, lastSeenAt: new Date() },
        }),
      ]).catch((err: unknown) => {
        const code = (err as { code?: string })?.code ?? 'UNKNOWN'
        console.warn(`[POST /api/auth/login] presence update failed (non-fatal, code=${code})`)
      })
    }

    const branding = await getOrgBranding(user.organizationId)
    const authUser: AuthUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role as AuthUser['role'],
      avatarUrl: user.avatarUrl,
      currentStatus: user.isOnboarding ? 'NOT_WORKING' : 'WORKING',
      isOnboarding: user.isOnboarding,
      mustChangePassword: user.mustChangePassword,
      createdAt: user.createdAt,
      orgName: branding.orgName,
      orgShort: branding.orgShort,
      // Which company tools to show (payments, proposals, task planning).
      features: featuresForOrg(user.organizationId),
    }

    const response = successResponse(authUser)
    response.cookies.set(COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: COOKIE_MAX_AGE,
    })
    return response
  } catch (error) {
    console.error('[POST /api/auth/login]', error)
    return errorResponse('An unexpected error occurred', 500)
  }
}

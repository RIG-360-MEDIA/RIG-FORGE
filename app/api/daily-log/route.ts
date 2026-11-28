import { type NextRequest } from 'next/server'

import { prisma } from '@/lib/db'
import { getTokenFromCookies, verifyToken } from '@/lib/auth'
import { successResponse, errorResponse } from '@/lib/api-helpers'
import type { DailyLogEntry } from '@/lib/types'
import { istDateOnly } from '@/lib/date-ist'

const MAX_WORK_SUMMARY_LENGTH = 2000
const MAX_NOTES_LENGTH = 20000

// Key daily logs by the IST calendar day (see lib/date-ist.ts) so they line up
// with heartbeats/activity and the crons regardless of the UTC server clock.
function getToday(): Date {
  return istDateOnly()
}

export async function GET(request: NextRequest) {
  try {
    const token = getTokenFromCookies(request)
    if (!token) return errorResponse('Authentication required', 401)

    const payload = verifyToken(token)
    if (!payload) return errorResponse('Invalid or expired token', 401)

    const today = getToday()

    const log = await prisma.dailyLog.findUnique({
      where: {
        userId_date: {
          userId: payload.userId,
          date: today,
        },
      },
    })

    const result: DailyLogEntry | null = log
      ? {
          id: log.id,
          userId: log.userId,
          date: log.date,
          workSummary: log.workSummary,
          notes: log.notes,
          isLocked: log.isLocked,
          createdAt: log.createdAt,
          updatedAt: log.updatedAt,
        }
      : null

    return successResponse(result)
  } catch (error) {
    console.error('[GET /api/daily-log] Unexpected error:', error)
    return errorResponse('Internal server error', 500)
  }
}

export async function POST(request: NextRequest) {
  try {
    const token = getTokenFromCookies(request)
    if (!token) return errorResponse('Authentication required', 401)

    const payload = verifyToken(token)
    if (!payload) return errorResponse('Invalid or expired token', 401)

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return errorResponse('Invalid JSON body', 400)
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return errorResponse('Request body must be a JSON object', 400)
    }
    if (!('workSummary' in body)) {
      return errorResponse('workSummary is required', 400)
    }

    const { workSummary, notes } = body as { workSummary: unknown; notes?: unknown }

    if (typeof workSummary !== 'string' || workSummary.trim().length === 0) {
      return errorResponse('workSummary must be a non-empty string', 400)
    }

    if (workSummary.trim().length > MAX_WORK_SUMMARY_LENGTH) {
      return errorResponse(
        `workSummary must be ${MAX_WORK_SUMMARY_LENGTH} characters or fewer`,
        400
      )
    }

    const validatedNotes =
      notes !== undefined && notes !== null && typeof notes === 'string'
        ? notes
        : null
    if (validatedNotes !== null && validatedNotes.length > MAX_NOTES_LENGTH) {
      return errorResponse(`notes must be ${MAX_NOTES_LENGTH} characters or fewer`, 400)
    }

    const today = getToday()

    // Check for lock before upsert
    const existing = await prisma.dailyLog.findUnique({
      where: {
        userId_date: {
          userId: payload.userId,
          date: today,
        },
      },
      select: { isLocked: true },
    })

    if (existing?.isLocked) {
      return errorResponse('Log is locked', 403)
    }

    const key = { userId_date: { userId: payload.userId, date: today } }
    const update = { workSummary: workSummary.trim(), notes: validatedNotes }
    let log
    try {
      log = await prisma.dailyLog.upsert({
        where: key,
        create: {
          userId: payload.userId,
          date: today,
          ...update,
          isLocked: false,
        },
        update,
      })
    } catch (e) {
      // The org-scope where makes Prisma do read-then-insert, so two POSTs for
      // the same user/day can both try the insert. The winner's row now exists,
      // so retry once as a plain update instead of returning 500.
      if ((e as { code?: unknown })?.code !== 'P2002') throw e
      log = await prisma.dailyLog.update({ where: key, data: update })
    }

    const result: DailyLogEntry = {
      id: log.id,
      userId: log.userId,
      date: log.date,
      workSummary: log.workSummary,
      notes: log.notes,
      isLocked: log.isLocked,
      createdAt: log.createdAt,
      updatedAt: log.updatedAt,
    }

    return successResponse(result, 200)
  } catch (error) {
    console.error('[POST /api/daily-log] Unexpected error:', error)
    return errorResponse('Internal server error', 500)
  }
}

import type { NextRequest, NextResponse } from 'next/server'

import { errorResponse, successResponse } from '@/lib/api-helpers'
import { noticeSilence } from '@/lib/coworkers/alerts'
import { prismaCoworkerDb } from '@/lib/coworkers/db'
import { isCronAuthorized } from '@/lib/cron'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

/** Is the coworkers' worker alive? For the nights, when nobody has the page open. Every few minutes is enough. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isCronAuthorized(request)) return errorResponse('Unauthorized', 401)
  try {
    return successResponse({ silent: await noticeSilence(prismaCoworkerDb(prisma as never)) })
  } catch (error) {
    console.error('[coworkers] could not look for the worker:', error instanceof Error ? error.name : 'unknown')
    return errorResponse('Could not look.', 500)
  }
}

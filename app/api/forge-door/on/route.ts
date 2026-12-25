import { type NextRequest } from 'next/server'

import { successResponse } from '@/lib/api-helpers'
import { doorPerson } from '@/lib/rag/forge-door/person'

export const dynamic = 'force-dynamic'

// GET: is the new system on for this person? "No" is an ordinary answer, not an error.
export async function GET(request: NextRequest): Promise<Response> {
  return successResponse({ on: !((await doorPerson(request)) instanceof Response) })
}

import { type NextRequest, type NextResponse } from 'next/server'

import { errorResponse, successResponse } from '@/lib/api-helpers'
import { authenticateActive } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { doorFor } from '@/lib/rag/forge-door/config'
import { familyScreen } from '@/lib/rag/forge-door/papers'
import { familyOf, findDoc } from '@/lib/redline/source'
import { getOrgId } from '@/lib/tenant-context'

// GET /api/redline/family?id=<docId> | ?path=<path>
// A bylaws document and the other versions in its family (drafts, editions,
// amendments), to choose what to compare it with (feature 5).
export async function GET(request: NextRequest): Promise<NextResponse> {
  const caller = await authenticateActive(request)
  if (!caller) return errorResponse('Authentication required', 401)
  const p = new URL(request.url).searchParams
  const id = p.get('id')?.slice(0, 64)
  const path = p.get('path')?.slice(0, 1000)
  if (!id && !path) return errorResponse('id or path is required', 400)
  const door = doorFor(getOrgId())
  if (door) return familyScreen(door, caller.userId, id ?? path!)
  try {
    const doc = id ? await findDoc(id) : await prisma.ragDocument.findFirst({ where: { path: path!, collection: 'bylaws' }, select: { id: true } }).then((r) => (r ? findDoc(r.id) : null))
    if (!doc) return errorResponse('Document not found', 404)
    return successResponse({ document: doc, family: await familyOf(doc) })
  } catch (error) {
    console.error('[GET /api/redline/family]', error)
    return errorResponse('Could not load the document', 500)
  }
}

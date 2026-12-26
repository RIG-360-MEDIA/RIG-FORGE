import { type NextRequest } from 'next/server'

import { errorResponse } from '@/lib/api-helpers'
import { STATEMENT, statementXlsx } from '@/lib/rag/forge-door/export/area'
import { doorPerson } from '@/lib/rag/forge-door/person'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: NextRequest): Promise<Response> {
  const person = await doorPerson(request)
  if (person instanceof Response) return person
  const given = STATEMENT.safeParse(await request.json().catch(() => null))
  if (!given.success) return errorResponse(given.error.issues[0]?.message ?? 'Check the figures', 400)
  return new Response(new Uint8Array(statementXlsx(given.data)), {
    headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="area-statement.xlsx"', 'Cache-Control': 'private, no-store' },
  })
}

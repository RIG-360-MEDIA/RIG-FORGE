import { type NextRequest } from 'next/server'

import { errorResponse, isJsonObject } from '@/lib/api-helpers'
import { answerPdf } from '@/lib/rag/forge-door/export/pdf'
import { doorPerson } from '@/lib/rag/forge-door/person'
import { rateLimitResponse } from '@/lib/security/rate-limit-response'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// POST { text, as: "answer" | "checklist" }: the answer the person sees, as a PDF file.
export async function POST(request: NextRequest): Promise<Response> {
  const person = await doorPerson(request)
  if (person instanceof Response) return person
  const limited = await rateLimitResponse(person.userId, 'rag-feedback')
  if (limited) return limited
  const body: unknown = await request.json().catch(() => null)
  if (!isJsonObject(body) || typeof body.text !== 'string' || !body.text.trim() || body.text.length > 40_000) return errorResponse('There is no answer to save', 400)
  const as = body.as === 'checklist' ? 'checklist' : 'answer'
  const day = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date())
  const file = await answerPdf(body.text, as, request.nextUrl.origin, day)
  return new Response(new Uint8Array(file), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="forge-${as}.pdf"`, 'Cache-Control': 'private, no-store' } })
}

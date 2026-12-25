import { type NextRequest } from 'next/server'

import { errorResponse, successResponse } from '@/lib/api-helpers'
import { readCapped } from '@/lib/rag/forge-door/body'
import { openDoor } from '@/lib/rag/forge-door/client'
import { doorPerson } from '@/lib/rag/forge-door/person'
import { rateLimitResponse } from '@/lib/security/rate-limit-response'

export const dynamic = 'force-dynamic'

const LARGEST = 8 * 1024 * 1024

// GET: may this person use it? POST (multipart, field "picture"): the words on it.
export async function GET(request: NextRequest): Promise<Response> {
  const person = await doorPerson(request)
  return person instanceof Response ? person : successResponse({ on: true })
}

export async function POST(request: NextRequest): Promise<Response> {
  const person = await doorPerson(request)
  if (person instanceof Response) return person
  const limited = await rateLimitResponse(person.userId, 'rag-feedback')
  if (limited) return limited
  const body = await readCapped(request, LARGEST + 4096)
  if (!body) return errorResponse('The picture is larger than 8 MB', 413)
  const form = await new Response(new Uint8Array(body), { headers: { 'Content-Type': request.headers.get('content-type') ?? '' } }).formData().catch(() => null)
  const picture = form?.get('picture')
  if (!(picture instanceof Blob) || picture.size === 0) return errorResponse('No picture was sent', 400)
  if (picture.size > LARGEST) return errorResponse('The picture is larger than 8 MB', 413)
  const got = await openDoor(person.access).words(Buffer.from(await picture.arrayBuffer()).toString('base64'))
  if (got.kind !== 'words') return errorResponse('The picture could not be read just now', 502)
  return successResponse({ text: got.text })
}

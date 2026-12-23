/**
 * The page behind a source: the link the chat shows, and the answer of
 * app/api/forge-door/page. The firm comes from the signed-in user, never from
 * the link, so a link that is passed on shows nobody else's papers.
 */
import { errorResponse } from '@/lib/api-helpers'

import { openDoor, type Door } from './client'
import { doorFor, type DoorAccess } from './config'
import { readerFor } from './readers'
import { PAGE_ORIGINS, type PageOrigin } from './reply'

const NUMBER = /^\d{1,12}$/

export function pageLink(source: { origin: PageOrigin; piece: number; page?: number | null }): string {
  return `/api/forge-door/page?origin=${source.origin}&piece=${source.piece}${source.page ? `&page=${source.page}` : ''}`
}

export function pageFrom(query: URLSearchParams): { origin: PageOrigin; piece: number; page?: number } | null {
  const origin = PAGE_ORIGINS.find((o) => o === query.get('origin'))
  const piece = query.get('piece') ?? ''
  const page = query.get('page')
  if (!origin || !NUMBER.test(piece) || (page !== null && (!NUMBER.test(page) || Number(page) < 1))) return null
  return { origin, piece: Number(piece), ...(page !== null ? { page: Number(page) } : {}) }
}

export interface PageDeps {
  access: (organizationId: string) => DoorAccess | null
  open: (access: DoorAccess) => Door
}

export async function pageResponse(
  query: URLSearchParams,
  who: { organizationId: string; userId: string },
  deps: PageDeps = { access: doorFor, open: openDoor },
): Promise<Response> {
  const access = deps.access(who.organizationId)
  if (!access) return errorResponse('This page is not available for your organization', 403)
  const asked = pageFrom(query)
  if (!asked) return errorResponse('origin, piece and page are not right', 400)

  const got = await deps.open(access).page({ readers: [readerFor({ id: who.userId })], ...asked })
  switch (got.kind) {
    case 'page':
      return new Response(got.picture, {
        headers: { 'Content-Type': 'image/png', 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
      })
    case 'file': {
      // Always an address of this app: that route checks the person, the folder rules and the path once more.
      const at = `/api/nas/download?server=${encodeURIComponent(got.server)}&path=${encodeURIComponent(got.path)}&inline=1${got.page ? `#page=${got.page}` : ''}`
      return new Response(null, { status: 302, headers: { Location: at, 'Cache-Control': 'private, no-store' } })
    }
    case 'missing':
      return errorResponse('This page is not open to you, or its original is not on the server', 404)
    case 'busy':
      return errorResponse('The office server is busy. Try again in a moment.', 503)
    default:
      console.warn('[forge-door] page not opened:', got.kind, got.code ?? '')
      return errorResponse('The office server did not give the page. Try again in a moment.', 502)
  }
}

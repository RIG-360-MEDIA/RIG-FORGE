/**
 * The page behind a source: the link the chat shows, and the answer of
 * app/api/forge-door/page. The firm comes from the signed-in user, never from
 * the link, so a link that is passed on shows nobody else's papers.
 */
import { errorResponse } from '@/lib/api-helpers'

import { openDoor, type Door } from './client'
import { doorFor, type DoorAccess } from './config'
import { officeReaders, type FoldersOf } from './readers'
import { PAGE_ORIGINS, type DoorPicture, type PageOrigin } from './reply'

const NUMBER = /^\d{1,12}$/

export function pageLink(source: { origin: PageOrigin; piece: number; page?: number | null }): string {
  return `/api/forge-door/page?origin=${source.origin}&piece=${source.piece}${source.page ? `&page=${source.page}` : ''}`
}

export const pictureLink = (one: DoorPicture): string => `/api/forge-door/picture?picture=${one.picture}`

/** Always an address of this app: that route checks the person, the folder rules and the path once more. */
export const fileLink = (file: { server: string; path: string }, page?: number | null): string =>
  `/api/nas/download?server=${encodeURIComponent(file.server)}&path=${encodeURIComponent(file.path)}&inline=1${page ? `#page=${page}` : ''}`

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
  foldersOf?: FoldersOf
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

  const got = await deps.open(access).page({ readers: await officeReaders([{ id: who.userId }], deps.foldersOf), ...asked })
  switch (got.kind) {
    case 'page':
      return new Response(got.picture, {
        headers: { 'Content-Type': 'image/png', 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
      })
    case 'file': {
      const at = fileLink(got, got.page)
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

/** The small picture itself. Who may see it is decided by the engine, by the rules of the folder it lies in. */
export async function pictureResponse(
  query: URLSearchParams,
  who: { organizationId: string; userId: string },
  deps: PageDeps = { access: doorFor, open: openDoor },
): Promise<Response> {
  const access = deps.access(who.organizationId)
  if (!access) return errorResponse('This picture is not available for your organization', 403)
  const picture = query.get('picture') ?? ''
  if (!NUMBER.test(picture)) return errorResponse('picture is not right', 400)
  const got = await deps.open(access).picture({ readers: await officeReaders([{ id: who.userId }], deps.foldersOf), picture: Number(picture) })
  if (got.kind === 'page') {
    return new Response(got.picture, {
      headers: { 'Content-Type': 'image/jpeg', 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
    })
  }
  if (got.kind === 'missing') return errorResponse('This picture is not open to you', 404)
  if (got.kind === 'busy') return errorResponse('The office server is busy. Try again in a moment.', 503)
  return errorResponse('The office server did not give the picture. Try again in a moment.', 502)
}

/**
 * Fixed question 7: the project list the office library keeps, to tie files to
 * projects. Asked by the firm itself, not by a person: names, client and site
 * only; no tasks, no money, nobody's contact details.
 */
import { prisma } from '@/lib/db'
import { resolveCapabilities } from '@/lib/permissions'
import { placeOf } from '@/lib/rag/place'

export interface ProjectCard {
  id: string
  name: string
  /** The app keeps no project code yet. */
  code: string
  client: string
  siteAddress: string
  /** Read from the site address by program; empty when it names none or several. */
  town: string
  state: string
  status: string
  /** A folder of the office drive named in the project's links; empty when none is. */
  folder: string
  /** Who may see the project in the app: its members and whoever may see all projects. */
  users: string[]
}

const MOST_CARDS = 2000

/** The path of an office-drive link the app itself made (/api/nas/...?path=...). */
export function folderOf(links: unknown): string {
  if (!Array.isArray(links)) return ''
  for (const link of links as Array<{ url?: unknown } | string | null>) {
    const url = typeof link === 'string' ? link : link?.url
    if (typeof url !== 'string' || !url.includes('/api/nas/')) continue
    try {
      const path = new URL(url, 'https://app.invalid').searchParams.get('path')
      if (path?.startsWith('/')) return path
    } catch { /* not a link */ }
  }
  return ''
}

export async function projectCards(): Promise<ProjectCard[]> {
  const everything = (await prisma.user.findMany({
    where: { isActive: true },
    select: { id: true, role: true, customRole: { select: { permissions: true, isExternal: true } } },
  })).filter((u) => !u.customRole?.isExternal)
  const seeAll = everything.filter((u) => resolveCapabilities(u.role, u.customRole).has('projects.view_all')).map((u) => u.id)
  const staff = new Set(everything.map((u) => u.id))
  const found = await prisma.project.findMany({
    where: { isActive: true },
    orderBy: { name: 'asc' },
    take: MOST_CARDS,
    select: { id: true, name: true, status: true, siteLocation: true, links: true, client: { select: { name: true } }, members: { select: { userId: true } } },
  })
  return found.map((p) => {
    const place = p.siteLocation ? placeOf(p.siteLocation) : null
    return {
      id: p.id,
      name: p.name,
      code: '',
      client: p.client?.name ?? '',
      siteAddress: p.siteLocation ?? '',
      // The place list names the area along some roads "<town> road": the card wants the town.
      town: (place?.city ?? '').replace(/ road$/i, ''),
      state: place?.state ?? '',
      status: p.status,
      folder: folderOf(p.links),
      users: [...new Set([...seeAll, ...p.members.map((m) => m.userId).filter((id) => staff.has(id))])].sort(),
    }
  })
}

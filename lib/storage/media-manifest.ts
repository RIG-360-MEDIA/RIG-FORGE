/**
 * Every stored chat picture and file the database still refers to, a page at a
 * time, for the nightly second copy (scripts/ops/media_backup.py). Keys and
 * signed download links only: no names, no message text.
 *
 * A new place that stores a media path MUST get a source here, or its files have
 * no second copy and are dropped from it 30 days after they leave this list.
 */
import { prisma } from '@/lib/db'
import { signedDownloadUrl } from '@/lib/storage/r2'
import { withoutOrgScope } from '@/lib/tenant-context'

export const LINK_SECONDS = 3600

interface Row {
  id: string
  path: string | null
}

type Source = (after: string, take: number) => Promise<Row[]>

const PREFIXES = ['/api/chat/media/', '/api/issues/media/']

// In the order they are listed. A cursor is "<source>:<last id seen>".
const SOURCES: Record<string, Source> = {
  messages: async (after, take) => {
    const rows = await prisma.chatMessage.findMany({
      where: { id: { gt: after }, deletedAt: null, type: { in: ['IMAGE', 'FILE', 'AUDIO'] } },
      select: { id: true, content: true },
      orderBy: { id: 'asc' },
      take,
    })
    return rows.map((r) => ({ id: r.id, path: r.content }))
  },
  groups: async (after, take) => {
    const rows = await prisma.conversation.findMany({
      where: { id: { gt: after }, imageUrl: { startsWith: '/api/chat/media/' } },
      select: { id: true, imageUrl: true },
      orderBy: { id: 'asc' },
      take,
    })
    return rows.map((r) => ({ id: r.id, path: r.imageUrl }))
  },
  issues: async (after, take) => {
    const rows = await prisma.issue.findMany({
      where: { id: { gt: after }, imageUrl: { startsWith: '/api/issues/media/' } },
      select: { id: true, imageUrl: true },
      orderBy: { id: 'asc' },
      take,
    })
    return rows.map((r) => ({ id: r.id, path: r.imageUrl }))
  },
}

function storedKey(path: string | null): string | null {
  const prefix = PREFIXES.find((p) => path?.startsWith(p))
  if (!path || !prefix) return null
  const key = path.slice(prefix.length).split('?')[0]
  if (!/^(messages|groups|issues)(\/[A-Za-z0-9._-]+){2,}$/.test(key)) return null
  return key.split('/').some((s) => s === '.' || s === '..') ? null : key
}

export interface ManifestPage {
  items: Array<{ key: string; url: string }>
  nextCursor: string | null
}

/** One page, or null when the cursor is not one this list handed out. */
export async function mediaManifestPage(cursor: string, limit: number): Promise<ManifestPage | null> {
  const names = Object.keys(SOURCES)
  const [name, after = ''] = cursor ? cursor.split(':') : [names[0]]
  const at = names.indexOf(name)
  if (at < 0) return null
  // The copy is of the whole database, so no company filter: a filtered list
  // would leave every other company's files without a copy. Read only, and the
  // caller has shown the server's own secret.
  const rows = await withoutOrgScope(() => SOURCES[name](after, limit))
  const keys = new Set(rows.map((r) => storedKey(r.path)).filter((k): k is string => !!k))
  const items = [...keys].flatMap((key) => {
    const url = signedDownloadUrl(key, LINK_SECONDS)
    return url ? [{ key, url }] : []
  })
  const next = names[at + 1]
  const nextCursor = rows.length === limit ? `${name}:${rows[rows.length - 1].id}` : next ? `${next}:` : null
  return { items, nextCursor }
}

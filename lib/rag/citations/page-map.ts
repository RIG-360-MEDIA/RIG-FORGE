/**
 * Page of a passage. The index payload carries `page` / `pageEnd` once the Step 5 chunker's points are the
 * index; until then an offline chunk-to-page map (RAG_PAGE_MAP_PATH, built from the source PDFs) answers.
 * No page is ever invented: a passage with neither gets null and is shown as "page n/a".
 */
import { readFileSync, statSync } from 'node:fs'

export interface PageRef { page: number; pageEnd: number }
export interface PageMap { lookup(path: string, chunkIndex: number): PageRef | null }
export interface ResolvedPage { page: number | null; pageEnd: number | null; source: 'payload' | 'map' | 'none' }

/** { version: 1, docs: { "<path>": [ [page, pageEnd] | null, ... ] } }, indexed by chunkIndex. */
export interface PageMapJson { version: number; docs: Record<string, Array<[number, number] | null>> }

const isPage = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1

export function pageMapFromJson(json: PageMapJson): PageMap {
  const lower = new Map<string, Array<[number, number] | null>>()
  for (const [k, v] of Object.entries(json.docs ?? {})) lower.set(k.toLowerCase(), v)
  return {
    lookup(path, chunkIndex) {
      const row = (json.docs[path] ?? lower.get(path.toLowerCase()))?.[chunkIndex]
      return row && isPage(row[0]) ? { page: row[0], pageEnd: isPage(row[1]) ? row[1] : row[0] } : null
    },
  }
}

const cache = new Map<string, { mtimeMs: number; map: PageMap }>()

/** The map named by RAG_PAGE_MAP_PATH; null when unset, missing or unreadable (logged, never thrown). */
export function loadPageMap(env: Record<string, string | undefined> = process.env): PageMap | null {
  const file = env.RAG_PAGE_MAP_PATH?.trim()
  if (!file) return null
  try {
    const { mtimeMs } = statSync(file)
    const hit = cache.get(file)
    if (hit && hit.mtimeMs === mtimeMs) return hit.map
    const map = pageMapFromJson(JSON.parse(readFileSync(file, 'utf8')) as PageMapJson)
    cache.set(file, { mtimeMs, map })
    return map
  } catch (e) {
    console.warn('[rag] page map not loaded:', e instanceof Error ? e.message : e)
    return null
  }
}

export function resolvePage(p: { path: string; chunkIndex: number; page?: number; pageEnd?: number }, map: PageMap | null): ResolvedPage {
  if (isPage(p.page)) return { page: p.page, pageEnd: isPage(p.pageEnd) && p.pageEnd >= p.page ? p.pageEnd : p.page, source: 'payload' }
  const m = map?.lookup(p.path, p.chunkIndex)
  return m ? { page: m.page, pageEnd: m.pageEnd, source: 'map' } : { page: null, pageEnd: null, source: 'none' }
}

export function pageLabel(page: number | null, pageEnd: number | null): string {
  if (page === null) return 'page n/a'
  return pageEnd !== null && pageEnd > page ? `pages ${page}-${pageEnd}` : `page ${page}`
}

/** The page fields a payload carries (Step 5 chunker names), for copying onto a passage. Nothing else. */
export function pageFields(payload: unknown): { page?: number; pageEnd?: number; anchor?: unknown } {
  const p = (payload ?? {}) as Record<string, unknown>
  return {
    ...(isPage(p.page) ? { page: p.page } : {}),
    ...(isPage(p.pageEnd) ? { pageEnd: p.pageEnd } : {}),
    ...(p.anchor !== undefined && p.anchor !== null ? { anchor: p.anchor } : {}),
  }
}

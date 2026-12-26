/** What a search gave is kept for a while: the free engines stop answering when they are asked too much. */
import type { Found, SearchKind, SearchService } from './tools-web'

const HOUR = 60 * 60_000
const KEEP_MS: Record<SearchKind, number> = { web: 6 * HOUR, images: 6 * HOUR, news: HOUR }
const MOST = 1000

/** Only what was found is kept. Nothing found, or a search that failed, is asked again. It lives in memory only. */
export function rememberedSearch(search: SearchService, o: { now?: () => number; most?: number } = {}): SearchService {
  const now = o.now ?? Date.now
  const kept = new Map<string, { at: number; found: readonly Found[] }>()
  return async (words, kind, signal) => {
    const key = `${kind} ${words.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()}`
    const have = kept.get(key)
    if (have && now() - have.at < KEEP_MS[kind]) return have.found.map((f) => ({ ...f }))
    const found = await search(words, kind, signal)
    kept.delete(key)
    if (found.length > 0) kept.set(key, { at: now(), found: found.map((f) => ({ ...f })) })
    while (kept.size > (o.most ?? MOST)) kept.delete(kept.keys().next().value!)
    return found
  }
}

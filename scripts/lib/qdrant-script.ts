/**
 * A Qdrant client for scripts, built from the env file the same way
 * lib/rag/qdrant.ts builds the app's (port, prefix, Cloudflare Access
 * headers for the NAS-hosted Qdrant). Keys are never printed.
 */
import { QdrantClient } from '@qdrant/js-client-rest'

export function scriptQdrant(): QdrantClient {
  const raw = process.env.QDRANT_URL?.trim()
  if (!raw) throw new Error('QDRANT_URL is not set in the env file')
  const u = new URL(raw)
  const nasHost = (() => { try { return new URL(process.env.TRIJYA_NAS_BASE_URL ?? '').host } catch { return '' } })()
  const cfId = process.env.CF_ACCESS_CLIENT_ID, cfSecret = process.env.CF_ACCESS_CLIENT_SECRET
  return new QdrantClient({
    url: `${u.protocol}//${u.host}`,
    // Ops scripts write (payload sync, pruning): the write key when set (gap A15).
    apiKey: process.env.QDRANT_WRITE_API_KEY?.trim() || process.env.QDRANT_API_KEY?.trim() || undefined,
    port: u.port ? undefined : null,
    prefix: u.pathname.replace(/\/+$/, '') || undefined,
    headers: u.host === nasHost && cfId && cfSecret ? { 'CF-Access-Client-Id': cfId, 'CF-Access-Client-Secret': cfSecret } : undefined,
    checkCompatibility: false,
  } as ConstructorParameters<typeof QdrantClient>[0])
}

/** Title-page text per document: its first `passages` passages joined, by "server\0path". */
export async function titlePages(client: QdrantClient, collection: string, organizationId: string, passages = 2): Promise<Map<string, { server: string; path: string; fileName: string; text: string }>> {
  const parts = new Map<string, { server: string; path: string; fileName: string; byIndex: Map<number, string> }>()
  let offset: string | number | undefined
  for (let page = 0; page < 400; page++) {
    const res = await client.scroll(collection, {
      filter: { must: [
        { key: 'organizationId', match: { value: organizationId } },
        { key: 'chunkIndex', range: { lte: passages - 1 } },
      ] },
      with_payload: ['server', 'path', 'fileName', 'chunkIndex', 'text'],
      with_vector: false,
      limit: 250,
      ...(offset !== undefined ? { offset } : {}),
    })
    for (const p of res.points) {
      const pl = p.payload as { server?: string; path?: string; fileName?: string; chunkIndex?: number; text?: string } | null
      if (!pl?.path || !pl.server) continue
      const key = `${pl.server}\u0000${pl.path}`
      const had = parts.get(key) ?? { server: pl.server, path: pl.path, fileName: pl.fileName ?? pl.path.split('/').pop() ?? pl.path, byIndex: new Map() }
      had.byIndex.set(pl.chunkIndex ?? 0, pl.text ?? '')
      parts.set(key, had)
    }
    const next = res.next_page_offset
    if (next === null || next === undefined || typeof next === 'object') break
    offset = next
  }
  const out = new Map<string, { server: string; path: string; fileName: string; text: string }>()
  for (const [k, v] of parts) out.set(k, { server: v.server, path: v.path, fileName: v.fileName, text: [...v.byIndex].sort((a, b) => a[0] - b[0]).map(([, t]) => t).join('\n') })
  return out
}

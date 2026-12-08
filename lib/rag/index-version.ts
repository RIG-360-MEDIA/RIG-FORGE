/**
 * Index version check (gap F3). The live RagIndexVersion row for a collection
 * says which embedder, vector size and prefixes built it; the app's settings
 * must match, or search is refused with the reason. A missing table or row
 * only warns (so the code can ship before the SQL), never blocks.
 */
export interface IndexVersionRow {
  embedder: string
  dims: number
  queryPrefix: string | null
  passagePrefix: string | null
}

export interface AppEmbedding {
  embedder: string
  dims: number
  queryPrefix: string
  passagePrefix: string
}

/** Pure comparison: the reasons the app cannot search this index, or []. */
export function versionMismatches(row: IndexVersionRow, app: AppEmbedding): string[] {
  const out: string[] = []
  if (row.embedder !== app.embedder) out.push(`built with ${row.embedder}, the app embeds with ${app.embedder}`)
  if (row.dims !== app.dims) out.push(`built with ${row.dims} dimensions, the app uses ${app.dims}`)
  if ((row.queryPrefix ?? '') !== app.queryPrefix) out.push(`query prefix differs ("${row.queryPrefix ?? ''}" vs "${app.queryPrefix}")`)
  if ((row.passagePrefix ?? '') !== app.passagePrefix) out.push(`passage prefix differs ("${row.passagePrefix ?? ''}" vs "${app.passagePrefix}")`)
  return out
}

/** Reasons from the live registry row, [] when it matches or cannot be read. */
export async function checkIndexVersion(collection: string, app: AppEmbedding): Promise<string[]> {
  try {
    // Loaded here, not at import: qdrant.ts must not pull in the database client.
    const { prisma } = await import('@/lib/db')
    const rows = await prisma.$queryRawUnsafe<IndexVersionRow[]>(
      `SELECT "embedder", "dims", "queryPrefix", "passagePrefix" FROM "RagIndexVersion" WHERE "collection" = $1 AND "live" LIMIT 1`,
      collection,
    )
    if (!rows.length) {
      console.warn(`[index-version] no live RagIndexVersion row for ${collection}; not checked`)
      return []
    }
    return versionMismatches(rows[0]!, app)
  } catch (e) {
    console.warn('[index-version] registry not readable; not checked:', e instanceof Error ? e.message.split('\n')[0] : e)
    return []
  }
}

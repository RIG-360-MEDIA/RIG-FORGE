/**
 * Writes `page` / `pageEnd` onto the points of a Qdrant collection from the offline chunk-to-page map
 * (page-map.jsonl, built from the source PDFs by step0/citations/scripts/build_page_map.py).
 *
 *   DRY-RUN by default: nothing is sent anywhere, the plan is printed. A write needs ALL of:
 *     --write  AND  CONFIRM_PAGE_WRITE=yes  AND  QDRANT_URL set  AND  a --collection that is not a live one
 *     (trijya_bylaws_e5, bylaws_live, trijya_bylaws) unless --allow-live is also given.
 *
 *   tsx scripts/citations/apply-page-payload.mts --map <page-map.jsonl> --collection <name> [--min-confidence 0.7] [--org trijya] [--write]
 *
 * One setPayload per (document, page, pageEnd) with a filter on path + chunkIndex: payload merge only, no vectors
 * or other fields are touched, and it is idempotent. Chunks with no page (scans, garbled text layers) get nothing.
 */
import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'

import { planOps, writeRefusal, type Row } from '../../lib/rag/citations/page-plan'

function arg(name: string): string | undefined { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined }
const flag = (name: string) => process.argv.includes(`--${name}`)

async function readRows(file: string): Promise<Row[]> {
  const rows: Row[] = []
  for await (const line of createInterface({ input: createReadStream(file, 'utf8') })) if (line.trim()) rows.push(JSON.parse(line) as Row)
  return rows
}

async function main() {
  const map = arg('map'), collection = arg('collection')
  if (!map || !collection) throw new Error('usage: --map <page-map.jsonl> --collection <name> [--min-confidence 0.7] [--org trijya] [--write]')
  const min = Number(arg('min-confidence') ?? 0.7), org = arg('org') ?? 'trijya'
  const ops = planOps(await readRows(map), min)
  const points = ops.reduce((n, o) => n + o.chunkIndexes.length, 0)
  const refusal = writeRefusal({ write: flag('write'), collection, allowLive: flag('allow-live') }, process.env)
  console.log(JSON.stringify({ mode: refusal === null ? 'WRITE' : 'DRY-RUN', why: refusal, collection, org, minConfidence: min, requests: ops.length, points, sample: ops.slice(0, 2).map((o) => ({ ...o, chunkIndexes: o.chunkIndexes.slice(0, 5) })) }, null, 1))
  if (refusal !== null) {
    if (flag('write')) throw new Error(`refusing to write: ${refusal}`)
    return console.log('dry-run: nothing was sent.')
  }
  const { QdrantClient } = await import('@qdrant/js-client-rest')
  const u = new URL(process.env.QDRANT_URL!.trim())
  const client = new QdrantClient({ url: `${u.protocol}//${u.host}`, apiKey: process.env.QDRANT_WRITE_API_KEY || process.env.QDRANT_API_KEY || undefined, port: u.port ? undefined : null, checkCompatibility: false })
  let done = 0
  for (const o of ops) {
    await client.setPayload(collection, {
      wait: true,
      payload: { page: o.page, pageEnd: o.pageEnd },
      filter: { must: [{ key: 'organizationId', match: { value: org } }, { key: 'path', match: { value: o.path } }, { key: 'chunkIndex', match: { any: o.chunkIndexes } }] },
    })
    if (++done % 500 === 0) console.log(`${done}/${ops.length} requests`)
  }
  console.log(`wrote page fields for ${points} points in ${ops.length} requests`)
}

if (process.argv[1] && /apply-page-payload\.mts$/.test(process.argv[1].replace(/\\/g, '/'))) main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1) })

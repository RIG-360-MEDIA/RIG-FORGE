/**
 * Read-only: run several passage lookups in one go. Input: a JSON file of
 * [{ "path": "...", "grep": "<regex>" } | { "path": "...", "from": 0, "to": 6 }],
 * optional "width" and "max" (matches per document, default 4).
 *
 *   npx tsx scripts/registry-review/grep-batch.ts --q <queries.json> [--env .env.local]
 */
import fs from 'node:fs'
import { loadEnvFile } from '../lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
loadEnvFile(opt('env', '.env.local'))

type Q = { path: string; grep?: string; from?: number; to?: number; width?: number; max?: number; label?: string }

async function passages(client: import('@qdrant/js-client-rest').QdrantClient, coll: string, path: string, from: number, to: number) {
  const got: Array<{ i: number; text: string }> = []
  let offset: string | number | undefined
  for (let page = 0; page < 200; page++) {
    const res = await client.scroll(coll, {
      filter: { must: [{ key: 'path', match: { value: path } }, { key: 'chunkIndex', range: { gte: from, lte: to } }] },
      with_payload: ['chunkIndex', 'text'], with_vector: false, limit: 250, ...(offset !== undefined ? { offset } : {}),
    })
    for (const p of res.points) {
      const pl = p.payload as { chunkIndex?: number; text?: string }
      got.push({ i: pl.chunkIndex ?? -1, text: (pl.text ?? '').replace(/\s+/g, ' ') })
    }
    const next = res.next_page_offset
    if (next === null || next === undefined || typeof next === 'object') break
    offset = next
  }
  return got.sort((a, b) => a.i - b.i)
}

async function main() {
  const { scriptQdrant } = await import('../lib/qdrant-script')
  const client = scriptQdrant()
  const coll = process.env.QDRANT_BYLAWS_COLLECTION ?? ''
  const qs = JSON.parse(fs.readFileSync(opt('q', ''), 'utf8')) as Q[]
  for (const q of qs) {
    const width = q.width ?? 400
    const got = await passages(client, coll, q.path, q.from ?? 0, q.to ?? 100000)
    console.log(`\n##### ${q.label ?? ''} ${q.path} (${got.length} passages) ${q.grep ? 'grep=' + q.grep : `chunks ${q.from}-${q.to}`}`)
    if (!q.grep) { for (const g of got) console.log(`[${g.i}] ${g.text.slice(0, width)}`); continue }
    let shown = 0
    const seen = new Set<string>()
    for (const g of got) {
      const rg = new RegExp(q.grep, 'gi')
      let m: RegExpExecArray | null
      while ((m = rg.exec(g.text)) && shown < (q.max ?? 4)) {
        const snip = g.text.slice(Math.max(0, m.index - width / 2), m.index + width / 2)
        if (seen.has(snip)) continue
        seen.add(snip)
        console.log(`[${g.i}] ...${snip}...`)
        shown++
      }
    }
  }
}
main().catch((e) => { console.error((e as Error).message.slice(0, 300)); process.exit(1) })

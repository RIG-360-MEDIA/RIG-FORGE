/**
 * Read-only: print passages of one bylaws document from the bylaws Qdrant
 * collection, by chunk range or by a regex over all its passages.
 *
 *   npx tsx scripts/registry-review/passages.ts --path "<path>" [--from 0 --to 8] [--grep "<regex>"] [--width 1500]
 */
import { loadEnvFile } from '../lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
loadEnvFile(opt('env', '.env.local'))

async function main() {
  const { scriptQdrant } = await import('../lib/qdrant-script')
  const client = scriptQdrant()
  const coll = process.env.QDRANT_BYLAWS_COLLECTION ?? ''
  const path = opt('path', '')
  const from = Number(opt('from', '0')), to = Number(opt('to', '100000'))
  const grep = opt('grep', '')
  const width = Number(opt('width', '1500'))
  const re = grep ? new RegExp(grep, 'i') : null
  const got: Array<{ i: number; text: string }> = []
  let offset: string | number | undefined
  for (let page = 0; page < 200; page++) {
    const res = await client.scroll(coll, {
      filter: { must: [{ key: 'path', match: { value: path } }, { key: 'chunkIndex', range: { gte: from, lte: to } }] },
      with_payload: ['chunkIndex', 'text'], with_vector: false, limit: 250, ...(offset !== undefined ? { offset } : {}),
    })
    for (const p of res.points) {
      const pl = p.payload as { chunkIndex?: number; text?: string }
      got.push({ i: pl.chunkIndex ?? -1, text: pl.text ?? '' })
    }
    const next = res.next_page_offset
    if (next === null || next === undefined || typeof next === 'object') break
    offset = next
  }
  got.sort((a, b) => a.i - b.i)
  console.log(`passages: ${got.length}`)
  for (const g of got) {
    const t = g.text.replace(/\s+/g, ' ')
    if (re) {
      let m: RegExpExecArray | null
      const rg = new RegExp(re.source, 'gi')
      let shown = 0
      while ((m = rg.exec(t)) && shown < 3) {
        console.log(`[${g.i}] ...${t.slice(Math.max(0, m.index - width / 2), m.index + width / 2)}...`)
        shown++
      }
    } else console.log(`[${g.i}] ${t.slice(0, width)}`)
  }
}
main().catch((e) => { console.error((e as Error).message.slice(0, 300)); process.exit(1) })

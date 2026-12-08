/**
 * Read-only: download registry documents from the NAS (GET /download through
 * the connector; nothing is written to the NAS), record each file's sha256 and
 * size, and keep the bytes in a local cache so the first pages can be read
 * (scripts/registry-review/pdf_pages.py). For the registry review only.
 *
 *   npx tsx scripts/registry-review/nas-pages.ts --dump <scope dump.json> --ids <file with one id per line | all> --cache <dir> [--max-mb 60] [--env .env.local]
 *
 * Writes <cache>/<id>.<ext> and appends {id, sha256, bytes, error} lines to
 * <cache>/hashes.jsonl. Never prints credentials or document text.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { loadEnvFile } from '../lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
loadEnvFile(opt('env', '.env.local'))

async function main() {
  const dumpFile = opt('dump', ''), idsArg = opt('ids', ''), cache = opt('cache', '')
  if (!dumpFile || !idsArg || !cache) throw new Error('--dump, --ids and --cache are required')
  const maxBytes = Number(opt('max-mb', '60')) * 1_048_576
  const docs = JSON.parse(fs.readFileSync(dumpFile, 'utf8')) as Array<{ id: string; server: string; path: string }>
  const want = idsArg === 'all' ? new Set(docs.map((d) => d.id)) : new Set(fs.readFileSync(idsArg, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean))
  fs.mkdirSync(cache, { recursive: true })
  const done = new Set(fs.existsSync(path.join(cache, 'hashes.jsonl'))
    ? fs.readFileSync(path.join(cache, 'hashes.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => (JSON.parse(l) as { id: string; sha256?: string }).sha256 ? JSON.parse(l).id : '')
    : [])
  const { nasFetchBytesStrict, nasOrgId } = await import('../../lib/nas/client')
  const { runWithOrg } = await import('../../lib/tenant-context')
  const counts = { ok: 0, skipped: 0, failed: 0 }
  // The NAS belongs to one org (NAS_ORG_ID); downloads run as that org.
  await runWithOrg(nasOrgId(), async () => {
    for (const d of docs) {
      if (!want.has(d.id)) continue
      if (done.has(d.id)) { counts.skipped++; continue }
      const ext = (path.extname(d.path) || '.bin').toLowerCase()
      let line: Record<string, unknown>
      try {
        const buf = await nasFetchBytesStrict(d.server, d.path, maxBytes)
        fs.writeFileSync(path.join(cache, `${d.id}${ext}`), buf)
        line = { id: d.id, sha256: crypto.createHash('sha256').update(buf).digest('hex'), bytes: buf.length }
        counts.ok++
      } catch (e) {
        line = { id: d.id, error: e instanceof Error ? e.message.slice(0, 200) : 'error' }
        counts.failed++
      }
      fs.appendFileSync(path.join(cache, 'hashes.jsonl'), JSON.stringify(line) + '\n')
    }
  })
  console.log(JSON.stringify(counts))
}

main().catch((e) => { console.error(e instanceof Error ? e.message.slice(0, 300) : e); process.exit(1) })

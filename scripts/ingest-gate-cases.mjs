// Export the bylaws search test pack (scripts/bylaws-eval/cases.mjs) as JSON for
// the ingest promotion gate (services/ingest, `python -m forge_ingest gate`).
// Regexes become {source, flags}. Usage: node scripts/ingest-gate-cases.mjs <out.json>
import fs from 'node:fs'
import { CASES } from './bylaws-eval/cases.mjs'

const rx = (r) => (r ? { source: r.source, flags: r.flags } : null)
const out = CASES.map((c) => ({
  id: c.id, q: c.q, top: c.top ?? 3, none: !!c.none, review: !!c.review,
  expect: (c.expect ?? []).map((e) => ({ file: rx(e.file), row: rx(e.row) })),
}))
fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 1))
console.log(JSON.stringify({ cases: out.length, scored: out.filter((c) => !c.none && !c.review && c.expect.length).length }))

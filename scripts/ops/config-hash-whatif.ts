// What-if config_hash (S1.08 missing-items 5; runbook step 1.7): the
// production config_hash of a configuration before it is live, from a saved
// GET /api/config-status capture. No network call, no secret read.
//
//   pnpm exec tsx scripts/ops/config-hash-whatif.ts --status <capture.json> \
//     [--flags-file <config/flags.json of the bundle PR>] [--set NAME=VALUE ...] [--clear NAME ...] \
//     [--alias <alias>=<collection> ...] [--out <bundle-status.json>]
//
// --out writes a status-shaped file (top-level code_tree_hash and config_hash)
// that `node scripts/ops/judged-pairs.mjs add --from-status <file> --label B1
// --ledger <row>` reads. The capture must come from the code that will run
// (a flags-only PR keeps code_tree_hash) with every service live, else the
// live hash is "unknown" and judged-pairs.mjs refuses it.
import { readFileSync, writeFileSync } from 'node:fs'

import { parseFlagsFile } from '../../lib/config/flags'
import { whatIfConfigHash, type WhatIfChange } from '../../lib/config/whatif'

const USAGE = 'usage: tsx scripts/ops/config-hash-whatif.ts --status <capture.json> [--flags-file <flags.json>] [--set NAME=VALUE]... [--clear NAME]... [--alias ALIAS=COLLECTION]... [--out <file>]'

function pairs(values: string[], what: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const v of values) {
    const i = v.indexOf('=')
    if (i <= 0) throw new Error(`${what} needs NAME=VALUE (got ${JSON.stringify(v)})`)
    out[v.slice(0, i)] = v.slice(i + 1)
  }
  return out
}

function parseArgs(argv: string[]) {
  const many: Record<string, string[]> = { '--set': [], '--clear': [], '--alias': [] }
  const one: Record<string, string | undefined> = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    const v = argv[i + 1]
    if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value`)
    if (a in many) many[a]!.push(v)
    else if (a === '--status' || a === '--flags-file' || a === '--out') one[a] = v
    else throw new Error(`unknown option ${a}`)
    i++
  }
  if (!one['--status']) throw new Error('--status is required')
  return { many, one }
}

function main(): void {
  const { many, one } = parseArgs(process.argv.slice(2))
  const capture = JSON.parse(readFileSync(one['--status']!, 'utf8')) as unknown
  const change: WhatIfChange = {
    set: pairs(many['--set']!, '--set'),
    clear: many['--clear']!,
    aliases: pairs(many['--alias']!, '--alias'),
    ...(one['--flags-file'] ? { definitions: parseFlagsFile(JSON.parse(readFileSync(one['--flags-file'], 'utf8')), { requireGrammar: true }) } : {}),
  }
  const r = whatIfConfigHash(capture, change)
  console.log(JSON.stringify({ code_tree_hash: r.codeTreeHash, baseline: r.baseline, what_if: r.whatIf, changes: r.changes }, null, 2))
  if (r.whatIf.live === 'unknown') console.error('note: a service or the aliases were not live in the capture, so the live hash is "unknown"; capture again with every service up before adding a judged pair')
  if (one['--out']) {
    const out = {
      code_tree_hash: r.codeTreeHash,
      config_hash: r.whatIf.live,
      data: { codeTreeHash: { value: r.codeTreeHash }, configHash: r.whatIf },
      whatIf: { from: one['--status'], baseline: r.baseline, changes: r.changes },
    }
    writeFileSync(one['--out'], JSON.stringify(out, null, 2) + '\n')
  }
}

try {
  main()
} catch (err) {
  console.error(`config-hash-whatif: ${err instanceof Error ? err.message : String(err)}`)
  console.error(USAGE)
  process.exit(1)
}

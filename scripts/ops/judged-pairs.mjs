// Judged (code_tree_hash, config_hash) pairs in config/judged-hashes.json (plan
// ST0.02.06, 06 section 1). Append-only; every pair needs a ledger row id.
//
//   node scripts/ops/judged-pairs.mjs add --from-status <config-status.json> --label B0 --ledger <row-id> [--file config/judged-hashes.json]
//
// <config-status.json> is a saved GET /api/config-status response (admin, the
// eval account or x-cron-secret); this script makes no network call and reads
// no secret. The B0 capture (HOW b) is this command run once against
// production before any quality flag exists; the same file is also kept as
// ev:S0.02/b0-config-capture.json. "unknown" hashes are refused.
import { readFileSync, writeFileSync } from 'node:fs'

const HEX64 = /^[0-9a-f]{64}$/

/** A new file object with the pair appended; the input is not changed. */
export function addJudgedPair(file, pair) {
  if (!file || !Array.isArray(file.pairs)) throw new Error('judged-hashes file must have a "pairs" array')
  for (const k of ['code_tree_hash', 'config_hash']) {
    if (typeof pair?.[k] !== 'string' || !HEX64.test(pair[k])) throw new Error(`${k} must be 64 hex characters (got ${String(pair?.[k]).slice(0, 20)})`)
  }
  if (typeof pair.ledger !== 'string' || !pair.ledger.trim()) throw new Error('a ledger row id is required for every pair')
  if (typeof pair.label !== 'string' || !pair.label.trim()) throw new Error('a label is required (B0, C1, W3 ...)')
  if (file.pairs.some((p) => p.code_tree_hash === pair.code_tree_hash && p.config_hash === pair.config_hash)) throw new Error('pair already listed')
  const entry = { code_tree_hash: pair.code_tree_hash, config_hash: pair.config_hash, label: pair.label.trim(), ledger: pair.ledger.trim(), recorded_at: pair.recorded_at ?? new Date().toISOString().slice(0, 10) }
  return { ...file, pairs: [...file.pairs, entry] }
}

/** The pair a saved /api/config-status response reports (top-level fields, else data). */
export function pairFromStatus(status) {
  const code = status?.code_tree_hash ?? status?.data?.codeTreeHash?.value
  const config = status?.config_hash ?? status?.data?.configHash?.live
  return { code_tree_hash: code, config_hash: config }
}

function arg(argv, name) {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/ops/judged-pairs.mjs')) {
  const argv = process.argv.slice(2)
  if (argv[0] !== 'add') {
    console.error('usage: node scripts/ops/judged-pairs.mjs add --from-status <file> --label <label> --ledger <row-id> [--file config/judged-hashes.json]')
    process.exit(2)
  }
  const target = arg(argv, '--file') ?? 'config/judged-hashes.json'
  try {
    const status = JSON.parse(readFileSync(arg(argv, '--from-status') ?? '', 'utf8'))
    const next = addJudgedPair(JSON.parse(readFileSync(target, 'utf8')), { ...pairFromStatus(status), label: arg(argv, '--label'), ledger: arg(argv, '--ledger') })
    writeFileSync(target, JSON.stringify(next, null, 2) + '\n')
    console.log(`added ${next.pairs.at(-1).label}: code ${next.pairs.at(-1).code_tree_hash.slice(0, 12)} config ${next.pairs.at(-1).config_hash.slice(0, 12)}`)
  } catch (err) {
    console.error(`judged-pairs: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}

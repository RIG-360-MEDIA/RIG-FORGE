/**
 * H-RET: retrieval-only harness (no LLM) on one builder-side split (plan
 * file 05 section 6; 10 ST0.11.01; CV-07). Called by the nightly runner
 * (scripts/ops/nightly.config.json):
 *
 *   npx tsx scripts/eval/h-ret.ts --manifest <split>.manifest.json --out <split>.hret.json --retrieval-only
 *     [--resolved resolved/<collection>.jsonl] [--env .env.local] [--org trijya] [--k 8]
 *     [--concurrency 2] [--seed N] [--resamples 10000] [--set KEY=VALUE ...] [--max-error-share 0.2]
 *
 * Retrieval goes through lib/rag/answer.ts retrieve() exactly as the
 * Bylaws tab does (depth 8 by default); the configuration under test comes
 * from the environment (the env file, then --set overrides, e.g. the
 * retrieval v2 flags), and every flag value read is NOT echoed (no secrets).
 * Resolved gold: --resolved, else the manifest's `resolved`, else
 * <manifest dir>/resolved/<QDRANT_BYLAWS_COLLECTION>.jsonl.
 * Writes <out> (HarnessResult) and <out minus .json>.rows.jsonl (per-item
 * rows without question text, input for scripts/eval/gate-report.ts).
 * Exit 0 ok; 1 failure (nightly marks the split FAILED); 3 holdout refused.
 */
import fs from 'node:fs'
import path from 'node:path'

import { DEFAULT_RESAMPLES, DEFAULT_SEED } from '../../lib/eval/bootstrap'
import { gateRow, harnessResult, HoldoutRefused, loadSplit, resolvedPathFor, scopeOf, scoreItem, type ItemOutcome } from '../../lib/eval/h-ret'
import { METRICS_VERSION } from '../../lib/eval/metrics-version'
import { candidateOf, readResolved } from '../../lib/eval/resolved-gold'

const argv = process.argv.slice(2)
const opt = (name: string, dflt?: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : dflt)
const many = (name: string) => argv.flatMap((a, i) => (a === `--${name}` && argv[i + 1] ? [argv[i + 1]!] : []))

function loadEnv(): string[] {
  const explicit = opt('env')
  const file = explicit ?? (fs.existsSync('.env.local') ? '.env.local' : null)
  if (explicit && !fs.existsSync(explicit)) throw new Error(`env file ${explicit} not found`)
  if (file) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
      if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
    }
  }
  const set: string[] = []
  for (const kv of many('set')) {
    const m = kv.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/)
    if (!m) throw new Error(`--set expects KEY=VALUE, got "${kv}"`)
    process.env[m[1]!] = m[2]!
    set.push(m[1]!)
  }
  return set
}

async function main(): Promise<number> {
  if (argv.includes('--answers')) throw new Error('H-RET is retrieval-only; --answers is refused (use the answer harnesses)')
  const manifestPath = opt('manifest')
  const out = opt('out')
  if (!manifestPath || !out) throw new Error('usage: h-ret.ts --manifest <file> --out <file> [--retrieval-only]')
  const overridden = loadEnv()
  const org = opt('org', 'trijya')!
  const depth = Math.max(1, Number(opt('k', '8')))
  const concurrency = Math.max(1, Number(opt('concurrency', '2')))
  const seed = Number(opt('seed', String(DEFAULT_SEED)))
  const resamples = Number(opt('resamples', String(DEFAULT_RESAMPLES)))
  const maxErrorShare = Number(opt('max-error-share', '0.2'))

  const loaded = loadSplit(path.resolve(manifestPath))
  const ans = await import('../../lib/rag/answer')
  const { BYLAWS_COLLECTION } = await import('../../lib/rag/qdrant')
  const { runWithOrg } = await import('../../lib/tenant-context')
  const resolvedFile = resolvedPathFor(loaded, BYLAWS_COLLECTION, opt('resolved'))
  const resolved = readResolved(resolvedFile)

  const excluded: Array<{ id: string; reason: string }> = []
  const todo = loaded.items.filter((it) => {
    if (resolved.get(it.id)?.length) return true
    excluded.push({ id: it.id, reason: `no resolved evidence unit (behaviour ${it.expected_behaviour ?? it.type ?? 'answer'})` })
    return false
  })
  const outcomes: ItemOutcome[] = new Array(todo.length)
  const rows: Array<Record<string, unknown>> = new Array(todo.length)
  let next = 0
  const runOne = async (i: number) => {
    const item = todo[i]!
    const units = resolved.get(item.id)!
    let error: string | undefined
    let passages: Awaited<ReturnType<typeof ans.retrieve>>['passages'] = []
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        passages = (await runWithOrg(org, () => ans.retrieve('bylaws', item.question, depth, scopeOf(item)))).passages
        error = undefined
        break
      } catch (e) {
        error = (e instanceof Error ? e.message : String(e)).replace(/https?:\/\/\S+/g, '<url>').slice(0, 160)
      }
    }
    const cand = (ps: typeof passages) => ps.map((p) => candidateOf({ ...p, page: (p as { page?: number | null }).page ?? null }))
    const o = scoreItem(item, units, cand(passages), cand(passages.slice(0, ans.passagesInContext(passages))), error)
    outcomes[i] = o
    rows[i] = gateRow(item, o)
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, async () => {
    while (next < todo.length) await runOne(next++)
  }))

  const errors = outcomes.filter((o) => o.error).length
  if (todo.length && errors / todo.length > maxErrorShare) {
    throw new Error(`${errors} of ${todo.length} retrievals failed twice (above ${maxErrorShare}); the retrieval stack is unhealthy, no metric written`)
  }
  const result = harnessResult(BYLAWS_COLLECTION, outcomes, excluded, {
    depth, seed, resamples,
    meta: { split: loaded.manifest.split, manifest_sha256: loaded.manifest.sha256, metrics_version: METRICS_VERSION, resolved: path.basename(resolvedFile), env_overrides: overridden, retrieval_only: true, at: new Date().toISOString() },
  })
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true })
  fs.writeFileSync(out, JSON.stringify(result, null, 2))
  fs.writeFileSync(out.replace(/\.json$/i, '') + '.rows.jsonl', rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  console.log(`h-ret ${loaded.manifest.split}: n=${result.n}, excluded=${excluded.length}, errors=${errors}, M-CTX-01=${result.metrics['M-CTX-01']!.value}% -> ${out}`)
  return 0
}

main().then((code) => { process.exitCode = code }).catch((e) => {
  console.error(`h-ret: ${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = e instanceof HoldoutRefused ? 3 : 1
})

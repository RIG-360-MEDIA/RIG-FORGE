// Gated alias swap for the bylaws index (plan P2 ST2.07.02, AR2-11; gap E8,
// F1, F2, F3). Runs on t3 with the Qdrant WRITE key, never from the app.
//
//   node scripts/ops/alias-swap.mjs --alias bylaws_live --to <collection> --gate G-S2.07 --verdict <file> [--dry-run]
//   node scripts/ops/alias-swap.mjs --alias bylaws_live --back [--dry-run]
//        [--env .env] [--log ~/forge-state/alias-swaps.jsonl] [--lock-file <file>]
//
// Forward swap, in order; any failure leaves the alias as it was:
//   1. the judge's verdict file for the gate says PASS (JSON: {"gate","verdict","candidate"?});
//   2. the target collection exists (never created here, gap F2);
//   3. no build lock (FORGE_REINDEX_LOCK / --lock-file) and deploy-check passes
//      (scripts/deploy-check.mjs: no reindex running);
//   4. a snapshot of the current target and of the new one;
//   5. ONE atomic request: delete_alias + create_alias (POST /collections/aliases);
//   6. the alias is read back and the swap recorded (previous target, verdict
//      sha256, snapshots) in the swap log (JSONL).
// --back restores the previous target of the last recorded swap. A rollback
// is never blocked by a verdict, a lock or deploy-check (06 LG-3).
// Settings: QDRANT_URL and QDRANT_WRITE_KEY (or QDRANT_API_KEY) from --env or
// the environment. The key is never printed.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export class SwapRefused extends Error {
  constructor(message) {
    super(message)
    this.name = 'SwapRefused'
  }
}

function refuse(msg) {
  throw new SwapRefused(`alias-swap: REFUSE - ${msg}`)
}

function client(url, apiKey, doFetch) {
  const base = url.replace(/\/+$/, '')
  return async (method, p, body) => {
    const res = await doFetch(`${base}${p}`, {
      method,
      headers: { 'content-type': 'application/json', 'api-key': apiKey },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    const text = await res.text()
    let json = null
    try { json = text ? JSON.parse(text) : null } catch { json = null }
    return { status: res.status, json }
  }
}

async function aliasTarget(q, alias) {
  const r = await q('GET', '/collections/aliases')
  if (r.status !== 200) refuse(`cannot read aliases (HTTP ${r.status})`)
  const hit = (r.json?.result?.aliases ?? []).find((a) => a.alias_name === alias)
  return hit ? hit.collection_name : null
}

async function mustExist(q, name) {
  const r = await q('GET', `/collections/${encodeURIComponent(name)}`)
  if (r.status === 404) refuse(`collection ${name} does not exist (never created here)`)
  if (r.status !== 200) refuse(`cannot read collection ${name} (HTTP ${r.status})`)
}

async function snapshot(q, name) {
  const r = await q('POST', `/collections/${encodeURIComponent(name)}/snapshots?wait=true`)
  if (r.status !== 200 || !r.json?.result?.name) refuse(`snapshot of ${name} failed (HTTP ${r.status})`)
  return r.json.result.name
}

function readVerdict(file, gate, to) {
  if (!file) refuse(`no verdict file for ${gate} (--verdict)`)
  if (!fs.existsSync(file)) refuse(`verdict file ${file} not found`)
  const raw = fs.readFileSync(file)
  let v
  try { v = JSON.parse(raw.toString('utf8')) } catch { refuse(`verdict file ${file} is not JSON`) }
  if (v.gate !== gate) refuse(`verdict is for gate ${v.gate}, not ${gate}`)
  if (v.verdict !== 'PASS') refuse(`verdict for ${gate} is ${v.verdict}, not PASS`)
  if (v.candidate && v.candidate !== to) refuse(`verdict names candidate ${v.candidate}, not ${to}`)
  return createHash('sha256').update(raw).digest('hex')
}

function lastSwap(logFile, alias) {
  if (!fs.existsSync(logFile)) return null
  const recs = fs.readFileSync(logFile, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)).filter((r) => r.alias === alias)
  return recs.length ? recs[recs.length - 1] : null
}

function defaultDeployCheck(envFile) {
  return async () => {
    const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'deploy-check.mjs')
    const r = spawnSync(process.execPath, [script, ...(envFile ? ['--env', envFile] : [])], { encoding: 'utf8' })
    return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().slice(0, 500) }
  }
}

/** Swap `alias` to `to` (gated) or back to its previous target. Throws SwapRefused; the alias is then unchanged. */
export async function aliasSwap(opts, deps = {}) {
  const t0 = Date.now()
  const log = deps.log ?? ((l) => console.log(l))
  const now = deps.now ?? (() => new Date())
  const q = client(opts.qdrantUrl, opts.apiKey, deps.fetch ?? globalThis.fetch)
  const { alias } = opts
  if (!alias) refuse('--alias is required')
  if (!opts.logFile) refuse('no swap log (--log)')
  const current = await aliasTarget(q, alias)

  let to
  let verdictSha256 = null
  if (opts.back) {
    const last = lastSwap(opts.logFile, alias)
    if (!last) refuse(`no recorded swap of ${alias} in ${opts.logFile}`)
    if (last.to !== current) refuse(`${alias} points at ${current}, not at the last recorded target ${last.to}; restore by hand`)
    if (!last.from) refuse(`the last swap of ${alias} had no previous target`)
    to = last.from
    await mustExist(q, to)
  } else {
    to = opts.to
    if (!to) refuse('--to is required')
    if (!opts.gate) refuse('--gate is required')
    verdictSha256 = readVerdict(opts.verdict, opts.gate, to)
    await mustExist(q, to)
    if (to === current) refuse(`${alias} already points at ${to}`)
    const lock = opts.lockFile ?? process.env.FORGE_REINDEX_LOCK
    if (lock && fs.existsSync(lock)) refuse(`build lock ${lock} is held (a build or reindex is running)`)
    const check = await (deps.deployCheck ?? defaultDeployCheck(opts.envFile))()
    if (!check.ok) refuse(`deploy-check refused: ${check.out}`)
  }

  const actions = [
    ...(current ? [{ delete_alias: { alias_name: alias } }] : []),
    { create_alias: { collection_name: to, alias_name: alias } },
  ]
  if (opts.dryRun) {
    log(JSON.stringify({ dryRun: true, alias, from: current, to, snapshots: opts.back ? [] : [current, to].filter(Boolean), actions }))
    return { action: 'dry-run', alias, from: current, to, snapshots: [], ms: Date.now() - t0 }
  }

  const snapshots = []
  if (!opts.back) {
    if (current) snapshots.push(await snapshot(q, current))
    snapshots.push(await snapshot(q, to))
  }
  const r = await q('POST', '/collections/aliases?timeout=30', { actions })
  if (r.status !== 200 || r.json?.result !== true) refuse(`alias request failed (HTTP ${r.status}); the request is atomic, ${alias} is unchanged`)
  const after = await aliasTarget(q, alias)
  if (after !== to) refuse(`${alias} reads ${after} after the swap, expected ${to}`)
  const ms = Date.now() - t0
  const rec = { at: now().toISOString(), action: opts.back ? 'back' : 'swap', alias, from: current, to, gate: opts.gate ?? null, verdictSha256, snapshots, ms }
  fs.mkdirSync(path.dirname(opts.logFile), { recursive: true })
  fs.appendFileSync(opts.logFile, `${JSON.stringify(rec)}\n`)
  log(JSON.stringify(rec))
  return { action: opts.back ? 'back' : 'swapped', alias, from: current, to, snapshots, ms }
}

function readEnv(file) {
  if (!file || !fs.existsSync(file)) return {}
  return Object.fromEntries(fs.readFileSync(file, 'utf8').split(/\r?\n/)
    .map((l) => l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]))
}

async function main(argv) {
  const opt = (n) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : undefined)
  const envFile = opt('env')
  const env = { ...process.env, ...readEnv(envFile) }
  const apiKey = env.QDRANT_WRITE_KEY || env.QDRANT_API_KEY
  if (!env.QDRANT_URL || !apiKey) {
    console.error('alias-swap: QDRANT_URL and QDRANT_WRITE_KEY (or QDRANT_API_KEY) must be set')
    return 2
  }
  try {
    await aliasSwap({
      alias: opt('alias'), to: opt('to'), back: argv.includes('--back'), gate: opt('gate'), verdict: opt('verdict'),
      dryRun: argv.includes('--dry-run'), lockFile: opt('lock-file'), envFile,
      logFile: opt('log') ?? env.FORGE_ALIAS_LOG ?? path.join(os.homedir(), 'forge-state', 'alias-swaps.jsonl'),
      qdrantUrl: env.QDRANT_URL, apiKey,
    })
    return 0
  } catch (e) {
    console.error(e instanceof SwapRefused ? e.message : `alias-swap: ${e?.message ?? e}`)
    return 1
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code))
}

/**
 * H-MON (plan ST0.07.03; TH-29; RT2-05, RT3-08, RT3-09, RT3-12, RT3-13,
 * RT4-09, RT4-13). Runs ONLY inside forge-holdout, workflow run-mon.yml,
 * environment forge-mon (template: scripts/eval/templates/run-mon.yml),
 * because MON-PROD plaintext must not exist on builder machines.
 *
 * Two legs within 24 hours on the same items:
 *   production      the deployed API, real user routes (Bylaws tab with the
 *                   state dropdown; chat with the simulated user), the eval
 *                   account and I-10 signed requests
 *   off-production  the same code_tree_hash and config_hash in the runner's
 *                   container, same principal, same forced provider per item
 * Stop rules: one request at a time, 20 s between requests; abort on the
 * first rejected signature (401, fail closed), on HTTP 429 and on 3
 * consecutive provider errors. Resumable by item id. /api/config-status (all
 * hashes) is read at the start and the end of each leg; the legs are compared
 * only when every snapshot has the same code_tree_hash and config_hash.
 *
 * TH-29 on base items (variants counted separately): one-sided exact McNemar
 * for a drop; p < 0.01 is a signal. A signal freezes switch windows and
 * dispatches a confirming run at once; only a confirming run that also gives
 * p < 0.01 calls the kill-switch rollback. H-MON can only block (Q-13).
 *
 *   npx tsx scripts/eval/mon-run.ts --items <decrypted MON-PROD jsonl> --leg production|off-production \
 *     --base-url <url> --run-id <id> --out <rows.jsonl> [--d24 no|yes]
 *   env: EVAL_SIGNING_KEY, MON_EVAL_COOKIE (the eval account session)
 *   npx tsx scripts/eval/mon-run.ts --compare <prod rows> <off rows> --kind scheduled|confirming
 */
import fs from 'node:fs'

import { isAbstention, scoreNumeric, type GoldUnit } from '../../lib/eval/scorers'
import { runChatItem } from './chat-run'
import { chatTransport, fetchPoster, tabTransport, type TurnKind } from './chat-stream'
import { evalSigner } from './eval-sign'
import type { ChatItem } from './sim-user'

export const GAP_MS = 20_000
export const MAX_CONSECUTIVE_PROVIDER_ERRORS = 3
export const SIGNAL_P = 0.01

export type Leg = 'production' | 'off-production'
export type Outcome = 'correct' | 'wrong' | 'abstained' | 'unscored'

export interface MonItem extends ChatItem {
  route: 'bylaws-tab' | 'chat' | 'nas'
  source?: 'bylaws' | 'nas'
  variant?: 'romanised' | 'typo' | null
  /** Provider forced for this item on both legs. */
  provider?: string
  expected?: { value?: string; unit?: string }
  expected_behaviour?: string
}

export interface ConfigSnapshot { code_tree_hash: string | null; config_hash: string | null; at: string }

export interface MonAsk { status: number; kind: TurnKind; provider: string | null; model: string | null; text: string; evalRejected?: string | null }

export interface MonRow {
  id: string
  leg: Leg
  route: MonItem['route']
  variant: MonItem['variant'] | null
  status: number
  kind: TurnKind
  provider: string | null
  model: string | null
  outcome: Outcome
  error?: string
}

export interface LegResult {
  leg: Leg
  rows: MonRow[]
  start: ConfigSnapshot
  end: ConfigSnapshot | null
  aborted: { reason: string; itemId: string } | null
}

export interface LegDeps {
  leg: Leg
  ask: (item: MonItem) => Promise<MonAsk>
  configStatus: () => Promise<ConfigSnapshot>
  sleep: (ms: number) => Promise<void>
  score: (item: MonItem, ask: MonAsk) => Outcome
  gapMs?: number
  /** Item ids already done (resume). */
  done?: ReadonlySet<string>
  onRow?: (row: MonRow) => void
}

/** Under D-24 = no the NAS items are held on the NAS host, never in forge-mon (RT4-09). */
export function checkMonItems(items: readonly MonItem[], opts: { d24: 'yes' | 'no' }): void {
  const nas = items.filter((i) => i.route === 'nas' || i.source === 'nas')
  if (opts.d24 === 'no' && nas.length) throw new Error(`H-MON refused: ${nas.length} NAS item(s) present while D-24 = no (NAS items run on the NAS host only)`)
  const bad = items.filter((i) => !['bylaws-tab', 'chat', 'nas'].includes(i.route))
  if (bad.length) throw new Error(`H-MON refused: item ${bad[0]!.id} has no valid route`)
}

const isProviderError = (a: MonAsk) => a.status >= 500 || a.kind === 'error' || a.kind === 'unavailable'

/** One leg, sequential, with the stop rules. Never throws for a single item. */
export async function runMonLeg(items: readonly MonItem[], deps: LegDeps): Promise<LegResult> {
  const gap = deps.gapMs ?? GAP_MS
  const start = await deps.configStatus()
  const rows: MonRow[] = []
  let consecutive = 0
  let aborted: LegResult['aborted'] = null
  let sent = 0
  for (const item of items) {
    if (deps.done?.has(item.id)) continue
    if (sent > 0) await deps.sleep(gap)
    sent++
    let ask: MonAsk
    try {
      ask = await deps.ask(item)
    } catch {
      ask = { status: 0, kind: 'error', provider: null, model: null, text: '' }
    }
    const row: MonRow = {
      id: item.id, leg: deps.leg, route: item.route, variant: item.variant ?? null, status: ask.status, kind: ask.kind,
      provider: ask.provider, model: ask.model, outcome: ask.kind === 'answer' || ask.kind === 'not-found' ? deps.score(item, ask) : 'unscored',
      ...(ask.status === 0 ? { error: 'request failed' } : {}),
    }
    rows.push(row)
    deps.onRow?.(row)
    if (ask.status === 401) { aborted = { reason: `eval signature rejected (401${ask.evalRejected ? `, ${ask.evalRejected}` : ''})`, itemId: item.id }; break }
    if (ask.status === 429) { aborted = { reason: 'HTTP 429', itemId: item.id }; break }
    consecutive = isProviderError(ask) ? consecutive + 1 : 0
    if (consecutive >= MAX_CONSECUTIVE_PROVIDER_ERRORS) { aborted = { reason: `${consecutive} consecutive provider errors`, itemId: item.id }; break }
  }
  const end = await deps.configStatus().catch(() => null)
  return { leg: deps.leg, rows, start, end, aborted }
}

/** One-sided exact McNemar for a drop: P(X >= drops | X ~ Bin(drops + gains, 1/2)). */
export function oneSidedMcNemar(drops: number, gains: number): number {
  const n = drops + gains
  if (n === 0) return 1
  let term = Math.pow(0.5, n), p = 0
  for (let k = 0; k <= n; k++) {
    if (k >= drops) p += term
    term = (term * (n - k)) / (k + 1)
  }
  return Math.min(1, p)
}

export interface PairedCount { n: number; drops: number; gains: number; p: number }
export interface Comparison {
  valid: boolean
  reason?: string
  base: PairedCount | null
  variants: Omit<PairedCount, 'p'> | null
  signal: boolean
}

function paired(prod: Map<string, MonRow>, off: Map<string, MonRow>, pick: (r: MonRow) => boolean): Omit<PairedCount, 'p'> {
  let n = 0, drops = 0, gains = 0
  for (const [id, p] of prod) {
    const o = off.get(id)
    if (!o || !pick(p) || p.outcome === 'unscored' || o.outcome === 'unscored') continue
    n++
    const pc = p.outcome === 'correct', oc = o.outcome === 'correct'
    if (oc && !pc) drops++
    if (pc && !oc) gains++
  }
  return { n, drops, gains }
}

/** Compare the legs; invalid (never a signal) unless both legs finished with equal hashes everywhere. */
export function compareLegs(prod: LegResult, off: LegResult): Comparison {
  const invalid = (reason: string): Comparison => ({ valid: false, reason, base: null, variants: null, signal: false })
  if (prod.aborted || off.aborted) return invalid(`leg aborted: ${(prod.aborted ?? off.aborted)!.reason}`)
  const snaps = [prod.start, prod.end, off.start, off.end]
  if (snaps.some((s) => !s || !s.config_hash || !s.code_tree_hash || s.config_hash === 'unknown' || s.code_tree_hash === 'unknown')) return invalid('a config-status snapshot is missing or unknown')
  const ch = new Set(snaps.map((s) => s!.config_hash)), ct = new Set(snaps.map((s) => s!.code_tree_hash))
  if (ch.size !== 1) return invalid('config_hash differs between or within the legs')
  if (ct.size !== 1) return invalid('code_tree_hash differs between or within the legs')
  const P = new Map(prod.rows.map((r) => [r.id, r])), O = new Map(off.rows.map((r) => [r.id, r]))
  const b = paired(P, O, (r) => !r.variant)
  const p = oneSidedMcNemar(b.drops, b.gains)
  return { valid: true, base: { ...b, p }, variants: paired(P, O, (r) => !!r.variant), signal: p < SIGNAL_P }
}

export interface MonDecision { signal: boolean; freeze: boolean; dispatchConfirm: boolean; rollback: boolean; note: string }

/** TH-29 decision. A scheduled signal never rolls back by itself (RT3-09). */
export function decideMonAction(kind: 'scheduled' | 'confirming', c: Comparison): MonDecision {
  if (!c.valid) return { signal: false, freeze: false, dispatchConfirm: false, rollback: false, note: `invalid run: ${c.reason}` }
  if (!c.signal) return { signal: false, freeze: false, dispatchConfirm: false, rollback: false, note: kind === 'confirming' ? 'signal not confirmed: freeze lifted' : 'no signal' }
  if (kind === 'scheduled') return { signal: true, freeze: true, dispatchConfirm: true, rollback: false, note: 'signal: switch windows frozen, confirming run dispatched now' }
  return { signal: true, freeze: true, dispatchConfirm: false, rollback: true, note: 'confirmed: rollback to the previous judged pair by the kill-switch' }
}

export interface MonHooks {
  /** Dispatch the confirming run (workflow_dispatch of run-mon.yml with kind=confirming). */
  dispatchConfirm: (at: string) => Promise<void>
  /** POST /api/admin/flags/override with the previous judged configuration (ST0.02.06). */
  rollback: () => Promise<void>
  /** The freeze flag the switch step reads. */
  setFreeze: (on: boolean) => Promise<void>
}

export async function applyMonAction(d: MonDecision, kind: 'scheduled' | 'confirming', hooks: MonHooks, now: () => number = Date.now): Promise<void> {
  if (d.freeze) await hooks.setFreeze(true)
  if (!d.signal && kind === 'confirming' && !d.note.startsWith('invalid')) await hooks.setFreeze(false)
  if (d.dispatchConfirm) await hooks.dispatchConfirm(new Date(now()).toISOString())
  if (d.rollback) await hooks.rollback()
}

/**
 * Deterministic in-leg score (no answer text is stored): numeric items by the
 * pinned numeric scorer, abstain items by the abstention check; other items
 * are left unscored and do not enter TH-29.
 */
export function scoreMonAnswer(item: MonItem, ask: MonAsk): Outcome {
  const abstained = !ask.text.trim() || isAbstention(ask.text)
  if (item.expected_behaviour === 'abstain') return abstained ? 'correct' : 'wrong'
  if (abstained) return 'abstained'
  if (item.expected?.value) {
    const v = scoreNumeric(ask.text, { value: item.expected.value, unit: (item.expected.unit ?? 'none') as GoldUnit }).verdict
    return v === 'correct' ? 'correct' : v === 'missing' ? 'unscored' : 'wrong'
  }
  return 'unscored'
}

// ── CLI (inside forge-holdout / forge-mon only) ────────────────────────────

function readJsonl<T>(file: string): T[] {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as T)
}

async function readConfigStatus(baseUrl: string, cookie: string): Promise<ConfigSnapshot> {
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/config-status`, { headers: { Cookie: cookie }, signal: AbortSignal.timeout(15_000) })
  const at = new Date().toISOString()
  if (!res.ok) return { code_tree_hash: null, config_hash: null, at }
  const j = (await res.json()) as { config_hash?: unknown; code_tree_hash?: unknown }
  return { code_tree_hash: typeof j.code_tree_hash === 'string' ? j.code_tree_hash : null, config_hash: typeof j.config_hash === 'string' ? j.config_hash : null, at }
}

async function main() {
  const argv = process.argv.slice(2)
  const opt = (name: string, dflt = '') => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
  if (argv.includes('--compare')) {
    const i = argv.indexOf('--compare')
    const [p, o] = [JSON.parse(fs.readFileSync(argv[i + 1]!, 'utf8')) as LegResult, JSON.parse(fs.readFileSync(argv[i + 2]!, 'utf8')) as LegResult]
    const c = compareLegs(p, o)
    const kind = opt('kind', 'scheduled') as 'scheduled' | 'confirming'
    // Counts only: no question text leaves the runner.
    console.log(JSON.stringify({ comparison: c, decision: decideMonAction(kind, c) }, null, 2))
    return
  }
  const key = process.env.EVAL_SIGNING_KEY ?? '', cookie = process.env.MON_EVAL_COOKIE ?? ''
  const baseUrl = opt('base-url'), runId = opt('run-id'), out = opt('out'), leg = opt('leg') as Leg
  if (!baseUrl || !runId || !out || !['production', 'off-production'].includes(leg) || !cookie) {
    throw new Error('usage: mon-run.ts --items f --leg production|off-production --base-url u --run-id id --out f (env EVAL_SIGNING_KEY, MON_EVAL_COOKIE)')
  }
  const items = readJsonl<MonItem>(opt('items'))
  checkMonItems(items, { d24: opt('d24', 'no') === 'yes' ? 'yes' : 'no' })
  const sign = evalSigner(key, runId)
  const post = fetchPoster(fetch, baseUrl, cookie)
  const chat = chatTransport(post, sign), tab = tabTransport(post, sign)
  const rowsFile = `${out}.rows.jsonl`
  const previous = fs.existsSync(rowsFile) ? readJsonl<MonRow>(rowsFile) : []
  const done = new Set(previous.map((r) => r.id))
  const result = await runMonLeg(items, {
    leg, done, configStatus: () => readConfigStatus(baseUrl, cookie), sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    score: scoreMonAnswer,
    onRow: (r) => fs.appendFileSync(rowsFile, JSON.stringify(r) + '\n'),
    ask: async (item) => {
      const r = await runChatItem(item, chat, { persona: item.route === 'bylaws-tab' ? 'C' : 'A', tab })
      const worst = r.turns.find((t) => t.status === 401 || t.status === 429) ?? r.turns[r.turns.length - 1]
      return { status: worst?.status ?? 0, kind: r.finalKind, provider: r.provider, model: r.model, text: r.answer }
    },
  })
  // A resumed leg keeps the rows of the interrupted run.
  fs.writeFileSync(out, JSON.stringify({ ...result, rows: [...previous, ...result.rows] }, null, 2))
  console.log(`mon-run: ${leg} ${result.rows.length} rows${result.aborted ? `, ABORTED: ${result.aborted.reason}` : ''}`)
  if (result.aborted) process.exit(2)
}

if (process.argv[1] && /mon-run\.ts$/.test(process.argv[1])) {
  main().catch((e) => { console.error(e instanceof Error ? e.message.slice(0, 300) : e); process.exit(1) })
}

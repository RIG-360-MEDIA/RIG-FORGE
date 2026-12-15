/**
 * Production-chain runner per provider, and the failover-composition script
 * (plan ST0.07.04; Q-07, RT2-09, TH-25).
 *
 * The chain comes from eval/configs/prod-chain.json; every member needs a
 * `status` (answering | dead | deprecated, from the live model-list call of
 * ST0.02.03). One provider is forced per arm with failover disabled: the
 * primary on the full split, every other runnable member on a seeded
 * stratified 300-item subset. An answer served by any other provider or model
 * makes the item INVALID (re-run or reported), never silently substituted.
 * Dead models, deprecated models past their shutdown date, unpinned ids
 * ("latest", no version) and unfunded free tiers ("sources only", D-02) are
 * never run.
 *
 *   npx tsx scripts/eval/chain-run.ts --chain eval/configs/prod-chain.json --items <jsonl> --provider <p> [--subset 300] [--seed 7] [--max-calls N] [--out f]
 *
 * One arm per process: the forced provider is the only entry of
 * ASSISTANT_PROVIDER_ORDER (lib/llm/provider.ts getProviderOrder), so the
 * answer path has nothing to fail over to, and the model env var pins the id.
 */
import fs from 'node:fs'

import { runChatItem } from './chat-run'
import type { ChatTransport } from './chat-stream'
import type { ChatItem, SlotName } from './sim-user'

export type MemberStatus = 'answering' | 'dead' | 'deprecated'

export interface ChainMember {
  provider: string
  model: string
  status?: MemberStatus
  /** ISO date the provider shuts the model down (deprecated members). */
  shutdown?: string
  tier?: 'paid' | 'free'
  funded?: boolean
}

/** Shut down per the provider's own notice (plan\evidence\provider-lifecycle-2026-12-15.md). */
export const KNOWN_DEAD: ReadonlyArray<{ provider: string; model: string; why: string }> = [
  { provider: 'gemini', model: 'gemini-1.5-flash', why: 'no longer served (Gemini changelog 29 Sep 2025)' },
  { provider: 'groq', model: 'llama-3.3-70b-versatile', why: 'shut down 16 Aug 2026 (Groq deprecations page)' },
]

export const PROVIDER_MODEL_ENV: Readonly<Record<string, string>> = {
  openai: 'OPENAI_MODEL', local: 'LOCAL_LLM_MODEL', groq: 'GROQ_MODEL', gemini: 'GEMINI_MODEL', cerebras: 'CEREBRAS_MODEL',
}

export interface ChainCheck { runnable: ChainMember[]; skipped: Array<{ member: ChainMember; reason: string }> }

/** A model id must name a version: digits in it, and no "latest". */
export function isPinnedModelId(model: string): boolean {
  return /\d/.test(model) && !/latest/i.test(model)
}

/**
 * Validate a chain file. Throws (the whole file is refused) when a member has
 * no status, an unknown provider, an unpinned id, or is a known-dead model not
 * recorded as dead. Returns the runnable members in chain order and the
 * members skipped with the reason.
 */
export function checkChain(raw: unknown, runDate: string): ChainCheck {
  const members = (raw as { members?: unknown })?.members
  if (!Array.isArray(members) || !members.length) throw new Error('prod-chain: "members" must be a non-empty list')
  const problems: string[] = []
  const runnable: ChainMember[] = [], skipped: ChainCheck['skipped'] = []
  for (const m of members as ChainMember[]) {
    const label = `${m?.provider}/${m?.model}`
    if (!m || !PROVIDER_MODEL_ENV[m.provider] || typeof m.model !== 'string' || !m.model) { problems.push(`${label}: unknown provider or no model`); continue }
    if (!m.status || !['answering', 'dead', 'deprecated'].includes(m.status)) { problems.push(`${label}: status not recorded (ST0.02.03 live model-list call)`); continue }
    const dead = KNOWN_DEAD.find((d) => d.provider === m.provider && d.model === m.model)
    if (dead && m.status !== 'dead') { problems.push(`${label}: recorded as ${m.status} but ${dead.why}`); continue }
    if (m.status === 'dead') { skipped.push({ member: m, reason: 'dead' }); continue }
    if (m.status === 'deprecated') {
      if (!m.shutdown || !/^\d{4}-\d{2}-\d{2}$/.test(m.shutdown)) { problems.push(`${label}: deprecated without a shutdown date`); continue }
      if (runDate >= m.shutdown) { skipped.push({ member: m, reason: `shut down on ${m.shutdown}` }); continue }
    }
    if (!isPinnedModelId(m.model)) { problems.push(`${label}: not a dated or versioned model id`); continue }
    if (m.tier === 'free' && !m.funded) { skipped.push({ member: m, reason: 'free tier: sources only (D-02)' }); continue }
    runnable.push(m)
  }
  if (problems.length) throw new Error(`prod-chain refused:\n${problems.join('\n')}`)
  return { runnable, skipped }
}

/** Seeded PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffled<T>(list: readonly T[], rand: () => number): T[] {
  const a = [...list]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[a[i], a[j]] = [a[j]!, a[i]!]
  }
  return a
}

/** Proportional stratified sample (largest remainder), seeded; all items when n >= the pool. */
export function stratifiedSubset<T>(items: readonly T[], n: number, seed: number, stratum: (t: T) => string): T[] {
  if (n >= items.length) return [...items]
  const groups = new Map<string, T[]>()
  for (const it of items) { const k = stratum(it); groups.set(k, [...(groups.get(k) ?? []), it]) }
  const keys = [...groups.keys()].sort()
  const quota = keys.map((k) => { const exact = (groups.get(k)!.length * n) / items.length; return { k, take: Math.floor(exact), rem: exact - Math.floor(exact) } })
  let left = n - quota.reduce((s, q) => s + q.take, 0)
  for (const q of [...quota].sort((a, b) => b.rem - a.rem || a.k.localeCompare(b.k))) { if (left <= 0) break; q.take++; left-- }
  const rand = rng(seed)
  return quota.flatMap((q) => shuffled(groups.get(q.k)!, rand).slice(0, q.take))
}

export interface Arm { member: ChainMember; role: 'primary' | 'member'; items: string[] }

/** Primary on the full split; every other runnable member on the stratified subset. */
export function planArms<T extends { id: string }>(check: ChainCheck, items: readonly T[], opts: { seed: number; subsetSize?: number; stratum: (t: T) => string }): Arm[] {
  if (!check.runnable.length) throw new Error('prod-chain: no runnable member')
  const subset = stratifiedSubset(items, opts.subsetSize ?? 300, opts.seed, opts.stratum).map((i) => i.id)
  return check.runnable.map((member, i) => ({ member, role: i === 0 ? 'primary' : 'member', items: i === 0 ? items.map((x) => x.id) : subset }))
}

export interface ForcedAnswer { provider: string | null; model: string | null; text: string; error?: string }
export type ForcedAnswerFn<T> = (item: T, forced: { provider: string; model: string; failover: false }) => Promise<ForcedAnswer>

export interface ChainRow {
  id: string
  provider: string
  model: string
  forced: true
  valid: boolean
  invalidReason?: string
  servedBy?: { provider: string | null; model: string | null }
  answer?: string
}

/** One arm. Items answered by another provider or model, or not answered, are invalid. */
export async function runArm<T extends { id: string }>(items: readonly T[], member: ChainMember, answer: ForcedAnswerFn<T>, opts: { maxCalls?: number } = {}): Promise<ChainRow[]> {
  const rows: ChainRow[] = []
  let calls = 0
  for (const item of items) {
    const base = { id: item.id, provider: member.provider, model: member.model, forced: true as const }
    if (opts.maxCalls !== undefined && calls >= opts.maxCalls) { rows.push({ ...base, valid: false, invalidReason: 'not run: quota guard' }); continue }
    calls++
    let a: ForcedAnswer
    try {
      a = await answer(item, { provider: member.provider, model: member.model, failover: false })
    } catch (e) {
      rows.push({ ...base, valid: false, invalidReason: `provider error: ${e instanceof Error ? e.message.slice(0, 120) : 'failed'}` })
      continue
    }
    const servedBy = { provider: a.provider, model: a.model }
    if (a.error || !a.provider) rows.push({ ...base, valid: false, invalidReason: `provider error: ${a.error ?? 'no provider answered'}`, servedBy })
    else if (a.provider !== member.provider || (a.model && a.model !== member.model)) rows.push({ ...base, valid: false, invalidReason: `served by ${a.provider}/${a.model ?? '?'}, not the forced member`, servedBy })
    else rows.push({ ...base, valid: true, servedBy, answer: a.text })
  }
  return rows
}

// ── Failover composition (in H-CHAT) ───────────────────────────────────────

/** A fetch that answers 503 for the primary's URLs while `active()` is true (the kill hook). */
export function killFetch(base: typeof fetch, isPrimaryUrl: (url: string) => boolean, active: () => boolean): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
    if (active() && isPrimaryUrl(url)) return new Response(JSON.stringify({ error: 'killed by the composition script' }), { status: 503, headers: { 'Content-Type': 'application/json' } })
    return base(input, init)
  }) as typeof fetch
}

export interface CompositionRow {
  id: string
  completed: boolean
  servedBy: string | null
  onFailover: boolean
  /** null when the transport cannot read the route's slot state. */
  slotsKept: boolean | null
  turns: number
  pass: boolean
}

/** Two-turn clarify dialogues; the primary is killed from turn `killFromTurn` (default 2). */
export async function runComposition(dialogues: readonly ChatItem[], deps: {
  transport: ChatTransport
  primary: string
  failover: string
  setKilled: (on: boolean) => void
  killFromTurn?: number
}): Promise<CompositionRow[]> {
  const from = deps.killFromTurn ?? 2
  const rows: CompositionRow[] = []
  for (const item of dialogues) {
    deps.setKilled(false)
    const r = await runChatItem(item, deps.transport, { beforeTurn: (n) => deps.setKilled(n >= from) })
    deps.setKilled(false)
    const last = r.turns[r.turns.length - 1]
    const completed = r.finalKind === 'answer'
    const onFailover = completed && r.provider === deps.failover
    const given = Object.entries(item.slots) as Array<[SlotName, string]>
    const slotsKept = last?.slots ? given.every(([k, v]) => last.slots![k] === v) : null
    rows.push({ id: item.id, completed, servedBy: r.provider, onFailover, slotsKept, turns: r.turns.length, pass: completed && onFailover && slotsKept !== false && r.turns.length >= from })
  }
  return rows
}

// ── CLI ─────────────────────────────────────────────────────────────────────

async function main() {
  const argv = process.argv.slice(2)
  const opt = (name: string, dflt = '') => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
  const check = checkChain(JSON.parse(fs.readFileSync(opt('chain', 'eval/configs/prod-chain.json'), 'utf8')), new Date().toISOString().slice(0, 10))
  for (const s of check.skipped) console.log(`chain-run: skipped ${s.member.provider}/${s.member.model}: ${s.reason}`)
  type Item = { id: string; question: string; category?: string; language?: string; case?: { state?: string } }
  const items = fs.readFileSync(opt('items'), 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as Item)
  const arms = planArms(check, items, { seed: Number(opt('seed', '7')), subsetSize: Number(opt('subset', '300')), stratum: (i) => `${i.category ?? '-'}|${i.language ?? '-'}` })
  const arm = arms.find((a) => a.member.provider === opt('provider'))
  if (!arm) throw new Error(`chain-run: provider ${opt('provider')} is not a runnable member (${arms.map((a) => a.member.provider).join(', ')})`)
  // Force the one provider before the answer path is loaded: no failover target exists.
  process.env.ASSISTANT_PROVIDER_ORDER = arm.member.provider
  process.env[PROVIDER_MODEL_ENV[arm.member.provider]!] = arm.member.model
  const ans = await import('../../lib/rag/answer')
  const { runWithOrg } = await import('../../lib/tenant-context')
  const org = opt('org', 'trijya')
  const chosen = new Set(arm.items)
  const rows = await runArm(items.filter((i) => chosen.has(i.id)), arm.member, async (item) => {
    const scope = item.case?.state && !item.case.state.includes('/') ? { state: item.case.state } : { area: 'all-states' as const }
    const r = await runWithOrg(org, () => ans.retrieve('bylaws', item.question, 8, scope))
    let text = ''
    const out = await runWithOrg(org, () => ans.answerNeverNotFound({ first: r, second: ans.widerRetrieval(r), question: item.question, history: [], orgName: 'Forge', emit: (d) => { text += d } }))
    return { provider: out.meta?.provider ?? null, model: out.meta?.model ?? null, text: out.text || text }
  }, { maxCalls: opt('max-calls') ? Number(opt('max-calls')) : undefined })
  const out = opt('out', `eval/reports/chain-${arm.member.provider}-${Date.now()}.rows.jsonl`)
  fs.writeFileSync(out, rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  console.log(`chain-run: ${arm.member.provider}/${arm.member.model} ${arm.role}: ${rows.filter((r) => r.valid).length}/${rows.length} valid`)
}

if (process.argv[1] && /chain-run\.ts$/.test(process.argv[1])) {
  main().catch((e) => { console.error(e instanceof Error ? e.message.slice(0, 400) : e); process.exit(1) })
}

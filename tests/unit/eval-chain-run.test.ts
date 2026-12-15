import { test } from 'node:test'
import assert from 'node:assert/strict'

import { checkChain, isPinnedModelId, killFetch, planArms, runArm, runComposition, stratifiedSubset, type ChainMember } from '../../scripts/eval/chain-run'
import type { ChatTransport, TurnResult } from '../../scripts/eval/chat-stream'
import type { ChatItem } from '../../scripts/eval/sim-user'

const chain = (members: ChainMember[]) => ({ members })
const primary: ChainMember = { provider: 'groq', model: 'openai/gpt-oss-120b', status: 'answering', tier: 'paid' }
const second: ChainMember = { provider: 'local', model: 'qwen3.8:27b', status: 'answering' }

test('a failing stub provider -> item invalid, never served by another provider', async () => {
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  const rows = await runArm(items, primary, async (item, forced) => {
    assert.equal(forced.failover, false)
    if (item.id === 'a') throw new Error('503 from provider')
    if (item.id === 'b') return { provider: 'openai', model: 'gpt-4.1-mini-2025-04-14', text: 'from a fallback' }
    return { provider: 'groq', model: 'openai/gpt-oss-120b', text: 'ok' }
  })
  assert.deepEqual(rows.map((r) => r.valid), [false, false, true])
  assert.match(rows[0]!.invalidReason!, /provider error/)
  assert.match(rows[1]!.invalidReason!, /served by openai/)
  assert.ok(rows.every((r) => r.forced && r.provider === 'groq'))
})

test('quota guard: items past the call limit are not run and marked', async () => {
  const rows = await runArm([{ id: 'a' }, { id: 'b' }], primary, async () => ({ provider: 'groq', model: 'openai/gpt-oss-120b', text: 'x' }), { maxCalls: 1 })
  assert.deepEqual(rows.map((r) => r.invalidReason ?? 'ok'), ['ok', 'not run: quota guard'])
})

test('stratified subset: every stratum within 3 points of the pool, seeded and repeatable', () => {
  const cats = ['numeric', 'text', 'multi_hop', 'version', 'abstain']
  const weights = [0.4, 0.25, 0.15, 0.12, 0.08]
  const pool = Array.from({ length: 1000 }, (_, i) => {
    let x = (i * 0.6180339887) % 1, k = 0
    while (k < weights.length - 1 && x >= weights[k]!) { x -= weights[k]!; k++ }
    return { id: `i${i}`, category: cats[k]! }
  })
  const sub = stratifiedSubset(pool, 300, 7, (i) => i.category)
  assert.equal(sub.length, 300)
  assert.equal(new Set(sub.map((i) => i.id)).size, 300)
  for (const c of cats) {
    const pPool = pool.filter((i) => i.category === c).length / pool.length
    const pSub = sub.filter((i) => i.category === c).length / sub.length
    assert.ok(Math.abs(pPool - pSub) <= 0.03, `${c}: pool ${pPool} subset ${pSub}`)
  }
  assert.deepEqual(stratifiedSubset(pool, 300, 7, (i) => i.category), sub)
  assert.notDeepEqual(stratifiedSubset(pool, 300, 8, (i) => i.category).map((i) => i.id), sub.map((i) => i.id))
})

test('a chain file naming a dead model is refused', () => {
  assert.throws(() => checkChain(chain([primary, { provider: 'gemini', model: 'gemini-1.5-flash', status: 'answering' }]), '2026-12-15'), /gemini-1\.5-flash: recorded as answering but no longer served/)
  assert.throws(() => checkChain(chain([{ provider: 'openai', model: 'gpt-4.1-mini' }]), '2026-12-15'), /status not recorded/)
  assert.throws(() => checkChain(chain([{ provider: 'local', model: 'forgie', status: 'answering' }]), '2026-12-15'), /not a dated or versioned/)
})

test('dead, past-shutdown and unfunded free-tier members are skipped, never run', () => {
  const dep: ChainMember = { provider: 'openai', model: 'gpt-4.1-mini-2025-04-14', status: 'deprecated', shutdown: '2027-01-14' }
  const c1 = checkChain(chain([primary, dep, { provider: 'groq', model: 'llama-3.3-70b-versatile', status: 'dead' }, { ...second, provider: 'cerebras', model: 'gpt-oss-120b', tier: 'free' }]), '2026-12-15')
  assert.deepEqual(c1.runnable.map((m) => m.provider), ['groq', 'openai'])
  assert.deepEqual(c1.skipped.map((s) => s.reason), ['dead', 'free tier: sources only (D-02)'])
  const c2 = checkChain(chain([primary, dep]), '2027-01-14')
  assert.deepEqual(c2.skipped.map((s) => s.reason), ['shut down on 2027-01-14'])
  assert.ok(isPinnedModelId('qwen3.8:27b') && !isPinnedModelId('gpt-latest-4'))
})

test('arms: primary on the full split, other members on the 300 subset', () => {
  const items = Array.from({ length: 500 }, (_, i) => ({ id: `i${i}`, category: i % 3 ? 'a' : 'b' }))
  const arms = planArms(checkChain(chain([primary, second]), '2026-12-15'), items, { seed: 1, stratum: (i) => i.category })
  assert.deepEqual(arms.map((a) => [a.member.provider, a.role, a.items.length]), [['groq', 'primary', 500], ['local', 'member', 300]])
})

test('kill hook: 503 for the primary only while active', async () => {
  let on = false
  const f = killFetch(async () => new Response('ok', { status: 200 }), (u) => u.includes('api.groq.com'), () => on)
  assert.equal((await f('https://api.groq.com/v1/chat')).status, 200)
  on = true
  assert.equal((await f('https://api.groq.com/v1/chat')).status, 503)
  assert.equal((await f('http://brain.local/v1/chat')).status, 200)
})

test('composition: primary killed after turn 1, dialogue completes on the failover and keeps slots', async () => {
  const dialogues: ChatItem[] = Array.from({ length: 20 }, (_, i) => ({
    id: `d${i}`, language: 'en', question: `FAR in Bihar, case ${i}?`, slots: { state: 'Bihar', plot_area: `${200 + i} sq m` }, required_slots: ['state', 'plot_area'],
  }))
  let killed = false
  const kept: Record<string, string> = {}
  // A stub route: turn 1 asks the plot area (answered by the primary), turn 2 answers on whichever provider is up.
  const transport: ChatTransport = {
    async send(input) {
      const m = input.text.match(/plot area is (.+)\.$/)
      if (m) kept.plot_area = m[1]!
      const base: TurnResult = { status: 200, conversationId: 'c', text: '', kind: 'clarify', route: 'bylaws', provider: 'rule', model: 'clarify', trace: { queryLogId: null } }
      if (!m) { kept.state = 'Bihar'; delete kept.plot_area; return { ...base, text: 'What is the plot area?' } }
      return { ...base, kind: 'answer', text: 'FAR 1.5 [1]', provider: killed ? 'local' : 'groq', model: 'x-1', slots: { ...kept } }
    },
  }
  const rows = await runComposition(dialogues, { transport, primary: 'groq', failover: 'local', setKilled: (on) => { killed = on } })
  assert.equal(rows.length, 20)
  assert.ok(rows.every((r) => r.completed && r.onFailover && r.slotsKept === true && r.pass), JSON.stringify(rows[0]))
  assert.equal(killed, false, 'the kill is lifted after each dialogue')
})

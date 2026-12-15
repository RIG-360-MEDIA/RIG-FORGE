// Plan ST0.11.03 TEST (tests/ops/shelf-replay.test.ts and tests/eval/shelf-probe-gen.test.ts),
// ST7.02.05: wrong-serves, recall, "not measured" below 300, per-entry minimum (RT4-15).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { AXES, changedAxes, coverage, generateProbes, spotCheckSample, type AnnotatedEntry, type Probe } from '../../../scripts/ops/shelf/probes'
import { MIN_NEAR_MISS_TOTAL, replayShelf, type LiveEntry, type Matcher } from '../../../scripts/ops/shelf/replay'

const entry: AnnotatedEntry = {
  entryId: 'e1',
  question: 'What is the FAR for a 200 sq m residential plot in Uttarakhand under the 2016 bylaws?',
  slots: {
    state: { value: 'Uttarakhand', surface: 'Uttarakhand' },
    edition: { value: '2016', surface: '2016' },
    parameter: { value: '200 sq m', surface: '200 sq m' },
    use: { value: 'residential', surface: 'residential' },
  },
  paraphrases: ['FAR for 200 sq m residential plot, Uttarakhand, 2016 bylaws?', 'Uttarakhand 2016: what FAR applies to a residential plot of 200 sq m?'],
}

test('probe-gen: every near-miss differs from its entry in exactly one perturbation field', () => {
  const probes = generateProbes(entry, 7)
  const base = { state: 'Uttarakhand', edition: '2016', parameter: '200 sq m', use: 'residential' }
  const near = probes.filter((p) => p.kind === 'near_miss')
  assert.ok(near.length >= 8)
  for (const p of near) {
    assert.deepEqual(changedAxes(base, p.slots), [p.axis], p.probeId)
    assert.notEqual(p.question, entry.question)
    assert.ok(p.question.includes(p.to!), `${p.probeId} names the new value`)
  }
  for (const a of AXES) assert.ok(near.filter((p) => p.axis === a).length >= 2, a)
  assert.equal(probes.filter((p) => p.kind === 'paraphrase').length, 2)
  assert.deepEqual(generateProbes(entry, 7), probes, 'same seed, same probes')
})

test('probe-gen: a slot the question does not name is perturbed by naming another value', () => {
  const e: AnnotatedEntry = { entryId: 'e2', question: 'Front setback for a commercial plot in Delhi?', slots: { state: { value: 'Delhi', surface: 'Delhi' }, use: { value: 'commercial', surface: 'commercial' } } }
  const near = generateProbes(e, 1).filter((p) => p.kind === 'near_miss')
  const ed = near.filter((p) => p.axis === 'edition')
  assert.ok(ed.length >= 2)
  for (const p of ed) {
    assert.match(p.question, /as per the \d{4} edition\?$/)
    assert.deepEqual(changedAxes({ state: 'Delhi', use: 'commercial' }, p.slots), ['edition'])
  }
})

test('probe-gen: 10% spot-check sample is seeded and at least one probe', () => {
  const probes = generateProbes(entry, 3)
  const a = spotCheckSample(probes, 99)
  assert.equal(a.length, Math.ceil(probes.length / 10))
  assert.deepEqual(spotCheckSample(probes, 99), a)
})

// A fixture matcher: serves the entry whose question shares the state, edition, area and use words.
function fixtureMatcher(extra: (q: string) => string | null = () => null): Matcher {
  return (question, _slots, entries) => {
    const forced = extra(question)
    if (forced) return forced
    for (const e of entries) {
      const s = e.slots
      if ([s.state, s.edition, s.parameter, s.use].every((v) => !v || question.includes(v))) return e.entryId
    }
    return null
  }
}

const live = (e: AnnotatedEntry): LiveEntry => ({ entryId: e.entryId, question: e.question, state: e.slots.state?.value ?? null, slots: Object.fromEntries(Object.entries(e.slots).map(([k, v]) => [k, v!.value])) })

function bigProbeSet(n: number): Probe[] {
  // Many near-miss probes from many entries (each entry fully covered).
  const out: Probe[] = []
  for (let i = 0; out.filter((p) => p.kind === 'near_miss').length < n; i++) {
    out.push(...generateProbes({ ...entry, entryId: `bulk${i}` }, i + 1))
  }
  return out
}

test('a near-miss that differs only in state and is served -> wrong-serve 1, TH-27 FAIL', async () => {
  const probes = generateProbes(entry, 7)
  const stateMiss = probes.find((p) => p.axis === 'state')!
  const r = await replayShelf({ entries: [live(entry)], probes, matcher: fixtureMatcher((q) => (q === stateMiss.question ? 'e1' : null)) })
  assert.equal(r.wrongServes.length, 1)
  assert.equal(r.wrongServes[0]!.probeId, stateMiss.probeId)
  assert.equal(r.th27, 'FAIL')
})

test('a paraphrase served -> recall counted; a near-miss not served -> 0 wrong-serves', async () => {
  const probes = generateProbes(entry, 7)
  const r = await replayShelf({ entries: [live(entry)], probes, matcher: fixtureMatcher() })
  assert.equal(r.paraphraseTotal, 2)
  assert.equal(r.paraphraseServed, 2)
  assert.equal(r.wrongServes.length, 0)
  assert.equal(r.th27, 'NOT MEASURED', 'fewer than 300 near-misses')
  assert.ok(r.reasons.some((x) => /not measured/.test(x)))
})

test('>= 300 near-misses with 0 wrong-serves -> PASS with Wilson upper about 1.26%', async () => {
  const probes = bigProbeSet(MIN_NEAR_MISS_TOTAL)
  const entries = [...new Set(probes.map((p) => p.entryId))].map((id) => live({ ...entry, entryId: id }))
  const r = await replayShelf({ entries, probes, matcher: () => null })
  assert.ok(r.nearMissTotal >= 300)
  assert.equal(r.th27, 'PASS')
  assert.ok(r.wrongServeUpper > 0 && r.wrongServeUpper <= 0.0127)
})

test('299 near-misses -> "not measured"', async () => {
  const probes = bigProbeSet(300).filter((p) => p.kind === 'near_miss').slice(0, 299)
  const r = await replayShelf({ entries: [], probes, matcher: () => null })
  assert.equal(r.nearMissTotal, 299)
  assert.equal(r.th27, 'NOT MEASURED')
})

test('a new entry with 7 near-misses, or 1 on one axis, is not served (RT4-15)', async () => {
  const all = generateProbes(entry, 7)
  const seven = [...all.filter((p) => p.kind === 'paraphrase'), ...all.filter((p) => p.kind === 'near_miss').slice(0, 7)]
  assert.equal(coverage(['e1'], seven).get('e1')!.servable, false)
  const oneOnUse = all.filter((p) => !(p.axis === 'use' && !p.probeId.endsWith('use1')))
  const cov = coverage(['e1'], oneOnUse).get('e1')!
  assert.ok(cov.nearMiss >= 8)
  assert.equal(cov.servable, false)
  let offered = -1
  const r = await replayShelf({ entries: [live(entry)], probes: seven, matcher: (_q, _s, entries) => { offered = entries.length; return null } })
  assert.equal(offered, 0, 'the matcher is never given an entry below the minimum')
  assert.deepEqual(r.notServable.map((e) => e.entryId), ['e1'])
})

test('a near-miss served by another entry that really is for the changed question is not a wrong-serve', async () => {
  const probes = generateProbes(entry, 7)
  const hp = probes.find((p) => p.axis === 'state')!
  const other: AnnotatedEntry = { ...entry, entryId: 'e9', question: hp.question, slots: { ...entry.slots, state: { value: hp.to!, surface: hp.to! } } }
  const probesAll = [...probes, ...generateProbes(other, 8)]
  const r = await replayShelf({ entries: [live(entry), live(other)], probes: probesAll, matcher: fixtureMatcher((q) => (q === hp.question ? 'e9' : null)) })
  assert.equal(r.wrongServes.filter((w) => w.probeId === hp.probeId).length, 0)
})

test('BY-DEV/BY-VAL replay matches are counted and must be judged', async () => {
  const probes = bigProbeSet(300)
  const entries = [...new Set(probes.map((p) => p.entryId))].map((id) => live({ ...entry, entryId: id }))
  const items = [{ id: 'dev-1', split: 'BY-DEV', question: 'q1' }, { id: 'val-1', split: 'BY-VAL', question: 'q2' }]
  const m: Matcher = (q) => (q === 'q1' ? 'bulk0' : null)
  const unjudged = await replayShelf({ entries, probes, matcher: m, replayItems: items })
  assert.equal(unjudged.replayMatches.length, 1)
  assert.equal(unjudged.th27, 'NOT MEASURED')
  const differs = await replayShelf({ entries, probes, matcher: m, replayItems: items, judgments: { 'dev-1': 'differs' } })
  assert.equal(differs.th27, 'FAIL')
  const same = await replayShelf({ entries, probes, matcher: m, replayItems: items, judgments: { 'dev-1': 'same' } })
  assert.equal(same.th27, 'PASS')
})

/**
 * SHELF-PROBE generator CLI (plan ST0.11.03 (1); 05 SHELF-PROBE).
 *
 *   npx tsx scripts/ops/shelf-probe-gen.ts --entries annotated.jsonl --out <dir> [--seed 20261216]
 *
 * Input, one line per shelf entry (written by a Claude agent session from the
 * live entry: slots annotated, paraphrases written):
 *   {"entryId":"...","question":"...","slots":{"state":{"value":"Uttarakhand","surface":"Uttarakhand"},
 *    "edition":{"value":"2016"},"parameter":{"value":"200 sq m","surface":"200 sq m"},"use":{"value":"residential","surface":"residential"}},
 *    "paraphrases":["..."]}
 * Output in <dir>: shelf-probe.jsonl, shelf-probe-manifest.json (counts per
 * entry and axis, sha256, seed), shelf-probe-spotcheck.jsonl (seeded 10% for
 * the architect; fix wrong expectations and record the error count).
 * Regenerate for every new entry; the matcher skips entries below the minimum.
 */
import path from 'node:path'

import { flags, readJsonl, sha256, writeFileAtomic } from './lib/cli'
import { coverage, generateProbes, spotCheckSample, type AnnotatedEntry, type Probe } from './shelf/probes'

const f = flags()
const entries = readJsonl<AnnotatedEntry>(f.need('entries'))
const out = path.resolve(f.need('out'))
const seed = Number(f.opt('seed', '20261216'))

const ids = new Set<string>()
for (const e of entries) {
  if (!e.entryId || !e.question || typeof e.slots !== 'object') throw new Error(`entry ${e.entryId ?? '?'}: entryId, question and slots are required`)
  if (ids.has(e.entryId)) throw new Error(`entry ${e.entryId} listed twice`)
  ids.add(e.entryId)
}

const probes: Probe[] = entries.flatMap((e) => generateProbes(e, seed))
const body = probes.map((p) => JSON.stringify(p)).join('\n') + '\n'
const cov = coverage([...ids], probes)
writeFileAtomic(path.join(out, 'shelf-probe.jsonl'), body)
writeFileAtomic(path.join(out, 'shelf-probe-spotcheck.jsonl'), spotCheckSample(probes, seed).map((p) => JSON.stringify(p)).join('\n') + '\n')
writeFileAtomic(path.join(out, 'shelf-probe-manifest.json'), JSON.stringify({
  generatedAt: new Date().toISOString(), seed, sha256: sha256(body), entries: entries.length, probes: probes.length,
  nearMisses: probes.filter((p) => p.kind === 'near_miss').length, paraphrases: probes.filter((p) => p.kind === 'paraphrase').length,
  perEntry: Object.fromEntries(cov),
}, null, 2) + '\n')
console.log(`SHELF-PROBE: ${entries.length} entries, ${probes.length} probes -> ${out}`)

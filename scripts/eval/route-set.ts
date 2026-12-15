/**
 * ROUTE-SET builder (plan ST0.05.04 last sentence; S0.07 inputs): 300
 * development routing items from BY-DEV (gold v1, every item a bylaws
 * question) and the 8 Dec labelled router items (eval/data/router/
 * router-labelled.jsonl), seeded, with a fixed quota per label.
 *
 * The router items are the trained router's own training data
 * (lib/rag/router-model.json, commit b3e38a0), so every row carries
 * `in_router_training`; reports must give router accuracy on those rows
 * separately from the BY-DEV rows, which the router never saw.
 *
 *   npx tsx scripts/eval/route-set.ts --gold <BY-DEV gold.jsonl> [--router eval/data/router/router-labelled.jsonl] --out <route-set.jsonl> [--seed 7]
 *
 * Development data only (no holdout input). Writes the set and a manifest
 * (counts, seed, input and output SHA-256).
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'

import { rng } from './chain-run'

export type RouteLabel = 'bylaws' | 'nas_docs' | 'file' | 'chat' | 'out_of_scope'

export interface RouteItem {
  id: string
  text: string
  label: RouteLabel
  lang: string
  origin: 'by-dev' | 'router-8dec'
  in_router_training: boolean
}

/** 300 in all: bylaws from both sources, the other labels from the router items. */
export const QUOTA: Readonly<Record<RouteLabel, { 'by-dev': number; 'router-8dec': number }>> = {
  bylaws: { 'by-dev': 60, 'router-8dec': 60 },
  nas_docs: { 'by-dev': 0, 'router-8dec': 50 },
  chat: { 'by-dev': 0, 'router-8dec': 50 },
  file: { 'by-dev': 0, 'router-8dec': 40 },
  out_of_scope: { 'by-dev': 0, 'router-8dec': 40 },
}

const LABELS = Object.keys(QUOTA) as RouteLabel[]
const norm = (t: string) => t.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()
const sha8 = (t: string) => createHash('sha256').update(t).digest('hex').slice(0, 8)

export function fromGold(rows: ReadonlyArray<{ id: string; question: string; language?: string }>): RouteItem[] {
  return rows.map((r) => ({ id: `bydev:${r.id}`, text: r.question, label: 'bylaws', lang: r.language ?? 'en', origin: 'by-dev', in_router_training: false }))
}

export function fromRouter(rows: ReadonlyArray<{ text: string; label: string; lang?: string }>): RouteItem[] {
  return rows
    .filter((r) => (LABELS as string[]).includes(r.label))
    .map((r) => ({ id: `router:${sha8(norm(r.text))}`, text: r.text, label: r.label as RouteLabel, lang: r.lang ?? 'en', origin: 'router-8dec', in_router_training: true }))
}

/** Seeded pick per (label, origin) quota; duplicates by normalised text removed first (BY-DEV wins). */
export function buildRouteSet(pool: readonly RouteItem[], seed: number): RouteItem[] {
  const seen = new Set<string>()
  const unique = [...pool].sort((a, b) => (a.origin === b.origin ? a.id.localeCompare(b.id) : a.origin === 'by-dev' ? -1 : 1))
    .filter((i) => { const k = norm(i.text); if (seen.has(k)) return false; seen.add(k); return true })
  const rand = rng(seed)
  const out: RouteItem[] = []
  for (const label of LABELS) {
    for (const origin of ['by-dev', 'router-8dec'] as const) {
      const want = QUOTA[label][origin]
      if (!want) continue
      const group = unique.filter((i) => i.label === label && i.origin === origin)
      if (group.length < want) throw new Error(`route-set: ${label}/${origin} has ${group.length} items, needs ${want}`)
      const a = [...group]
      for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!] }
      out.push(...a.slice(0, want))
    }
  }
  return out
}

function readJsonl<T>(file: string): T[] {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as T)
}

function main() {
  const argv = process.argv.slice(2)
  const opt = (name: string, dflt = '') => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
  const gold = opt('gold'), router = opt('router', 'eval/data/router/router-labelled.jsonl'), out = opt('out'), seed = Number(opt('seed', '7'))
  if (!gold || !out) throw new Error('usage: route-set.ts --gold <BY-DEV gold.jsonl> --out <file> [--router f] [--seed n]')
  const set = buildRouteSet([...fromGold(readJsonl(gold)), ...fromRouter(readJsonl(router))], seed)
  const text = set.map((i) => JSON.stringify(i)).join('\n') + '\n'
  fs.writeFileSync(out, text)
  const hash = (f: string) => createHash('sha256').update(fs.readFileSync(f)).digest('hex')
  const counts = Object.fromEntries(LABELS.map((l) => [l, set.filter((i) => i.label === l).length]))
  const manifest = { set: 'ROUTE-SET', n: set.length, seed, counts, in_router_training: set.filter((i) => i.in_router_training).length, inputs: { gold: hash(gold), router: hash(router) }, sha256: hash(out), built: new Date().toISOString() }
  fs.writeFileSync(`${out.replace(/\.jsonl$/, '')}.manifest.json`, JSON.stringify(manifest, null, 2) + '\n')
  console.log(JSON.stringify(manifest))
}

if (process.argv[1] && /route-set\.ts$/.test(process.argv[1])) main()

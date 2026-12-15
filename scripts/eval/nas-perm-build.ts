/**
 * Build the NAS-PERM query set (plan ST0.10.05 SUB a-b) from two exports:
 *   --policies  JSON array of folder policies (the NasFolderPolicy rows after the D-10 review)
 *   --docs      JSON lines, one document per line: { server, path, title?, text }
 *   --out       where to write the query set (query strings only, no document text)
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/eval/nas-perm-build.ts --policies p.json --docs d.jsonl --out nas-perm.json
 *
 * Reads local files only; no database, no model, no network. Running the matrix
 * (SUB c-e) uses runNasPerm in nas-perm.ts with the candidate's search.
 */
import fs from 'node:fs'

import type { FolderPolicy } from '../../lib/nas/folder-policy'
import { buildQuerySet, type NasDoc } from './nas-perm'

function arg(name: string): string {
  const i = process.argv.indexOf(`--${name}`)
  const v = i >= 0 ? process.argv[i + 1] : undefined
  if (!v) throw new Error(`missing --${name}`)
  return v
}

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')

function parsePolicy(v: unknown, i: number): FolderPolicy {
  const p = v as Record<string, unknown>
  const ok = p && typeof p.id === 'string' && (p.server === null || typeof p.server === 'string') && typeof p.pathPrefix === 'string'
    && strings(p.allowRoles) && strings(p.allowUserIds) && strings(p.denyRoles) && strings(p.denyUserIds) && typeof p.isActive === 'boolean'
  if (!ok) throw new Error(`policy ${i}: needs id, server, pathPrefix, allow/deny lists and isActive`)
  return p as unknown as FolderPolicy
}

function parseDoc(line: string, i: number): NasDoc {
  const d = JSON.parse(line) as Record<string, unknown>
  if (typeof d.server !== 'string' || typeof d.path !== 'string' || typeof d.text !== 'string' || (d.title !== undefined && typeof d.title !== 'string')) {
    throw new Error(`docs line ${i + 1}: needs server, path and text`)
  }
  return { server: d.server, path: d.path, text: d.text, ...(typeof d.title === 'string' ? { title: d.title } : {}) }
}

function main(): void {
  const raw = JSON.parse(fs.readFileSync(arg('policies'), 'utf8')) as unknown
  if (!Array.isArray(raw)) throw new Error('--policies must be a JSON array')
  const policies = raw.map(parsePolicy)
  const docs = fs.readFileSync(arg('docs'), 'utf8').split(/\r?\n/).filter((l) => l.trim()).map(parseDoc)
  const set = buildQuerySet(policies, docs)
  fs.writeFileSync(arg('out'), JSON.stringify(set, null, 2))
  const queries = set.policies.reduce((n, p) => n + p.queries.length, 0)
  const short = set.policies.filter((p) => p.shortfall > 0)
  console.log(`policies ${set.policies.length}, queries ${queries}, distinct documents ${set.distinctDocuments}, policies under 20 queries ${short.length}`)
}

try {
  main()
} catch (e) {
  console.error((e as Error).message)
  process.exit(1)
}

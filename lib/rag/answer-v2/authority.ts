/**
 * Authority order in code (plan ST5.06.01, K19).
 *
 * Trap failures came from answering from a draft or a superseded source
 * (measurement audit #5, #15, #17, #39). The order is decided here, not by the
 * model: notified > draft; state adoption > national code > BIS model;
 * current edition > superseded. Passages keep their numbers ([n] must still
 * point at the passage the model saw); the order and labels are given to
 * the model as a block, and to the case table.
 */
import { isModelRegulation } from '../regions'

export interface AuthorityPassage {
  fileName: string
  docStatus?: string
  superseded?: boolean
  latestInFamily?: boolean
  amendedBy?: string[]
  year?: number
  /** The state the passage's document belongs to, when known. */
  state?: string
}

export interface Authority {
  status: 'notified' | 'draft'
  scope: 'state' | 'national' | 'bis_model'
  edition: 'current' | 'superseded'
}

const DRAFT = /(?<![a-z])draft|प्रारूप/i
const NATIONAL = /\bnbc\b|national building code|mbbl|model building bye/i

export function authorityOf(p: AuthorityPassage): Authority {
  const draft = DRAFT.test(p.fileName) || /draft/i.test(p.docStatus ?? '')
  const scope: Authority['scope'] = isModelRegulation(p.fileName) ? 'bis_model' : NATIONAL.test(p.fileName) ? 'national' : 'state'
  const superseded = p.superseded === true || /supersed|repeal|withdrawn/i.test(p.docStatus ?? '')
  return { status: draft ? 'draft' : 'notified', scope, edition: superseded ? 'superseded' : 'current' }
}

const SCOPE_RANK: Record<Authority['scope'], number> = { state: 0, national: 1, bis_model: 2 }

/** Lower is stronger. Status first, then scope, then edition, then newer year. */
export function authorityKey(a: Authority, year?: number): number[] {
  return [a.status === 'notified' ? 0 : 1, SCOPE_RANK[a.scope], a.edition === 'current' ? 0 : 1, -(year ?? 0)]
}

function compareKeys(x: number[], y: number[]): number {
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! - y[i]!
  return 0
}

export function authorityLabel(a: Authority, state?: string): string {
  const scope = a.scope === 'state' ? (state ? state : 'state') : a.scope === 'national' ? 'national code' : 'BIS model, not adopted'
  return `[${a.status}, ${a.edition}, ${scope}]`
}

export interface AuthorityEntry {
  /** 1-based passage number, as cited. */
  n: number
  authority: Authority
  label: string
}

/** Passages strongest first; ties keep retrieval order. */
export function authorityOrder(passages: AuthorityPassage[], state?: string): AuthorityEntry[] {
  return passages
    .map((p, i) => ({ p, i, a: authorityOf(p) }))
    .sort((x, y) => compareKeys(authorityKey(x.a, x.p.year), authorityKey(y.a, y.p.year)) || x.i - y.i)
    .map(({ p, i, a }) => ({ n: i + 1, authority: a, label: authorityLabel(a, p.state ?? state) }))
}

/** The block the mode prompt carries: one line per passage, strongest first. */
export function authorityBlock(passages: AuthorityPassage[], state?: string): string {
  const order = authorityOrder(passages, state)
  if (!order.length) return ''
  return [
    'AUTHORITY ORDER (decided by the system; strongest first). When passages give different figures for the same case, the figure of the higher one applies; name the lower one only as another document:',
    ...order.map((e, k) => `${k + 1}. [${e.n}] ${e.label}`),
  ].join('\n')
}

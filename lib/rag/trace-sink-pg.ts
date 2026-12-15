/**
 * Production per-stage trace (plan S0.08, ST0.08.02): the pipeline's trace()
 * hooks (lib/rag/trace.ts) turned into RagTrace rows, one per stage event,
 * linked to the request's RagQueryLog row.
 *
 * Off unless RAG_TRACE=1. Never blocks or fails an answer: events are kept in
 * memory per request (AsyncLocalStorage), mapped to the stored schema
 * (lib/rag/trace-schema.ts: ids, counts, scores, labels; no text, no auth
 * data), and inserted after the response, in the background, through a
 * bounded queue. When the queue is full or the database is down, rows are
 * dropped and counted (traceSinkHealth), never retried into the answer path.
 */
import { AsyncLocalStorage } from 'node:async_hooks'

import { setTraceSink, type TraceData } from './trace'
import { FORBIDDEN_FIELD, TRACE_EVENTS, type TraceEventName, type TraceEventPayload } from './trace-schema'

export interface TraceRow {
  organizationId: string
  queryLogId: string
  runId: string | null
  stage: TraceEventName
  payload: Record<string, unknown>
  ms: number
}

export interface TraceStore {
  /** Waits for the query-log row (the rows reference it), then inserts. */
  insert(queryLogId: string, rows: TraceRow[]): Promise<void>
}

/** At most this many events per request, and rows waiting to be written. */
const MAX_EVENTS_PER_REQUEST = 400
const MAX_PENDING_ROWS = Number(process.env.RAG_TRACE_MAX_PENDING ?? 5000)

const counters = { requests: 0, written: 0, dropped: 0, invalid: 0, failures: 0, lastError: null as { at: string; message: string } | null }
let pending = 0
let store: TraceStore | null = null

export function traceSinkHealth() {
  return { enabled: isTraceEnabled(), pending, ...counters }
}

export function isTraceEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.RAG_TRACE?.trim() === '1'
}

// ── per request ─────────────────────────────────────────────────────────────

interface Ctx {
  startedAt: number
  events: Array<{ stage: TraceEventName; payload: Record<string, unknown>; ms: number }>
  /** Raw hook state needed to build some events (pool size before the row filter). */
  poolSize: number | null
  versionRuns: number
  versionMode: string
  versionPaths: number | null
  overflow: number
  scopeInfo: { state: string | null; area: string | null; strict: boolean; preferred: number | null }
}

const als = new AsyncLocalStorage<Ctx>()

const ref = (h: unknown): string | null => {
  const x = h as { path?: unknown; chunkIndex?: unknown } | null
  return x && typeof x.path === 'string' && typeof x.chunkIndex === 'number' ? `${x.path}#${x.chunkIndex}` : null
}
const scoredRefs = (hits: unknown, max = 50): Array<[string, number]> =>
  (Array.isArray(hits) ? hits : []).slice(0, max).flatMap((h) => {
    const id = ref(h)
    const s = (h as { score?: unknown }).score
    return id ? [[id, typeof s === 'number' ? Math.round(s * 1e4) / 1e4 : 0] as [string, number]] : []
  })
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const len = (v: unknown): number => (Array.isArray(v) ? v.length : 0)

/** Drop forbidden field names at any depth and long strings (defence in depth). */
export function scrub(value: unknown, depth = 0): unknown {
  if (depth > 6) return null
  if (typeof value === 'string') return value.length > 600 ? value.slice(0, 600) : value
  if (Array.isArray(value)) return value.map((v) => scrub(v, depth + 1))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) if (!FORBIDDEN_FIELD.test(k)) out[k] = scrub(v, depth + 1)
    return out
  }
  return value
}

function push<N extends TraceEventName>(ctx: Ctx, stage: N, payload: TraceEventPayload<N>): void {
  if (ctx.events.length >= MAX_EVENTS_PER_REQUEST) { ctx.overflow++; return }
  const parsed = TRACE_EVENTS[stage].safeParse(payload)
  if (!parsed.success) { counters.invalid++; return }
  ctx.events.push({ stage, payload: scrub(parsed.data) as Record<string, unknown>, ms: Date.now() - ctx.startedAt })
}

/** Hook stage (lib/rag/qdrant.ts, lib/rag/answer.ts) -> stored event(s). */
function onHook(ctx: Ctx, stage: string, d: TraceData): void {
  switch (stage) {
    case 'retrieve.folderScope':
      ctx.versionMode = num(d.versions) ? 'latest-first' : 'none'
      ctx.scopeInfo = {
        state: typeof d.state === 'string' ? d.state : null, area: typeof d.area === 'string' ? d.area : null,
        strict: d.strict === true, preferred: Array.isArray(d.preferred) ? d.preferred.length : null,
      }
      return
    case 'retrieve.scope':
      return void push(ctx, 'scope', { ...ctx.scopeInfo, scopePaths: Array.isArray(d.paths) ? d.paths.length : null })
    case 'latest.run':
      ctx.versionRuns++
      ctx.versionPaths = Array.isArray(d.paths) ? d.paths.length : null
      return
    case 'retrieve.found':
      return void push(ctx, 'version', { mode: ctx.versionMode, runs: ctx.versionRuns, paths: ctx.versionPaths })
    case 'search.page':
      return void push(ctx, 'search', { limit: num(d.limit) ?? 0, floor: num(d.minScore) ?? 0, scoped: d.scoped === true, candidates: scoredRefs(d.hits) })
    case 'constrained.pool':
      ctx.poolSize = len(d.hits)
      return
    case 'constrained.candidates':
      return void push(ctx, 'filter', { name: 'might-match', removed: Math.max(0, (ctx.poolSize ?? 0) - len(d.hits)), removedIds: [] })
    case 'constrained.filtered': {
      const dropped = Array.isArray(d.dropped) ? d.dropped : []
      return void push(ctx, 'filter', {
        name: 'row-filter', removed: dropped.length,
        removedIds: dropped.slice(0, 20).flatMap((h) => { const id = ref(h); return id ? [{ id, why: String((h as { why?: unknown }).why ?? '') }] : [] }),
      })
    }
    case 'retrieve.inScope':
      return void push(ctx, 'filter', { name: 'scope-check', removed: num(d.dropped) ?? 0, removedIds: [] })
    case 'unconstrained.ordered':
      return void push(ctx, 'rerank', { kind: 'keyword-in-scope', threshold: num(d.minScore), degraded: false, scores: scoredRefs(d.hits) })
    case 'constrained.merged':
      return void push(ctx, 'rerank', { kind: 'row-match', threshold: null, degraded: false, scores: scoredRefs(d.hits) })
    case 'constrained.closest':
      return void push(ctx, 'rerank', { kind: d.hybrid ? 'hybrid-closest' : 'keyword-closest', threshold: null, degraded: true, scores: scoredRefs(d.hits) })
    case 'answer.context': {
      const ids = Array.isArray(d.passageIds) ? (d.passageIds as unknown[]).filter((x): x is string => typeof x === 'string') : []
      const chars = num(d.promptChars) ?? 0
      return void push(ctx, 'context', {
        pointIds: ids.slice(0, 50), shown: num(d.shown) ?? 0, promptChars: chars, truncated: (num(d.shown) ?? 0) < (num(d.passages) ?? 0),
      })
    }
    case 'answer.path':
      return void push(ctx, 'check', { path: String(d.path ?? '') })
    case 'answer.final':
      return void push(ctx, 'guards', { figuresRemoved: len(d.removed), figuresVerified: num(d.verifiedCount) ?? 0 })
    default:
      // Other hook stages (drafts, nnf attempts, ...) carry text or nothing new: not stored.
      return
  }
}

function dispatch(stage: string, data: TraceData): void {
  const ctx = als.getStore()
  if (ctx) onHook(ctx, stage, data)
}

// ── public API for the routes ───────────────────────────────────────────────

export interface RequestTrace {
  /** Run the answer pipeline inside this request's trace. */
  run<T>(fn: () => Promise<T>): Promise<T>
  /** A route-level event (route, generation, answer, shelf). */
  event<N extends TraceEventName>(stage: N, payload: TraceEventPayload<N>): void
  /** Hand the events to the background writer, linked to the query-log row. Never throws, never waits. */
  finish(queryLogId: string | null, organizationId: string): void
}

const NOOP: RequestTrace = { run: (fn) => fn(), event: () => {}, finish: () => {} }

/** Install the sink (once) and start a request's trace. A no-op unless RAG_TRACE=1. */
export function startRequestTrace(opts: { runId?: string | null; store?: TraceStore; enabled?: boolean } = {}): RequestTrace {
  if (!(opts.enabled ?? isTraceEnabled())) return NOOP
  setTraceSink(dispatch)
  counters.requests++
  const ctx: Ctx = {
    startedAt: Date.now(), events: [], poolSize: null, versionRuns: 0, versionMode: 'none', versionPaths: null, overflow: 0,
    scopeInfo: { state: null, area: null, strict: false, preferred: null },
  }
  const runId = opts.runId ?? null
  let finished = false
  return {
    run: (fn) => als.run(ctx, fn),
    event: (stage, payload) => push(ctx, stage, payload),
    finish(queryLogId, organizationId) {
      if (finished) return
      finished = true
      counters.dropped += ctx.overflow
      if (!queryLogId || ctx.events.length === 0) { counters.dropped += ctx.events.length; return }
      if (pending + ctx.events.length > MAX_PENDING_ROWS) { counters.dropped += ctx.events.length; return }
      const rows: TraceRow[] = ctx.events.map((e) => ({ organizationId, queryLogId, runId, stage: e.stage, payload: e.payload, ms: e.ms }))
      pending += rows.length
      const target = opts.store ?? store ?? (store = defaultStore())
      // After the response: the insert runs on its own, its failure is counted.
      setImmediate(() => {
        target.insert(queryLogId, rows)
          .then(() => { counters.written += rows.length })
          .catch((err: unknown) => {
            counters.dropped += rows.length
            counters.failures++
            counters.lastError = { at: new Date().toISOString(), message: err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200) }
            if (counters.failures % 50 === 1) console.error('[rag-trace] write failed', counters.failures, counters.lastError.message.slice(0, 160))
          })
          .finally(() => { pending -= rows.length })
      })
    },
  }
}

function defaultStore(): TraceStore {
  return {
    async insert(queryLogId, rows) {
      // Loaded here: the hooks module must not pull in the database client.
      const [{ prisma }, { queryLogWritten }, { hasTable }] = await Promise.all([import('@/lib/db'), import('./query-log'), import('@/lib/schema-features')])
      if (!(await queryLogWritten(queryLogId))) throw new Error('query-log row was not written; trace rows have nothing to reference')
      // Expand-then-deploy (RT-B-01): counted and logged as a failure, the request is untouched.
      if (!(await hasTable('RagTrace'))) throw new Error('RagTrace table not in this database yet (apply prisma/manual/2026-12-15-rag-trace.sql)')
      await prisma.ragTrace.createMany({ data: rows.map((r) => ({ ...r, payload: r.payload as object })) })
    },
  }
}

/** Test hook: the counters back to zero. */
export function resetTraceSinkHealth(): void {
  Object.assign(counters, { requests: 0, written: 0, dropped: 0, invalid: 0, failures: 0, lastError: null })
}

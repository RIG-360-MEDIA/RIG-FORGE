/**
 * The stored per-stage trace events (plan ST0.08.02). One RagTrace row per
 * event: { stage, payload, ms }. Payloads hold ids, counts, scores and labels
 * only: never question, answer or passage text, never auth headers, cookies,
 * keys or tokens (question text stays in RagQueryLog only).
 */
import { z } from 'zod'

/** A passage reference: "<path>#<chunkIndex>". */
const id = z.string().max(600)
const scored = z.tuple([id, z.number()])

export const TRACE_EVENTS = {
  route: z.object({ route: z.enum(['bylaws_tab', 'chat_docs']), source: z.enum(['bylaws', 'nas']), class: z.string().nullable() }),
  scope: z.object({ state: z.string().nullable(), area: z.string().nullable(), strict: z.boolean(), scopePaths: z.number().int().nullable(), preferred: z.number().int().nullable() }),
  search: z.object({ limit: z.number().int(), floor: z.number(), scoped: z.boolean(), candidates: z.array(scored).max(50) }),
  filter: z.object({ name: z.string(), removed: z.number().int(), removedIds: z.array(z.object({ id, why: z.string() })).max(20) }),
  version: z.object({ mode: z.string(), runs: z.number().int(), paths: z.number().int().nullable() }),
  rerank: z.object({ kind: z.string(), threshold: z.number().nullable(), degraded: z.boolean(), scores: z.array(scored).max(50) }),
  // Prompt size in characters (about 4 per model token).
  context: z.object({ pointIds: z.array(id).max(50), shown: z.number().int(), promptChars: z.number().int(), truncated: z.boolean() }),
  generation: z.object({ provider: z.string().nullable(), model: z.string().nullable(), ms: z.number().int().nullable(), retries: z.number().int().nullable() }),
  check: z.object({ path: z.string() }),
  guards: z.object({ figuresRemoved: z.number().int(), figuresVerified: z.number().int() }),
  answer: z.object({ disposition: z.string(), cited: z.number().int().nullable() }),
  shelf: z.object({ served: z.boolean(), entryId: z.string().nullable(), bypassed: z.boolean() }),
} as const

export type TraceEventName = keyof typeof TRACE_EVENTS
export type TraceEventPayload<N extends TraceEventName> = z.infer<(typeof TRACE_EVENTS)[N]>

/** Events every answered request must have (completeness, TH-05). */
export const REQUIRED_EVENTS: TraceEventName[] = ['route', 'scope', 'search', 'filter', 'version', 'rerank', 'context', 'generation', 'check', 'guards', 'answer', 'shelf']

/** Field names never stored in a payload, at any depth. */
export const FORBIDDEN_FIELD = /authorization|cookie|key|token|secret|password|^text$|^question$|^answer$|^excerpt$/i

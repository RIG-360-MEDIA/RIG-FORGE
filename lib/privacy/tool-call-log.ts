/**
 * What the chat history keeps of a tool call (gap A3, invariant I-3).
 *
 * The full tool result (up to 12,000 characters of a file, search passages,
 * e-mail bodies) used to be stored in AssistantMessage.toolCalls for good, so
 * file text outlived its purpose and sat in Supabase. Now only the tool name,
 * its (masked) arguments, whether it failed, and a short summary of the result
 * (size, count, a hash to match against logs) are stored. Proposals keep their
 * action name so a confirmation can be traced.
 *
 * One thing goes through whole: the answer of the new library in separate
 * fields (`view`). It holds the words of the message it belongs to and nothing
 * more, and is stored only in the exact shape that lib/rag/forge-door/view-shape.ts
 * allows. The numbers of the rules behind it (`args.door`) are kept whole too, in
 * the exact shape of turn-shape.ts: cut short, the next question forgets the town
 * and a change that was known counts as news.
 */
import { createHash } from 'node:crypto'

import { doorTurnFrom } from '@/lib/rag/forge-door/turn-shape'
import { viewFrom } from '@/lib/rag/forge-door/view-shape'

import { maskSensitive } from './sensitive'

interface StoredCall {
  name: string
  args: unknown
  errored: boolean
  result: Record<string, unknown> | null
}

interface Most { depth: number; items: number }
const ANY_CALL: Most = { depth: 4, items: 20 }
const DOOR_TURN: Most = { depth: 6, items: 200 } // the door names 200 changes at most

function maskDeep(value: unknown, most: Most = ANY_CALL, depth = 0): unknown {
  if (depth > most.depth) return '[nested]'
  if (typeof value === 'string') return maskSensitive(value.slice(0, 500)).text
  if (Array.isArray(value)) return value.slice(0, most.items).map((v) => maskDeep(v, most, depth + 1))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 30)) out[k] = maskDeep(v, most, depth + 1)
    return out
  }
  return value
}

function summarise(result: unknown): Record<string, unknown> | null {
  if (result === null || result === undefined) return null
  const json = JSON.stringify(result) ?? ''
  const summary: Record<string, unknown> = {
    chars: json.length,
    sha256: createHash('sha256').update(json).digest('hex').slice(0, 16),
  }
  if (typeof result === 'object' && !Array.isArray(result)) {
    const r = result as Record<string, unknown>
    if (typeof r.proposed === 'boolean') summary.proposed = r.proposed
    if (typeof r.action === 'string') summary.action = r.action
    if (typeof r.error === 'string') summary.error = r.error.slice(0, 200)
    for (const key of ['matches', 'results', 'items', 'passages', 'events', 'messages', 'files']) {
      const v = r[key]
      if (Array.isArray(v)) summary[`${key}Count`] = v.length
      else if (typeof v === 'number') summary[key] = v
    }
    if (typeof r.allMatched === 'boolean') summary.allMatched = r.allMatched
    // A RagQueryLog row id (a reference, not content): feedback on reload (gap G4).
    if (typeof r.queryLogId === 'string' && /^[0-9a-f-]{36}$/i.test(r.queryLogId)) summary.queryLogId = r.queryLogId
    const view = viewFrom([{ result: r }])
    if (view) summary.view = view
  } else if (Array.isArray(result)) {
    summary.count = result.length
  }
  return summary
}

function maskArgs(args: unknown): unknown {
  const masked = maskDeep(args)
  const door = doorTurnFrom([{ args }])
  return door ? { ...(masked as Record<string, unknown>), door: maskDeep(door, DOOR_TURN) } : masked
}

/** Safe-to-store form of the tool calls of one assistant turn. */
export function toolCallsForStorage(calls: unknown): StoredCall[] | undefined {
  if (!Array.isArray(calls) || calls.length === 0) return undefined
  return calls.slice(0, 50).map((c) => {
    const call = (c ?? {}) as { name?: unknown; args?: unknown; result?: unknown; errored?: unknown }
    return {
      name: typeof call.name === 'string' ? call.name : 'unknown',
      args: maskArgs(call.args),
      errored: call.errored === true,
      result: summarise(call.result),
    }
  })
}

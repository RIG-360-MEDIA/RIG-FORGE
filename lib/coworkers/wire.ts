/**
 * What every way of asking has to do: build the question in the service's own form, and read its answer back into ours.
 * Also the thinking of outside models. They give it back locked, and want it again with the next question, letter for
 * letter. It travels in the place where our own models' open thinking travels; only the model that wrote it gets it back.
 */
import { canonicalJson, sha256Hex } from './canonical'
import type { ModelCaller, ModelReply, ModelRow } from './model-door'
import { isRecord } from './words'

export type Ask = Parameters<ModelCaller>[1]
export interface Wire {
  /** The part of the address after the service's own. */
  path: (m: ModelRow) => string
  body: (m: ModelRow, ask: Ask) => unknown
  /** `sent`: the very question, for services whose thinking is tied to it. */
  read: (m: ModelRow, body: unknown, sent: unknown) => ModelReply
}

export interface Sealed {
  /** Service and model. */
  by: string
  parts: unknown[]
  /** Fingerprint of everything that stood before it. */
  mark?: string
  /** Fingerprint of the thinking sent before this one. */
  prev?: string | null
  /** The last words of the question, when they were only meant for that moment and may be gone from the talk now. */
  tail?: string
}
const FIRST = '{"sealed":1,'
/** More than this is not carried along: the talk would be full of it. */
const MOST = 300_000
export const isSealed = (thought: string): boolean => thought.startsWith(FIRST)
export const writer = (m: Pick<ModelRow, 'service' | 'remoteModel'>): string => `${m.service} ${m.remoteModel}`

export function seal(s: Sealed): { thought?: string } {
  if (s.parts.length === 0) return {}
  const text = FIRST + JSON.stringify(s).slice(1)
  return text.length > MOST ? {} : { thought: text }
}
export function unseal(thought: string | undefined, by: string): Sealed | null {
  if (!thought || !isSealed(thought)) return null
  try {
    const v: unknown = JSON.parse(thought)
    return isRecord(v) && v.by === by && Array.isArray(v.parts) ? (v as unknown as Sealed) : null
  } catch {
    return null
  }
}
export const printOf = (value: unknown): string => sha256Hex(canonicalJson(JSON.parse(JSON.stringify(value))))

/** The details of a call as the service wants them: a thing with names, never bare text. */
export function argsAsObject(args: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(args)
    return isRecord(v) ? v : { value: v }
  } catch {
    return { text: args }
  }
}
export const systemOf = (ask: Ask): string => ask.messages.filter((m) => m.role === 'system').map((m) => m.text).join('\n\n')

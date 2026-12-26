/**
 * The shape of an answer in separate fields, as it is sent and stored
 * (./view makes it). On its own so that whoever only stores or reads it
 * (lib/privacy/tool-call-log.ts) needs nothing else of the engine.
 */
import { z } from 'zod'

import { PAGE_ORIGINS } from './reply'

const HERE = z.string().regex(/^\/(?!\/)/) // only pages of this app

const VIEW = z.object({
  status: z.enum(['answered', 'ask', 'not_found', 'no_model', 'pictures']),
  text: z.string(),
  warnings: z.array(z.string()),
  note: z.string(),
  place: z.object({ number: z.number(), name: z.string() }).nullable(),
  /** `number`: the same count as under the finished text. */
  sources: z.array(z.object({
    number: z.number(), origin: z.enum(PAGE_ORIGINS), paper: z.string(), dated: z.string().nullable(), page: z.number().nullable(), clause: z.string().nullable(),
    words: z.array(z.string()), link: HERE,
  })),
  /** Nothing proven was found (not_found, no_model): the pages that come nearest, to look at oneself. */
  closest: z.array(z.object({ origin: z.enum(PAGE_ORIGINS), paper: z.string(), dated: z.string().nullable(), page: z.number().nullable(), link: HERE })).default([]),
  pictures: z.array(z.object({ title: z.string(), name: z.string(), day: z.string(), picture: HERE, file: HERE })),
  files: z.array(z.object({ name: z.string(), dated: z.string().nullable(), link: HERE })),
  /** `kept` false: the lines were shown once and are not in the history. */
  facts: z.array(z.object({ from: z.string(), title: z.string(), total: z.number(), at: z.string(), rows: z.array(z.object({ text: z.string(), link: HERE })), kept: z.boolean() })),
})
export type AnswerView = z.infer<typeof VIEW>

/** The view stored with a message (AssistantMessage.toolCalls), or null: then the finished text is all there is. */
export function viewFrom(toolCalls: unknown): AnswerView | null {
  if (!Array.isArray(toolCalls)) return null
  for (const call of toolCalls as Array<{ result?: { view?: unknown } | null } | null>) {
    const view = VIEW.safeParse(call?.result?.view)
    if (view.success) return view.data
  }
  return null
}

/**
 * What the door sends back, checked at the boundary. Fields the app does not
 * use are dropped; a reply of another shape counts as a failure.
 */
import { z } from 'zod'

/** Where the page picture of a source can be opened. A worked-out figure ("sum") has no page of its own. */
export const PAGE_ORIGINS = ['law', 'office', 'project'] as const
export type PageOrigin = (typeof PAGE_ORIGINS)[number]

const SOURCE = z.object({
  origin: z.string(),
  piece: z.number().int().nullish(),
  paper: z.string(),
  page: z.number().int().nullish(),
  dated: z.string().nullish(),
  clause: z.string().nullish(),
})

const PART = z.object({
  text: z.string(),
  words: z.string(),
  source: SOURCE,
  based_on: z.array(SOURCE).default([]),
})

export const PLACE = z.object({ number: z.number().int(), name: z.string(), not_held: z.string().default('') })

const REPLY = z.object({
  answer: z.number().int().nullish(),
  status: z.enum(['answered', 'ask', 'not_found', 'no_model']),
  text: z.string().min(1),
  warnings: z.array(z.string()).default([]),
  note: z.string().default(''),
  place: PLACE.nullish(),
  parts: z.array(PART).default([]),
  /** false: the library does not hold the state the question is about yet. */
  held: z.boolean().nullish().transform((v) => v !== false),
})

export type DoorSource = z.infer<typeof SOURCE>
export type DoorPlace = z.infer<typeof PLACE>
export type DoorReply = z.infer<typeof REPLY>

export function parseReply(raw: unknown): DoorReply | null {
  const parsed = REPLY.safeParse(raw)
  return parsed.success ? parsed.data : null
}

const TICKET = z.object({ ticket: z.string().min(20).max(64) })
const STATE = z.discriminatedUnion('state', [
  z.object({ state: z.enum(['waiting', 'working']), steps: z.array(z.string()).default([]) }),
  z.object({ state: z.literal('done'), reply: z.unknown() }),
  /** code: a number as on the web, or "broken" when a part of the engine was down. */
  z.object({ state: z.literal('failed'), code: z.union([z.number().int(), z.string()]).default(500) }),
])

export const parseTicket = (raw: unknown): string | null => TICKET.safeParse(raw).data?.ticket ?? null
export const parseState = (raw: unknown): z.infer<typeof STATE> | null => STATE.safeParse(raw).data ?? null

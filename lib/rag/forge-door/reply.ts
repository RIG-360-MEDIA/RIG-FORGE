/**
 * What the door sends back, checked at the boundary. Fields the app does not
 * use are dropped; a reply of another shape counts as a failure.
 */
import { z } from 'zod'

/** Where the page picture of a source can be opened. A worked-out figure ("sum") has no page of its own. */
export const PAGE_ORIGINS = ['law', 'office', 'project'] as const
export type PageOrigin = (typeof PAGE_ORIGINS)[number]

export const SOURCE = z.object({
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

/** A small picture of a photo, a drawing, a model or a film of the office. The original stays on the office drive. */
const PICTURE = z.object({
  picture: z.number().int().positive(),
  name: z.string().min(1),
  folder: z.string().default(''),
  day: z.string().default(''),
  file: z.object({ server: z.string().min(1), path: z.string().startsWith('/') }),
})

/** What the app itself said, asked by the engine with the person's rights. Links are pages of this app only. */
const FACTS = z.object({
  from: z.enum(['projects', 'tasks', 'tickets', 'people', 'payments', 'calendar', 'mail']),
  title: z.string().min(1),
  total: z.number().int().nonnegative(),
  rows: z.array(z.object({ text: z.string(), link: z.string().regex(/^\/dashboard(\/[A-Za-z0-9_-]+)*$/) })).default([]),
  at: z.string(),
})

/** The pieces of rules behind an answer, and what had already changed them then. */
export const RULES = z.object({
  pieces: z.array(z.object({ piece: z.number().int(), paper: z.string(), page: z.number().int().nullish() })),
  changes: z.array(z.number().int()).default([]),
})

const REPLY = z.object({
  answer: z.number().int().nullish(),
  /** pictures: photos or files that were asked for, without a written answer. */
  status: z.enum(['answered', 'ask', 'not_found', 'no_model', 'pictures']),
  text: z.string().min(1),
  warnings: z.array(z.string()).default([]),
  note: z.string().default(''),
  place: PLACE.nullish(),
  parts: z.array(PART).default([]),
  pictures: z.array(PICTURE).default([]),
  facts: z.array(FACTS).default([]),
  rules: RULES.nullish(),
  /** Which library answered. Missing with a reply that holds only app facts. */
  library: z.object({ name: z.string(), states: z.number().int().nonnegative() }).optional(),
  /** With "pictures": files found by their name and the words in them. */
  closest: z.array(SOURCE).default([]),
  /** false: the library does not hold the state the question is about yet. */
  held: z.boolean().nullish().transform((v) => v !== false),
})

export type DoorSource = z.infer<typeof SOURCE>
export type DoorPlace = z.infer<typeof PLACE>
export type DoorPicture = z.infer<typeof PICTURE>
export type DoorFacts = z.infer<typeof FACTS>
export type RulesUsed = z.infer<typeof RULES>

const STATES = z.object({
  library: z.object({ name: z.string(), states: z.number().int().nonnegative() }).optional(),
  states: z.array(z.object({
    name: z.string(),
    papers: z.number().int().nonnegative(),
    score: z.object({ right: z.number().int(), asked: z.number().int(), dangerous: z.number().int(), when: z.string() }).nullable(),
    gaps: z.array(z.string()).default([]),
  })),
})
export type StateRow = z.infer<typeof STATES>['states'][number]
/** Which library it is that holds these states. */
export const parseHolder = (raw: unknown): { name: string; states: number } | undefined => STATES.safeParse(raw).data?.library
export const parseStates = (raw: unknown): StateRow[] | null => STATES.safeParse(raw).data?.states ?? null

const CHANGES = z.object({ changes: z.array(z.object({ for: z.number().int(), piece: z.number().int(), clause: z.string().nullish() })) })
export type Change = z.infer<typeof CHANGES>['changes'][number]
export const parseChanges = (raw: unknown): Change[] | null => CHANGES.safeParse(raw).data?.changes ?? null
export type DoorReply = z.infer<typeof REPLY>

export function parseReply(raw: unknown): DoorReply | null {
  const parsed = REPLY.safeParse(raw)
  return parsed.success ? parsed.data : null
}

const TICKET = z.object({ ticket: z.string().min(20).max(64) })
const STATE = z.discriminatedUnion('state', [
  z.object({ state: z.enum(['waiting', 'working']), steps: z.array(z.string()).default([]), pages: z.array(SOURCE).default([]).catch([]) }),
  z.object({ state: z.literal('done'), reply: z.unknown() }),
  /** code: a number as on the web, or "broken" when a part of the engine was down. */
  z.object({ state: z.literal('failed'), code: z.union([z.number().int(), z.string()]).default(500) }),
])

export const parseTicket = (raw: unknown): string | null => TICKET.safeParse(raw).data?.ticket ?? null
export const parseState = (raw: unknown): z.infer<typeof STATE> | null => STATE.safeParse(raw).data ?? null

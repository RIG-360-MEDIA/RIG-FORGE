/**
 * The door's reply in separate fields, for a screen that lays the answer out
 * itself. The same words, links and order as the finished text of ./format:
 * nothing here is new, it is only not joined into one text.
 */
import { z } from 'zod'

import { proofsOf, titleOf } from './format'
import { fileLink, pageLink, pictureLink } from './pages'
import { PAGE_ORIGINS, type DoorReply } from './reply'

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
  pictures: z.array(z.object({ title: z.string(), name: z.string(), day: z.string(), picture: HERE, file: HERE })),
  files: z.array(z.object({ name: z.string(), dated: z.string().nullable(), link: HERE })),
  /** `kept` false: the lines were shown once and are not in the history. */
  facts: z.array(z.object({ from: z.string(), title: z.string(), total: z.number(), at: z.string(), rows: z.array(z.object({ text: z.string(), link: HERE })), kept: z.boolean() })),
})
export type AnswerView = z.infer<typeof VIEW>

const OWN = ['mail', 'calendar']

function filesOf(reply: DoorReply): AnswerView['files'] {
  if (reply.status !== 'pictures') return []
  const seen = new Set(reply.pictures.map((one) => one.name))
  return reply.closest.flatMap((s) => {
    const origin = PAGE_ORIGINS.find((o) => o === s.origin)
    if (!origin || typeof s.piece !== 'number' || seen.has(s.paper)) return []
    seen.add(s.paper)
    return [{ name: s.paper, dated: s.dated ?? null, link: pageLink({ origin, piece: s.piece, page: s.page }) }]
  })
}

export function viewOf(reply: DoorReply): AnswerView {
  return {
    status: reply.status,
    text: reply.text,
    warnings: [...reply.warnings],
    note: reply.note,
    place: reply.place ? { number: reply.place.number, name: reply.place.name } : null,
    sources: proofsOf(reply).map(({ source, words }, i) => ({
      number: i + 1, origin: source.origin, paper: source.paper, dated: source.dated ?? null, page: source.page ?? null, clause: source.clause ?? null,
      words, link: pageLink(source),
    })),
    pictures: reply.pictures.map((one) => ({ title: titleOf(one), name: one.name, day: one.day, picture: pictureLink(one), file: inAddress(fileLink(one.file)) })),
    files: filesOf(reply),
    facts: reply.facts.map((one) => ({ from: one.from, title: one.title, total: one.total, at: one.at, rows: one.rows.map((row) => ({ text: row.text, link: row.link })), kept: true })),
  }
}

/** Brackets as in the finished text, so both give the same address. */
const inAddress = (address: string): string => address.replace(/\(/g, '%28').replace(/\)/g, '%29')

/** For the history: without the person's own mail and calendar lines. */
export function keptView(view: AnswerView): AnswerView {
  return { ...view, facts: view.facts.map((one) => OWN.includes(one.from) ? { ...one, rows: [], kept: false } : one) }
}

/** The view stored with a message (AssistantMessage.toolCalls), or null: then the finished text is all there is. */
export function viewFrom(toolCalls: unknown): AnswerView | null {
  if (!Array.isArray(toolCalls)) return null
  for (const call of toolCalls as Array<{ result?: { view?: unknown } | null } | null>) {
    const view = VIEW.safeParse(call?.result?.view)
    if (view.success) return view.data
  }
  return null
}

/**
 * The door's reply in separate fields, for a screen that lays the answer out
 * itself. The same words, links and order as the finished text of ./format:
 * nothing here is new, it is only not joined into one text.
 */
import { proofsOf, titleOf } from './format'
import { fileLink, pageLink, pictureLink } from './pages'
import { PAGE_ORIGINS, type DoorReply } from './reply'
import type { AnswerView } from './view-shape'

export { viewFrom, type AnswerView } from './view-shape'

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

function closestOf(reply: DoorReply): AnswerView['closest'] {
  if (reply.status !== 'not_found' && reply.status !== 'no_model') return []
  return reply.closest.flatMap((s) => {
    const origin = PAGE_ORIGINS.find((o) => o === s.origin)
    if (!origin || typeof s.piece !== 'number') return []
    return [{ origin, paper: s.paper, dated: s.dated ?? null, page: s.page ?? null, link: pageLink({ origin, piece: s.piece, page: s.page }) }]
  }).slice(0, 6)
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
    closest: closestOf(reply),
    pictures: reply.pictures.map((one) => ({ title: titleOf(one), name: one.name, day: one.day, picture: pictureLink(one), file: inAddress(fileLink(one.file)) })),
    files: filesOf(reply),
    facts: reply.facts.map((one) => ({ from: one.from, title: one.title, total: one.total, at: one.at, rows: one.rows.map((row) => ({ text: row.text, link: row.link })), kept: true })),
  }
}

/** Brackets as in the finished text, so both give the same address. */
const inAddress = (address: string): string => address.replace(/\(/g, '%28').replace(/\)/g, '%29')

/** For the history: without the person's own mail and calendar lines. */
export function keptView(view: AnswerView): AnswerView {
  const own = view.facts.some((one) => OWN.includes(one.from))
  return { ...view, ...(own ? { text: '' } : {}), facts: view.facts.map((one) => OWN.includes(one.from) ? { ...one, rows: [], kept: false } : one) }
}

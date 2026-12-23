/**
 * The door's reply as one chat message: its text, the warnings, the note, then
 * the pages that prove it. Sentences and figures are never changed. Signs that
 * markdown would eat or turn into something else ("10 * 5 * 2", "~3 m",
 * "<15 m") are only marked, so the person reads exactly what the door said.
 */
import { pageLink } from './pages'
import { PAGE_ORIGINS, type DoorReply, type DoorSource, type PageOrigin } from './reply'

export interface FormatOptions {
  /** markdown: the web chat. plain: WhatsApp, which shows markdown signs as they are. */
  style?: 'markdown' | 'plain'
  /** Address of this app, for whole links in plain text. Without it plain text has no links. */
  site?: string
}

const SOURCES = '\n\n**Sources**\n'

/** Text that reads the same after a markdown reader went over it. */
function literal(text: string): string {
  return text
    .replace(/[\\`*_~[\]<|]/g, '\\$&')
    .replace(/&(?=#?\w+;)/g, '\\&')
    .split('\n')
    .map((line) => line.trim()
      .replace(/^[#>+=-]/, '\\$&') // a heading, a quote, a list or a ruler
      .replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2')) // "3. storey" is no list
    .join('\n')
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()
/** A single new line stays a new line. */
const withBreaks = (text: string): string => text.replace(/([^\n])\n(?=[^\n])/g, '$1  \n')

interface Proof { source: DoorSource & { origin: PageOrigin; piece: number }; words: string[] }

const hasPage = (s: DoorSource): s is Proof['source'] => (PAGE_ORIGINS as readonly string[]).includes(s.origin) && typeof s.piece === 'number'

/** Every page behind the answer once, in the order it is used, with the words taken from it. */
export function proofsOf(reply: DoorReply): Proof[] {
  const proofs = new Map<string, Proof>()
  const add = (source: DoorSource, words: string): void => {
    if (!hasPage(source)) return
    const id = `${source.origin}:${source.piece}:${source.page ?? ''}`
    const before = proofs.get(id)?.words ?? []
    proofs.set(id, { source: proofs.get(id)?.source ?? source, words: words && !before.includes(words) ? [...before, words] : before })
  }
  for (const part of reply.parts) {
    add(part.source, oneLine(part.words))
    for (const page of part.based_on) add(page, '') // a worked-out figure: the pages its numbers come from
  }
  return [...proofs.values()]
}

const nameOf = (s: DoorSource): string => oneLine(`${s.paper}${s.dated ? ` (${s.dated})` : ''}${s.page ? `, page ${s.page}` : ''}`)

function markdownSources(proofs: Proof[]): string {
  if (proofs.length === 0) return ''
  return SOURCES + proofs.map(({ source, words }, i) => [
    `- [${i + 1}] [${literal(nameOf(source))}](${pageLink(source)})${source.clause ? ` — clause ${literal(oneLine(source.clause))}` : ''}`,
    ...words.flatMap((w) => ['', `  > ${literal(w)}`]),
  ].join('\n')).join('\n')
}

function plainSources(proofs: Proof[], site: string): string {
  if (proofs.length === 0) return ''
  return '\n\nSources:\n' + proofs.map(({ source }, i) =>
    `${i + 1}. ${nameOf(source)}${source.clause ? `, clause ${oneLine(source.clause)}` : ''}${site ? `\n${site}${pageLink(source)}` : ''}`).join('\n')
}

export function formatReply(reply: DoorReply, options: FormatOptions = {}): string {
  const plain = options.style === 'plain'
  const text = (t: string): string => plain ? t : withBreaks(literal(t))
  const proofs = proofsOf(reply)
  const blocks = [text(reply.text), reply.warnings.map((w) => `- ${text(oneLine(w))}`).join('\n'), text(reply.note)]
  return blocks.filter((b) => b.trim()).join('\n\n') + (plain ? plainSources(proofs, (options.site ?? '').replace(/\/+$/, '')) : markdownSources(proofs))
}

/** An earlier answer as it was said: no list of sources, no marks. For the talk that is sent along. */
export function plainAnswer(content: string): string {
  return (content.split(/\n\n(?:\*\*Sources\*\*|Sources:)\n/)[0] ?? '')
    .replace(/ {2}\n/g, '\n')
    .replace(/\\([\\`*_~[\]<|&#>+=\-.)])/g, '$1')
    .trim()
}

/**
 * The door's reply as one chat message: its text, the warnings, the note, then
 * the pages that prove it. Sentences and figures are never changed. Signs that
 * markdown would eat or turn into something else ("10 * 5 * 2", "~3 m",
 * "<15 m") are only marked, so the person reads exactly what the door said.
 */
import { fileLink, pageLink, pictureLink } from './pages'
import { PAGE_ORIGINS, type DoorFacts, type DoorPicture, type DoorReply, type DoorSource, type PageOrigin } from './reply'

export interface FormatOptions {
  /** markdown: the web chat. plain: WhatsApp, which shows markdown signs as they are. */
  style?: 'markdown' | 'plain'
  /** Address of this app, for whole links in plain text. Without it plain text has no links. */
  site?: string
  /** For the stored history: the person's own mail and calendar lines are left out. */
  keep?: boolean
}

const SOURCES = '\n\n**Sources**\n'
/** Heads what the app said. Text after it holds names and titles people typed. */
export const APP_HEAD = 'In Forge now'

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

/** Brackets in a file name must not end the link early. */
const inLink = (address: string): string => address.replace(/\(/g, '%28').replace(/\)/g, '%29')
const PHOTO = /\.(?:jpe?g|jfif|png|heic|heif|tiff?|bmp|webp|nef|cr2|arw|dng)$/i
/** Photos are called IMG_0042; their folder says more. A drawing or a film is known by its name. */
export const titleOf = (one: DoorPicture): string => oneLine(`${PHOTO.test(one.name) && one.folder ? one.folder.split(' / ').slice(-2).join(' / ') : one.name}${one.day ? ` (${one.day})` : ''}`)

function picturesOf(reply: DoorReply, plain: boolean, site: string): string {
  if (plain) return reply.pictures.map((one) => `- ${titleOf(one)}${site ? `\n${site}${inLink(fileLink(one.file))}` : ''}`).join('\n')
  return reply.pictures.map((one) => {
    const [title, file] = [literal(titleOf(one)), inLink(fileLink(one.file))]
    return `[![${title}](${pictureLink(one)})](${file})\n\n[${title}](${file})`
  }).join('\n\n')
}

/** Files that were found by their words and have no picture in the reply, each once. */
function filesOf(reply: DoorReply, plain: boolean, site: string): string {
  if (reply.status !== 'pictures') return ''
  const seen = new Set(reply.pictures.map((one) => one.name))
  return reply.closest.filter(hasPage).filter((s) => !seen.has(s.paper) && Boolean(seen.add(s.paper))).map((s) => {
    const name = oneLine(`${s.paper}${s.dated ? ` (${s.dated})` : ''}`)
    return plain ? `- ${name}${site ? `\n${site}${pageLink(s)}` : ''}` : `- [${literal(name)}](${pageLink(s)})`
  }).join('\n')
}

const WHEN = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata' })

const NOT_KEPT = '(your own items are not kept in the chat history)'

function factsOf(all: readonly DoorFacts[], plain: boolean, site: string, keep: boolean): string {
  if (all.length === 0) return ''
  const blocks = all.map((one) => {
    const own = keep && (one.from === 'mail' || one.from === 'calendar')
    const rows = own ? [NOT_KEPT] : one.rows.map((row) => plain
      ? `- ${oneLine(row.text)}${site ? `\n${site}${row.link}` : ''}`
      : `- [${literal(oneLine(row.text))}](${row.link})`)
    const more = !own && one.total > one.rows.length && one.rows.length > 0 ? `and ${one.total - one.rows.length} more` : ''
    const at = new Date(one.at)
    const from = `From Forge ${one.from}${Number.isNaN(at.getTime()) ? '' : `, ${WHEN.format(at)}`}.`
    return [plain ? oneLine(one.title) : literal(oneLine(one.title)), rows.join('\n'), more, from].filter(Boolean).join(plain ? '\n' : '\n\n')
  })
  return [plain ? `${APP_HEAD}:` : `**${APP_HEAD}**`, ...blocks].join('\n\n')
}

export function formatReply(reply: DoorReply, options: FormatOptions = {}): string {
  const plain = options.style === 'plain'
  const text = (t: string): string => plain ? t : withBreaks(literal(t))
  const site = (options.site ?? '').replace(/\/+$/, '')
  const proofs = proofsOf(reply)
  const blocks = [text(reply.text), factsOf(reply.facts, plain, site, options.keep === true), picturesOf(reply, plain, site), filesOf(reply, plain, site), reply.warnings.map((w) => `- ${text(oneLine(w))}`).join('\n'), text(reply.note)]
  return blocks.filter((b) => b.trim()).join('\n\n') + (plain ? plainSources(proofs, site) : markdownSources(proofs))
}

/** An earlier answer as it was said: no list of sources, no marks. For the talk that is sent along. */
export function plainAnswer(content: string): string {
  return (content.split(/\n\n(?:\*\*Sources\*\*|Sources:)\n|\n\n(?:\*\*In Forge now\*\*|In Forge now:)\n/)[0] ?? '')
    .replace(/ {2}\n/g, '\n')
    .replace(/\\([\\`*_~[\]<|&#>+=\-.)])/g, '$1')
    .trim()
}

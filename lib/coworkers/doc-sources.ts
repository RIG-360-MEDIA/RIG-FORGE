/**
 * Sources of a made file (B7). Whoever gets the file does not see the talk, so marks like [P1] say nothing to them. The
 * program puts the list at the end itself, from what was really read; the coworker never has to copy an address.
 */
import type { CoworkerDb } from './db'
import { rootJob } from './files'
import { namedPages, pageLines } from './kept'
import type { Block } from './office'
import type { ToolContext } from './tools'

export interface Sources { lines: Array<{ page: string; about: string; address: string }>; faults: string[] }
const NONE: Sources = { lines: [], faults: [] }
const HEADING = /^\s*(?:\d+[.)]?\s*)?(?:list of )?(?:sources?|references?|bibliography|स्रोत|संदर्भ)(?:\s+(?:used|list))?\s*:?\s*$/i

/** The pages named in these words. A name that no page of the job has goes back as a fault. */
export async function sourcesOf(db: CoworkerDb, ctx: ToolContext, words: readonly string[]): Promise<Sources> {
  const named = namedPages(words.join('\n'))
  if (named.length === 0) return NONE
  return db.tx(async (q) => {
    const root = await rootJob(q, ctx.orgId, ctx.jobId)
    const lines = root ? await pageLines(q, ctx.orgId, root, named) : null
    if (!lines) return NONE
    const known = new Set(lines.map((l) => l.page))
    const unknown = named.map((n) => `P${n}`).filter((p) => !known.has(p))
    return { lines, faults: unknown.length > 0 ? [`${unknown.map((p) => `[${p}]`).join(', ')}: no page with this name was read in this job. Take it out or name the right one`] : [] }
  })
}

const wordsOf = (b: Block): string[] => ('text' in b ? [b.text] : 'items' in b ? b.items : 'rows' in b ? b.rows.flat() : 'caption' in b ? [b.caption] : [])
export const blockWords = (blocks: readonly Block[]): string[] => blocks.flatMap(wordsOf)

/** What follows a heading "Sources" the coworker wrote itself, or null. */
function ownList(blocks: readonly Block[]): string | null {
  const at = blocks.findLastIndex((b) => (b.kind === 'heading' || b.kind === 'text') && HEADING.test(b.text))
  return at < 0 ? null : blockWords(blocks.slice(at + 1)).join('\n')
}
const TWICE = 'the file has a list of sources of its own that does not give every address, so Forge put the right list below it. Take yours out'

/** The blocks with the list at the end. One that is there already and names every address stays alone. */
export function withSourceList(blocks: readonly Block[], found: Sources, pdf = false): { blocks: Block[]; faults: string[] } {
  // The font of our PDFs holds English and Hindi. The title of a page in another script must not stop the file.
  const s = pdf ? { ...found, lines: found.lines.map((l) => ({ ...l, about: l.about.replace(/[^\u0020-\u024F\u0900-\u097F]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[\s,]+/, '') })) } : found
  if (s.lines.length === 0) return { blocks: [...blocks], faults: s.faults }
  const own = ownList(blocks)
  if (own !== null && s.lines.every((l) => own.includes(l.address))) return { blocks: [...blocks], faults: s.faults }
  return {
    blocks: [...blocks, { kind: 'heading', level: 2, text: 'Sources' }, { kind: 'list', numbered: false, items: s.lines.map((l) => `[${l.page}] ${l.about} ${l.address}`) }],
    faults: [...s.faults, ...(own !== null ? [TWICE] : [])],
  }
}

interface SlideLike { title: string; points: string[]; table: string[][] | null; notes: string }
const ON_A_SLIDE = 6
/** Slides get a slide of their own at the end, or some. */
export function withSourceSlides<S extends SlideLike>(slides: readonly S[], s: Sources, plain: (x: SlideLike) => S): S[] {
  if (s.lines.length === 0 || slides.some((x) => HEADING.test(x.title) && s.lines.every((l) => [...x.points, ...(x.table ?? []).flat()].join('\n').includes(l.address)))) return [...slides]
  const out = [...slides]
  for (let i = 0; i < s.lines.length; i += ON_A_SLIDE) out.push(plain({ title: 'Sources', points: s.lines.slice(i, i + ON_A_SLIDE).map((l) => `[${l.page}] ${l.about} ${l.address}`), table: null, notes: '' }))
  return out
}

/** A sheet of its own, unless one with that name is there. */
export function sourceSheet(names: readonly string[], s: Sources): { name: string; rows: string[][] } | null {
  if (s.lines.length === 0) return null
  const taken = new Set(names.map((n) => n.toLowerCase()))
  const name = ['Sources', 'Sources of Forge', 'Sources (P)'].find((n) => !taken.has(n.toLowerCase()))
  return name ? { name, rows: [['Mark', 'Page', 'Address'], ...s.lines.map((l) => [l.page, l.about, l.address])] } : null
}

/** For a file that is changed and not made: its order is somebody else's, so the coworker places the lines. */
export const sourceHints = (s: Sources): string[] => [...s.faults, ...s.lines.map((l) => `the new words name [${l.page}], which nobody outside this job knows. Write the source into the file too: ${l.about} ${l.address}`)]

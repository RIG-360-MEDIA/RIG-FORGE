/** What the program wrote under an answer, taken apart, so the page can show it better than as one long text. Text from outside stays text. */
export interface Source { no: number; /** Title, or the whole line when it has no address. */ words: string; address: string | null; /** When it was read, or that it no longer opens. */ note: string }
export interface AnswerParts { text: string; sources: Source[]; unsure: string[]; differ: Array<{ name: string; values: string[] }>; unread: string[]; unreadSo: string | null; warning: string | null }

const HEAD = { sources: 'Sources', unsure: 'Please read this yourself. Forge is not sure that these say the same:', differ: 'Different values came back:', unread: 'Still open, not read:' } as const
type Kind = keyof typeof HEAD
const LAST_LOOK = 'A last look at this work named something that was not put right'
const kindOf = (block: string): Kind | null => (Object.keys(HEAD) as Kind[]).find((k) => block.startsWith(`${HEAD[k]}\n- `)) ?? null
const linesOf = (block: string): string[] => block.split('\n').slice(1).filter((l) => l.startsWith('- ')).map((l) => l.slice(2))

function source(line: string): Source | null {
  const m = /^P(\d{1,4}): ([^]*)$/.exec(line)
  if (!m) return null
  const a = /^(?:([^]*), )?(https?:\/\/\S+) \(([^()]*)\)$/.exec(m[2]!)
  return a ? { no: Number(m[1]), words: a[1] ?? '', address: a[2]!, note: a[3]! } : { no: Number(m[1]), words: m[2]!, address: null, note: '' }
}
const differs = (line: string): { name: string; values: string[] } => { const i = line.indexOf(': '); return { name: i < 0 ? '' : line.slice(0, i), values: line.slice(i < 0 ? 0 : i + 2).split(' | ') } }

/** Only the last block of each kind is the program's; the same words written before it stay as the coworker's text. */
export function answerParts(answer: string): AnswerParts {
  const blocks = answer.split(/\n{2,}/)
  const at = Object.fromEntries((Object.keys(HEAD) as Kind[]).map((k) => [k, blocks.findLastIndex((b) => kindOf(b) === k)])) as Record<Kind, number>
  const look = blocks.findLastIndex((b, i) => i > 0 && b.startsWith(LAST_LOOK))
  const taken = new Set([...Object.values(at), look].filter((i) => i >= 0))
  const of = (k: Kind): string[] => (at[k] < 0 ? [] : linesOf(blocks[at[k]]!))
  const sources = of('sources').map(source).filter((s) => s !== null)
  // Lines it cannot read stay where they were: nothing may get lost.
  if (sources.length !== of('sources').length) return { text: answer, sources: [], unsure: [], differ: [], unread: [], unreadSo: null, warning: null }
  return {
    text: blocks.filter((_, i) => !taken.has(i)).join('\n\n').trim(), sources, unsure: of('unsure'), differ: of('differ').map(differs), unread: of('unread'),
    unreadSo: at.unread < 0 ? null : blocks[at.unread]!.split('\n').slice(1).filter((l) => !l.startsWith('- ')).join(' ') || null, warning: look < 0 ? null : blocks[look]!,
  }
}

/** The text cut at its marks: "[P1, P3]" becomes the numbers 1 and 3. Only marks that have a line below lead there. */
export function withMarks(text: string, known: readonly number[]): Array<{ text: string } | { marks: number[] }> {
  const out: Array<{ text: string } | { marks: number[] }> = []
  let from = 0
  for (const m of text.matchAll(/\[\s*(p\d{1,4}(?:\s*[,;&]\s*p\d{1,4})*)\s*\]/gi)) {
    const marks = m[1]!.match(/\d+/g)!.map(Number)
    if (!marks.every((n) => known.includes(n))) continue
    out.push({ text: text.slice(from, m.index) }, { marks })
    from = m.index + m[0].length
  }
  return [...out, { text: text.slice(from) }].filter((p) => 'marks' in p || p.text !== '')
}

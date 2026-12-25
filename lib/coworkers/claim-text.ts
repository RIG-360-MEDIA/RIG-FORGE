/**
 * The sentences of an answer, each with what is needed to read it right: the line it stands under, and whether it is part
 * of a letter the answer holds. What is quoted is covered up, because the words in it are not the coworker's own doing.
 */
export interface Sentence {
  text: string
  /** The same length as `text`, with what is quoted covered up. */
  mask: string
  /** The heading or opening line above it, when it is one of a list. */
  under?: string
  /** In a letter or mail that is written out in the answer. */
  letter?: true
}

export const FILE_NAME = String.raw`[^\s"“”'(),;:/\\]+\.(?:txt|docx?|xlsx?|pdf|pptx?|csv|dwg|dxf|rvt|ifc|skp|zip|jpe?g|png|md|rtf|odt|ods)\b`
const MOST_CHARS = 1000

const LETTER_BEGINS = /^(?:dear\b|respected\b|to whom\b|(?:subject|sub|re)\s*[:-]|to,?\s*$|priya\b|ad[ae]r?niya\b|प्रिय|आदरणीय|माननीय|महोदय|सेवा में|विषय\s*[:-])/i
const LETTER_ENDS = /^(?:(?:warm |best |kind |with |thanks (?:and|&) )*regards\b|yours\b|sincerely\b|faithfully\b|thanking you\b|dhanyav|bhavdiya\b|भवदीय|सादर|धन्यवाद|आपका(?!\p{M}|\p{L}))/iu

/** Marks of a list, a heading or a tick in front of a line. A number that counts something stays. */
const FRONT = /^\s*(?:#{1,6}\s+|[-*•–—·]\s+|\d{1,2}[.)]\s+|\[[xX✓✔]\]\s*|[^\p{L}\p{N}\p{M}\s"“'([]+\s*)*/u
const NOT_TICKED = /^\s*[-*•]?\s*\[\s?\]/
const IN_LIST = /^\s*(?:[-*•–·]|\d{1,2}[.)]|[✅✔☑✓➤→])\s*/u
const MARKS = /\*+|`+|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu

const NAMED_FILE = new RegExp(`${FILE_NAME}.$`, 'iu')
/** A file name in quotes stays readable as a file name: it is the thing that was made, not something said. */
const cover = (q: string): string => {
  const ext = NAMED_FILE.test(q) ? /\.\w{2,4}(?=.$)/u.exec(q)?.[0] : undefined
  return ext ? ` ${'x'.repeat(q.length - ext.length - 2)}${ext} ` : '·'.repeat(q.length)
}
const covered = (s: string): string => s.replace(/"[^"\n]{1,400}"|“[^”\n]{1,400}”|«[^»\n]{1,400}»|(?<=^|[\s(])'[^'\n]{2,200}'(?=$|[\s).,;:!?])/g, cover)

/** A full stop after "Mr" or "Rs" ends nothing. */
const ENDS = /(?<=[.!?।])(?<!\b(?:Mr|Ms|Mrs|Dr|Rs|No|St|Er|Ar|Sr|Jr|Shri|Smt|Prof|M\/s|vs|approx|Fig|e\.g|i\.e)\.)\s+/gi

function pieces(text: string): Array<{ text: string; mask: string }> {
  const mask = covered(text)
  const cuts = [...mask.matchAll(ENDS)].map((m) => ({ to: m.index, next: m.index + m[0].length }))
  const from = [0, ...cuts.map((c) => c.next)]
  const to = [...cuts.map((c) => c.to), mask.length]
  return from.map((a, i) => ({ text: text.slice(a, to[i]).slice(0, MOST_CHARS), mask: mask.slice(a, to[i]).slice(0, MOST_CHARS) })).filter((p) => p.text.trim() !== '')
}

export function sentencesOf(answer: string): Sentence[] {
  let out: Sentence[] = []
  let code = false
  let under: string | undefined
  /** A heading holds for all below it, not only for a list. */
  let head: string | undefined
  /** Where the letter began, and whether the coworker had said something of its own before it. */
  let letter: { from: number; after: boolean } | null = null
  // A gap of 50,000 spaces took seconds: some rules below begin anew at every one of them.
  const lines = answer.replace(/[^\S\n]{40,}/g, ' '.repeat(40)).split('\n')
  for (const [i, raw] of lines.entries()) {
    if (/^\s*(?:```|~~~)/.test(raw)) { code = !code; continue }
    // Code, quoted lines, tables and boxes nobody ticked say nothing about what the coworker did.
    if (code || /^\s*(?:>|\|)/.test(raw) || NOT_TICKED.test(raw)) continue
    const line = raw.replace(MARKS, '').replace(FRONT, '').trim()
    if (line === '') continue
    if (!letter && LETTER_BEGINS.test(line)) letter = { from: out.length, after: out.length > 0 }
    else if (letter && LETTER_ENDS.test(line)) {
      // A letter with a beginning and an end, after words of its own: a draft for the person to read.
      if (letter.after) out = out.slice(0, letter.from)
      letter = null
      continue
    }
    const listed = IN_LIST.test(raw)
    const heading = /^\s*(?:#{1,6}\s|\*\*[^*]+\*\*:?\s*$)/.test(raw)
    const opens = heading || /[:：]$/.test(line)
    if (!listed) under = heading ? undefined : head
    // "I have sent it to:" and the names below belong together.
    const whole = opens && !listed ? withList(line, lines.slice(i + 1)) : line
    const inLetter = letter !== null
    out = [...out, ...pieces(whole).map((p): Sentence => ({ ...p, ...(under ? { under } : {}), ...(inLetter ? { letter: true as const } : {}) }))]
    if (heading) head = line
    if (opens) under = line
  }
  return out
}

function withList(line: string, next: readonly string[]): string {
  if (!/\b(?:to|for|with|ko)\s*[:：]$/i.test(line)) return line
  const end = next.findIndex((raw) => !IN_LIST.test(raw))
  const rows = next.slice(0, Math.min(end < 0 ? next.length : end, 30)).map((raw) => raw.replace(MARKS, '').replace(FRONT, '').replace(/[.;,]\s*$/, '').trim().slice(0, 80)).filter(Boolean)
  return rows.length === 0 ? line : `${line.replace(/\s*[:：]$/, '')} ${rows.length === 1 ? rows[0]! : `${rows.slice(0, -1).join(', ')} and ${rows.at(-1)!}`}`
}

const SOURCE_ABOVE = /\b(?:mails?|e-?mails?|letters?|report|minutes|register|tender|document|file|page|notice|chat|thread|website|record)\b[^:]{0,40}\b(?:says?|said|shows?|tells?|holds?)\b|\b(?:from|in|according to|summary of|status (?:of|in|from)|as per) (?:the |this |his |her |their )?(?:[\w-]+ )?(?:mails?|e-?mails?|letters?|report|minutes|register|tender|document|file|page|notice|chat|thread|website|drawings?|project)\b|\b(?:what|found|says|said|writes|wrote|facts|history|timeline|background)\b|(?:में लिखा|के अनुसार|के मुताबिक|mein likha|me likha|ke anusa?ar|ke mutabik)/i
const NOT_YET_ABOVE = /\b(?:not (?:yet )?(?:done|sent|finished)|still (?:open|to)|pending|next steps?|to do|to-do|remaining|missing|suggest\w*|draft|options?|you (?:can|could|may)|baaki|baki)\b|बाकी|बाक़ी/i
const OWN_ABOVE = /\b(?:I|we)\b|\b(?:done|finished|completed)\b|\b(?:maine|kiya)\b|किया|मैंने/i
/** What the line above makes of it: told of somebody else or still to do (`other`), its own list of things done (`own`), or nothing certain (`plain`). */
export const above = (s: Sentence): 'other' | 'own' | 'plain' | null => (s.under === undefined ? null : NOT_YET_ABOVE.test(s.under) ? 'other' : OWN_ABOVE.test(s.under) ? 'own' : SOURCE_ABOVE.test(s.under) ? 'other' : 'plain')
/** One spelling for what is written in several ways: no dot under a letter, one sign for the nasal sound. */
export const plainHindi = (s: string): string => s.normalize('NFC').replace(/\u093C/g, '').replace(/\u0901/g, '\u0902')

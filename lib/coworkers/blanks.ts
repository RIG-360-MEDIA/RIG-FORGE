/**
 * Blanks in a way of working: "Write the letter to {client} about {delay}". They are checked when a skill is saved, and a
 * small form fills them when a job starts. The words of one client never stand in the skill itself.
 */
export const MAX_BLANKS = 8
export const MAX_VALUE = 300
const BLANK = /\{([\p{L}\p{N}][\p{L}\p{M}\p{N} _/-]{0,38})\}/gu
const keyOf = (name: string): string => name.normalize('NFC').replace(/[\s_]+/g, ' ').trim().toLowerCase()

/** Each blank once, in the order of the text. */
export function blanksIn(text: string): string[] {
  return [...new Set([...text.matchAll(BLANK)].map((m) => keyOf(m[1]!)))]
}

export type BlankFault = 'too-many-blanks' | 'broken-blank'
/** A lone bracket, a bracket in a bracket, or a name nobody can fill in. */
export function blankFault(text: string): BlankFault | null {
  if (/[{}]/.test(text.replace(BLANK, ''))) return 'broken-blank'
  return blanksIn(text).length > MAX_BLANKS ? 'too-many-blanks' : null
}

/** `missing`: blanks nobody filled. What was filled in is taken word for word, also when it looks like a blank itself. */
export function fillBlanks(text: string, values: Readonly<Record<string, string>>): { text: string; missing: string[] } {
  const given = new Map(Object.entries(values).map(([k, v]) => [keyOf(k), v.replace(/\s+/g, ' ').trim().slice(0, MAX_VALUE)] as const).filter(([, v]) => v !== ''))
  return { text: text.replace(BLANK, (whole, name: string) => given.get(keyOf(name)) ?? whole), missing: blanksIn(text).filter((b) => !given.has(b)) }
}

/** Numbered marks on a file: where, and what is wrong there. All of them go to the coworker as one message. */
export const MOST_MARKS = 24
/** 24 of these and their places fit in one message. */
export const MOST_NOTE = 200

export type Place = { kind: 'line'; line: number; begins: string } | { kind: 'cell'; sheet: string; x: number; y: number; now: string } | { kind: 'spot'; x: number; y: number } | { kind: 'whole' }
export interface Mark { id: number; at: Place; note: string }

const FEW = 5
const SHORT = 36
/**
 * A few words, only to find the place again. The message counts as the person's own words, so what stands in the file
 * must not speak through it: addresses, links, long numbers and long passages stay out.
 */
export function fewWords(text: string): string {
  const all = text.replace(/["“”\p{Cc}\p{Cf}]/gu, ' ').trim().split(/\s+/)
  const safe = all.slice(0, FEW).map((x) => (/[@/\\]|www\.|\.[a-z]{2,}/i.test(x) || x.replace(/\D/g, '').length > 6 ? '…' : x)).join(' ')
  const cut = [...safe].slice(0, SHORT).join('')
  return cut.length < safe.length || all.length > FEW ? `${cut} …` : cut
}

export const columnName = (x: number): string => (x < 26 ? '' : columnName(Math.floor(x / 26) - 1)) + String.fromCharCode(65 + (x % 26))
const third = (n: number, names: readonly [string, string, string]): string => names[n < 33.4 ? 0 : n < 66.7 ? 1 : 2]
const corner = (x: number, y: number): string => { const [a, b] = [third(y, ['top', 'middle', 'bottom']), third(x, ['left', 'middle', 'right'])]; return a === b ? 'middle' : `${a} ${b}` }

export function placeWords(p: Place): string {
  if (p.kind === 'line') return `Line ${p.line}, “${fewWords(p.begins)}”`
  if (p.kind === 'cell') return `${p.sheet ? `Sheet ${fewWords(p.sheet)}, ` : ''}${columnName(p.x)}${p.y + 1}${p.now.trim() ? `, now “${fewWords(p.now)}”` : ', now empty'}`
  if (p.kind === 'spot') return `On the picture, ${corner(p.x, p.y)} (${Math.round(p.x)}% from the left, ${Math.round(p.y)}% from the top)`
  return 'The whole file'
}

export const written = (marks: readonly Mark[]): Mark[] => marks.filter((m) => m.note.trim() !== '')

/** `made`: a coworker made this file, so it is to be corrected. `twin`: another file here has the same name, so its number is said too, as coworkers know it. */
export function roundOf(file: { no: number | null; name: string }, made: boolean, twin: boolean, marks: readonly Mark[]): string {
  const name = file.name.replace(/[\p{Cc}\p{Cf}]/gu, ' ')
  return [
    `${made ? 'Corrections to' : 'Notes on'} ${name}${twin && file.no !== null ? ` (f${file.no})` : ''}:`,
    ...written(marks).map((m, i) => `${i + 1}. ${placeWords(m.at)}: ${m.note.replace(/\s+/g, ' ').trim()}`),
    ...(made ? ['Change only this. Keep the rest as it is.'] : []),
  ].join('\n')
}

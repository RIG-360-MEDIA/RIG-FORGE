import type { How, Part } from '@/lib/coworkers/memory-typed'

/** Which of the words in the box the person wrote. A pasted mail or a line Forge put there is nobody's wish. */
export const whole = (text: string, how: How): Part[] => (text === '' ? [] : [{ from: 0, to: text.length, how }])
/** For lines Forge itself wrote, such as the words behind a button. */
export const notTyped = (text: string): { parts: Part[] } => ({ parts: whole(text, 'link') })

const joined = (parts: readonly Part[]): Part[] => parts.filter((p) => p.to > p.from).reduce<Part[]>((all, p) => {
  const last = all[all.length - 1]
  return last && last.how === p.how && last.to === p.from ? [...all.slice(0, -1), { ...last, to: p.to }] : [...all, p]
}, [])
const cut = (parts: readonly Part[], from: number, to: number): Part[] => parts.map((p) => ({ ...p, from: Math.max(p.from, from), to: Math.min(p.to, to) })).filter((p) => p.to > p.from)

/** After a change of the box: what stayed keeps its mark, what came in gets the new one. `caret`: where the cursor stands now, which is the end of what came in. */
export function changed(parts: readonly Part[], before: string, after: string, how: How, caret: number | null = null): Part[] {
  const most = Math.min(before.length, after.length)
  const rest = caret === null ? 0 : after.length - caret
  const known = rest > 0 && rest <= most && before.endsWith(after.slice(after.length - rest)) ? rest : 0
  let head = 0
  while (head < most - known && before[head] === after[head]) head++
  let tail = known
  while (tail < most - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  const move = after.length - before.length
  return joined([...cut(parts, 0, head), { from: head, to: after.length - tail, how }, ...cut(parts, before.length - tail, before.length).map((p) => ({ ...p, from: p.from + move, to: p.to + move }))])
}

/** The same marks for the words as they are sent, without the empty space around them. Too many of them say nothing: then all of it counts as pasted. */
export function forSending(parts: readonly Part[], text: string): Part[] {
  const [start, end] = [text.length - text.trimStart().length, text.trimEnd().length]
  const fit = cut(parts, start, end).map((p) => ({ ...p, from: p.from - start, to: p.to - start }))
  return fit.length > 200 ? whole(text.trim(), 'pasted') : fit
}

const NOT_KEYS = ['insertFromPaste', 'insertFromPasteAsQuotation', 'insertFromDrop', 'insertFromYank', 'historyUndo', 'historyRedo']
/** What the browser says about a change. Bringing something back may bring back a paste, so that counts as one. */
export const howOf = (inputType: unknown): How => (typeof inputType === 'string' && NOT_KEYS.includes(inputType) ? 'pasted' : 'typed')

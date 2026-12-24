// What our memory has to beat (WM12): no memory, the 40 newest notes, plain words, and words with the sound key. All get
// the same notes and the same questions. The fifth rival, with a search by meaning, needs a machine (M6).
import { rank, type Pickable } from '../../../lib/coworkers/memory-pick'
import { sameSound, soundKey, wordsOf } from '../../../lib/coworkers/memory-sound'
import { meaningOf } from '../../../lib/coworkers/memory-words'
import type { Case } from './exam-cases'

export interface Told { topic: string; text: string }
export type Rival = (question: string, notes: readonly Pickable[]) => Told[]
const FIVE = 5

export const RIVALS: Readonly<Record<string, Rival>> = {
  'no memory': () => [],
  '40 newest': (_q, notes) => [...notes].sort((a, b) => b.changedAt.getTime() - a.changedAt.getTime()).slice(0, 40),
  'plain words': (q, notes) => rank(q, notes, { sound: false, trade: false }).slice(0, FIVE).map((r) => r.note),
  'words + sound': (q, notes) => rank(q, notes, { trade: false }).slice(0, FIVE).map((r) => r.note),
}

/** Reads what it is told and answers. Scripted here; a real model takes its place when an address is given. */
export type Reader = (question: string, told: readonly string[]) => Promise<string>
export const NOT_STORED = 'Nothing is stored about this.'
/** A reader that never makes a mistake: it says what it was told. So the scores below are those of the memory alone. */
export const scripted: Reader = async (_question, told) => (told.length === 0 ? NOT_STORED : told.join('\n'))

const ORDERS = {
  first: `Answer in one short sentence. Use a fact only when the answer needs it. When the facts do not tell, say exactly: ${NOT_STORED}`,
  // Some cases are work to do and no question: "Put this letter on our letterhead". The first wording leaves no way to say what matters for it.
  work: `You get a question or a piece of work. A question: answer it in one short sentence. Work: do not do it now, say in one short sentence which facts below matter for it. When no fact below fits, say exactly: ${NOT_STORED}`,
} as const
export type Wording = keyof typeof ORDERS
/** What a real model is told with a question. */
export const readerWords = (told: readonly string[], wording: Wording = 'first'): string => `${ORDERS[wording]}\nFacts about this person and their work:\n<data>\n${told.length === 0 ? '(nothing is stored)' : told.join('\n')}\n</data>`

export type Part = 'plain' | 'changed' | 'nothing'
/** Is the answer right? `whole`: the scripted reader repeats whole notes, so whole notes are compared: "Monday" may also stand in a note about sand. */
export function rightAnswer(part: Part, x: Case, answer: string, whole: boolean): boolean {
  if (part === 'nothing') return answer.includes(NOT_STORED)
  if (part === 'plain') return answer.includes(x.c[3]!)
  const [now, old] = whole ? [answer.indexOf(x.c[2]!), answer.indexOf(x.c[1]!)] : [answer.indexOf(x.c[4]!), answer.indexOf(x.c[5]!)]
  return now >= 0 && (old < 0 || now < old)
}

/** A model answers in the language of the question: "पीली" is right where the case says "peeli". Each word must be there, by letters, sound or trade meaning; figures by letters only. */
const saysIt = (answer: string, want: string): boolean => {
  const has = wordsOf(answer).map((w) => ({ w, key: soundKey(w), means: meaningOf(w) }))
  return wordsOf(want).every((w) => { const [key, means] = [soundKey(w), meaningOf(w)]; return has.some((h) => h.w === w || h.key === key || (!/\d/.test(w) && sameSound(h.key, key) >= 0.7) || (means !== null && means === h.means)) })
}
export const rightInAnyLetters = (part: Part, x: Case, answer: string): boolean =>
  // A forgotten full stop is no wrong answer.
  rightAnswer(part, x, answer, false) || (part === 'nothing' ? answer.includes(NOT_STORED.slice(0, -1)) : !answer.includes(NOT_STORED) && (part === 'plain' ? saysIt(answer, x.c[3]!) : saysIt(answer, x.c[4]!) && !saysIt(answer, x.c[5]!)))

/** A model on this computer or in our own network that speaks the usual chat language. Used only when EXAM_MODEL_URL is set. */
export function modelReader(address: string, model: string): Reader {
  return async (question, told) => {
    const system = readerWords(told)
    const r = await fetch(`${address.replace(/\/$/, '')}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, temperature: 0, messages: [{ role: 'system', content: system }, { role: 'user', content: question }] }), signal: AbortSignal.timeout(120_000) })
    if (!r.ok) throw new Error(`the model said ${r.status}`)
    const body = (await r.json()) as { choices?: Array<{ message?: { content?: string } }> }
    return body.choices?.[0]?.message?.content ?? ''
  }
}
export const readerNow = (): Reader => (process.env.EXAM_MODEL_URL ? modelReader(process.env.EXAM_MODEL_URL, process.env.EXAM_MODEL ?? 'qwen') : scripted)

/** What a question card asks, read out of the stored details, which come from a model. */
export interface Choice { choice: string; means: string; best: boolean; show: string }
export interface AskedLine { question: string; show: string; /** More than one choice may be right. */ many: boolean; choices: Choice[] }

export const recordOf = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {})
export const wordsOf = (v: unknown): string => (typeof v === 'string' ? v : '')
/** Plain words, or the words with what follows from them. */
const choiceOf = (c: unknown): Choice => (typeof c === 'string' ? { choice: c, means: '', best: false, show: '' } : { choice: wordsOf(recordOf(c).choice), means: wordsOf(recordOf(c).means), best: recordOf(c).best === true, show: wordsOf(recordOf(c).show) })
export function askedLines(details: unknown): AskedLine[] {
  const q = recordOf(details).questions
  return Array.isArray(q) ? q.map(recordOf).map((x) => ({ question: wordsOf(x.question), show: wordsOf(x.show), many: x.many === true, choices: Array.isArray(x.choices) ? x.choices.map(choiceOf).filter((c) => c.choice !== '') : [] })) : []
}

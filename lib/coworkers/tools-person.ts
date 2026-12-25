/**
 * How a coworker reaches the person in the middle of a job: a question with choices, or a request to do something only
 * they can do (sign in, a code, a robot check). The job waits. An answer is never a yes: it allows nothing.
 */
import { z } from 'zod'

import { defineAction, NotDoneError, type ActionDef, type ToolDef } from './tools'

const line = (max: number) => z.string().trim().min(1).max(max)
const show = line(80).optional()
/** Plain words, or the words with what follows from them. */
const choice = z.union([line(120), z.strictObject({ choice: line(120), means: line(200).optional().describe('What follows from it, in one line'), best: z.boolean().optional().describe('Only on the one you would pick yourself'), show })])
const askArgs = z.strictObject({
  questions: z.array(z.strictObject({
    many: z.boolean().optional().describe('true: more than one of the choices can be right, and the person may tick several'),
    question: line(500),
    /** One is a suggestion: the person takes it or writes their own. */
    choices: z.array(choice).min(1).max(5).optional().describe('Likely answers. Leave them out when you can guess none. The person can always write their own'),
    show: show.describe('A file of this job to show with it: f3, or f3:12-16 for lines 12 to 16. Also in a choice'),
  })).min(1).max(4),
  why: line(300).optional().describe('One line: what depends on it'),
})
const helpArgs = z.strictObject({ what: line(500).describe('What the person must do, step by step'), where: line(300).optional().describe('The page or program where they do it') })

/** Never run: the gate leaves these open, and the person's answer closes them. */
const never = async (): Promise<never> => { throw new NotDoneError('only-the-person-answers') }

export function personTool(more: Record<string, ActionDef<never>> = {}): ToolDef {
  return {
    id: 'person', name: 'The person', about: 'ask the person, or put other work on a card for them',
    actions: {
      ask: defineAction({
        risk: 'D', waitsForAnswer: true, planFirst: 'open', args: askArgs,
        describe: 'Ask the person up to four short questions, when the answer changes what you do and you cannot find it yourself. Look first. Never ask here whether you may send, change or delete something: call that tool, and Forge asks them. Ask everything at once, and write in the same message what you found that the question is about.',
        summary: (a) => `Question: ${a.questions.map((q) => q.question).join(' / ')}`, run: never,
      }),
      help: defineAction({
        risk: 'D', waitsForAnswer: true, planFirst: 'open', args: helpArgs,
        describe: 'Ask the person to do something only they can do: sign in, type a code, pass a robot check, connect an account.',
        summary: (a) => `Needs you: ${a.what}`, run: never,
      }),
      ...more,
    },
  }
}

export const DONE = 'done'
export const CANNOT = 'cannot'

const MOST_TICKED = 10
/** Ticked choices and own words, each once. null: not what was asked. */
function ticked(q: { many?: boolean; choices?: readonly unknown[] }, given: string | readonly string[]): { answer: string; chosen?: string[] } | null {
  if (typeof given === 'string' && !(q.many && q.choices)) return given.trim() === '' ? null : { answer: given.trim() }
  // Several answers to a question for one would leave the coworker to choose.
  if (!q.many || !q.choices) return null
  const all = (typeof given === 'string' ? [given] : given).map((g) => g.trim())
  if (all.length === 0 || all.length > MOST_TICKED || all.some((g) => g === '') || new Set(all.map((g) => g.toLowerCase())).size !== all.length) return null
  return { answer: all.join('; '), chosen: all }
}

/** The stored answer, or null when it does not fit what was asked. For a question with `many` an answer may be a list. For `help` the first answer is `done` or `cannot`, then optional words. */
export type Answered = string | readonly string[]
export function answerFor(args: unknown, answers: readonly Answered[]): Record<string, unknown> | null {
  if (answers.some((a) => (typeof a === 'string' ? a : a.join('; ')).length > 2000)) return null
  const asked = askArgs.safeParse(args)
  if (asked.success) {
    if (answers.length !== asked.data.questions.length) return null
    const given = asked.data.questions.map((q, i) => ticked(q, answers[i]!))
    return given.some((g) => g === null) ? null : { answers: asked.data.questions.map((q, i) => ({ question: q.question, ...given[i] })) }
  }
  const [did, words] = answers
  if (!helpArgs.safeParse(args).success || (did !== DONE && did !== CANNOT) || (words !== undefined && typeof words !== 'string')) return null
  return { done: did === DONE, ...(words?.trim() ? { words: words.trim() } : {}) }
}

/** When the person writes a message instead of picking an answer. */
export const WROTE_INSTEAD = { answers: null }

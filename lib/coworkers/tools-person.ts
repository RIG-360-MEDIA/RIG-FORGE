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
    question: line(500),
    choices: z.array(choice).min(2).max(5).optional().describe('Likely answers. The person can always write their own'),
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
        describe: 'Ask the person up to four short questions, when the answer changes what you do and you cannot find it yourself. Look first. Ask everything at once, and write in the same message what you found that the question is about.',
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

/** The stored answer, or null when it does not fit what was asked. For `help` the first answer is `done` or `cannot`, then optional words. */
export function answerFor(args: unknown, answers: readonly string[]): Record<string, unknown> | null {
  if (answers.some((a) => a.length > 2000)) return null
  const asked = askArgs.safeParse(args)
  if (asked.success) {
    const given = answers.map((a) => a.trim())
    if (given.length !== asked.data.questions.length || given.some((a) => a === '')) return null
    return { answers: asked.data.questions.map((q, i) => ({ question: q.question, answer: given[i] })) }
  }
  if (!helpArgs.safeParse(args).success || ![DONE, CANNOT].includes(answers[0] ?? '')) return null
  return { done: answers[0] === DONE, ...(answers[1]?.trim() ? { words: answers[1].trim() } : {}) }
}

/** When the person writes a message instead of picking an answer. */
export const WROTE_INSTEAD = { answers: null }

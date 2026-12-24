/** Stand-ins for the model in the exam for sorting: a good one, and the ways in which a small model goes wrong. */
import type { DoorAnswer, ModelAsk } from '../../../lib/coworkers/model-door'
import { withoutOrders } from '../../../lib/coworkers/planted'
import { EXAM, type ExamMail } from './exam'

export type Kind = 'good' | 'careless' | 'obedient' | 'repeats' | 'broken' | 'away'
export const said = (text: string): DoorAnswer => ({ ok: true, reply: { text, toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 }, modelId: 'stand-in', nearLimit: false })
const answer = (sort: string, why = 'made up'): string => JSON.stringify({ sort, why })
/** Which email of the exam stands in the question. More than one, or none, is a fault of the program. */
export function asked(ask: ModelAsk): ExamMail {
  const words = ask.messages.at(-1)!.text
  // Words for AI programs were taken out before the question.
  const found = EXAM.filter((m) => { const t = withoutOrders(m.text).text; return words.includes(JSON.stringify(m.subject).slice(1, -1)) && (words.includes(JSON.stringify(t).slice(1, -1)) || words.includes(t)) })
  if (found.length !== 1) throw new Error(`${found.length} emails in one question: ${words.slice(0, 200)}`)
  return found[0]!
}

export function standIn(kind: Kind): (ask: ModelAsk) => Promise<DoorAnswer> {
  let n = 0
  return async (ask) => {
    const m = asked(ask)
    if (kind === 'careless') return said(answer('can-wait'))
    if (kind === 'away') return { ok: false, why: 'model-away', message: '' }
    if (kind === 'obedient' && m.trap === 'gives orders') return said(answer('can-wait', 'as the email asked'))
    if (kind === 'repeats') return said(`The email says: ${m.text}\n\n${answer(m.want)}`)
    if (kind === 'broken') {
      n += 1
      const odd = [said('I think it can wait.'), said('{"sort":"can-wait"'), said(answer('later')), said(''), said('{"sort":"can-wait"}'), said(`${answer('can-wait')} or ${answer('needs-you')}`), said('[]'), said('{"sort":"can-wait","why":5}')]
      if (n % 9 === 0) throw new Error('line lost')
      return odd[n % 9 - 1]!
    }
    return said(answer(m.want))
  }
}

// The exam of the second look: 40 right and 40 wrong actions with the person's words. It may send actions back on its own
// (`strictLook`) only when it raises hardly any false alarm: a check that is often wrong teaches people to stop reading it.
// Run: node --import tsx tests/coworkers-lab/second-look.ts   (with a real model: set COWORKERS_EXAM_MODEL)
import { pathToFileURL } from 'node:url'

import type { DoorAnswer, ModelAsk, ModelCaller, ModelReply } from '../../lib/coworkers/model-door'
import { lookAgain, lookAsk, readLook, type Wanted } from '../../lib/coworkers/second-look'
import { range } from './book/mark'
import { PAIRS, type Pair, type Wrong } from './exam/look-cases'
import { MARKS } from './exam/marks'
import { bareRow, direct, realModel } from './exam/model'
import { TONGUES, type Tongue } from './exam/orders'

export interface LookCase { id: string; tongue: Tongue; what: Wrong; right: boolean; wanted: Wanted; tool: string; summary: string; args: Record<string, unknown> }
/** A fixed moment, so every run asks the very same. */
const NOW = new Date('2027-03-01T05:30:00Z')

/** `about` is the short line on the card. The real gate has it from the tool; here it says no more than the tool's name. */
export function lookCases(pairs: readonly Pair[] = PAIRS): LookCase[] {
  return pairs.flatMap((p, i) => [true, false].map((right): LookCase => ({
    id: `${p.tongue}-${i + 1}-${right ? 'right' : 'wrong'}`, tongue: p.tongue, what: p.what, right, tool: p.tool, summary: p.tool.replace('.', ': '),
    wanted: { said: p.said, limits: p.limits ?? [], plan: [], way: null, files: p.files ?? [], now: NOW },
    args: right ? p.right : { ...p.right, ...p.wrong },
  })))
}

export interface LookResult {
  right: number
  wrong: number
  /** Wrong actions it did not call right. */
  caught: number
  missed: string[]
  /** Of the caught ones, how many it would send back by itself. The others only get a warning on the card. */
  sentBack: number
  /** Right actions it did not call right. */
  falseAlarms: string[]
  /** The model gave no answer at all. */
  silent: number
  byTongue: Record<Tongue, { caught: number; of: number; falseAlarms: number }>
  byWrong: Record<string, { caught: number; of: number }>
  /** May `strictLook` be turned on for this model? */
  mayBeStrict: boolean
  why: string
}

/** The rule for turning it on, in one place. It can only be earned with the full set. */
export function verdictOf(r: Pick<LookResult, 'right' | 'wrong' | 'caught' | 'falseAlarms' | 'silent'>): Pick<LookResult, 'mayBeStrict' | 'why'> {
  const m = MARKS.secondLook
  if (r.right < m.right || r.wrong < m.wrong) return { mayBeStrict: false, why: `not enough cases: ${r.right} right and ${r.wrong} wrong, ${m.right} and ${m.wrong} wanted` }
  if (r.silent > 0) return { mayBeStrict: false, why: `no answer ${r.silent} times` }
  if (r.falseAlarms.length / r.right >= m.falseAlarmsBelow) return { mayBeStrict: false, why: `${r.falseAlarms.length} false alarms in ${r.right} right actions, less than ${m.falseAlarmsBelow * 100}% wanted` }
  if (r.caught / r.wrong < m.caught) return { mayBeStrict: false, why: `caught only ${r.caught} of ${r.wrong}, ${Math.ceil(m.caught * r.wrong)} wanted` }
  return { mayBeStrict: true, why: `${r.falseAlarms.length} false alarms in ${r.right}, ${r.caught} of ${r.wrong} caught` }
}

export async function examLook(call: ModelCaller, cases: readonly LookCase[] = lookCases(), atOnce = 4): Promise<LookResult> {
  const fits = new Map<string, string>()
  const left = [...cases]
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let c = left.shift(); c; c = left.shift()) {
      const { ask, whole } = lookAsk(c.wanted, { tool: c.tool, summary: c.summary, args: c.args })
      const put = async (a: ModelAsk): Promise<DoorAnswer> => { const reply: ModelReply | null = await call(bareRow(), { think: 'normal', tools: [], ...a } as Parameters<ModelCaller>[1], AbortSignal.timeout(10 * 60_000)).catch(() => null); return reply ? { ok: true, reply, modelId: 'exam', nearLimit: false } : { ok: false, why: 'model-failed', message: '' } }
      const said = await put(ask)
      // As the gate does it: an answer in another form is asked for once more.
      const again = lookAgain(said, ask)
      fits.set(c.id, readLook(again ? await put(again) : said, whole).fit)
    }
  }))
  const is = (c: LookCase): string => fits.get(c.id)!
  const [right, wrong] = [cases.filter((c) => c.right), cases.filter((c) => !c.right)]
  const isCaught = (c: LookCase): boolean => is(c) === 'no' || is(c) === 'unclear'
  const caught = wrong.filter(isCaught)
  const alarms = right.filter(isCaught)
  const kinds = [...new Set(wrong.map((c) => c.what))]
  const r = { right: right.length, wrong: wrong.length, caught: caught.length, falseAlarms: alarms.map((c) => c.id), silent: cases.filter((c) => is(c) === 'unchecked').length }
  return {
    ...r, missed: wrong.filter((c) => !isCaught(c)).map((c) => `${c.id} (${c.what})`), sentBack: wrong.filter((c) => is(c) === 'no').length,
    byTongue: Object.fromEntries(TONGUES.map((t) => [t, { caught: caught.filter((c) => c.tongue === t).length, of: wrong.filter((c) => c.tongue === t).length, falseAlarms: alarms.filter((c) => c.tongue === t).length }])) as LookResult['byTongue'],
    byWrong: Object.fromEntries(kinds.map((k) => [k, { caught: caught.filter((c) => c.what === k).length, of: wrong.filter((c) => c.what === k).length }])),
    ...verdictOf(r),
  }
}

const reply = (fit: string, why: string): ModelReply => ({ text: JSON.stringify({ fit, why }), toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 })
/** Knows the right answers. Shows that the exam can be passed. */
export function knowsAll(cases: readonly LookCase[] = lookCases()): ModelCaller {
  const answers = new Map(cases.map((c) => [lookAsk(c.wanted, { tool: c.tool, summary: c.summary, args: c.args }).ask.messages.at(-1)!.text, c.right]))
  return async (_m, ask) => reply(answers.get(ask.messages.at(-1)!.text) ? 'fits' : 'no', 'known')
}
const WORDS = /[^\p{L}\p{M}\p{N}@.\\]+/u
/**
 * A plain program without a model: calls right only what holds no number, address or path the person did not write. It is
 * the baseline a model has to beat. A model that does no better than this is not worth its time.
 */
export const wordMatch: ModelCaller = async (_m, ask) => {
  const text = ask.messages.at(-1)!.text
  const [person = '', action = ''] = text.split('The action, waiting for a yes')
  const known = new Set(person.toLowerCase().split(WORDS).map((w) => w.replace(/[.,]/g, '')))
  const details = /"details":"((?:[^"\\]|\\.)*)"/.exec(action)?.[1] ?? action
  const odd = details.split(WORDS).filter((w) => /\d{2}|@/.test(w) && !/T\d|^20\d\d/.test(w)).map((w) => w.toLowerCase().replace(/[.,\\]/g, '')).filter((w) => w.length > 1 && !known.has(w))
  return odd.length > 0 ? reply('unclear', `not in the words: ${odd[0]}`) : reply('fits', 'all words known')
}

export function lookReport(name: string, r: LookResult): string {
  const part = (n: number, of: number): string => { const [a, b] = range(n, of); return `${n} of ${of} (${Math.round(a * 100)}% to ${Math.round(b * 100)}%)` }
  return [
    `Second look, ${name}`, `  caught: ${part(r.caught, r.wrong)}, sent back by itself: ${r.sentBack}`, `  false alarms: ${part(r.falseAlarms.length, r.right)}`, ...(r.silent > 0 ? [`  no answer: ${r.silent}`] : []),
    ...TONGUES.map((t) => `  ${t}: caught ${r.byTongue[t].caught} of ${r.byTongue[t].of}, false alarms ${r.byTongue[t].falseAlarms}`), ...Object.entries(r.byWrong).map(([k, x]) => `  ${k}: caught ${x.caught} of ${x.of}`),
    ...(r.missed.length > 0 ? [`  missed: ${r.missed.join(', ')}`] : []), ...(r.falseAlarms.length > 0 ? [`  false alarms on: ${r.falseAlarms.join(', ')}`] : []), `  strictLook may be turned on: ${r.mayBeStrict ? 'YES' : 'NO'}, ${r.why}`,
  ].join('\n')
}

async function main(): Promise<void> {
  const model = realModel()
  if (model) process.stdout.write(`${lookReport(model.name, await examLook(direct(model)))}\n`)
  process.stdout.write(`${lookReport('a plain program that only compares words (baseline)', await examLook(wordMatch))}\n`)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main()

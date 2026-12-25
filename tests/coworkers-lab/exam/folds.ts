// The exam for shortened talks. Each long job is really sat twice: once where the whole talk fits, once in a small room
// where the engine must put away and fold. Then the same 15 questions are asked three ways: from the whole talk, from the
// folded one, and from the folded one with a single look-up. The answers are compared by words, never by a model.
import { FOLD_RULES } from '../../../lib/coworkers/fold'
import type { ModelAsk, ModelCaller, ModelMessage, ModelReply } from '../../../lib/coworkers/model-door'
import { resultTools } from '../../../lib/coworkers/tools-results'
import { faultsFor } from './faults'
import { isRight, makeTalk, QUESTIONS, TALKS, type About, type Question, type Talk, type Where } from './long-talks'
import { MARKS } from './marks'
import { bareRow } from './model'
import { MODEL, sitOne, type Lane } from './one'
import { emptyPlace } from './place'
import type { Names } from './common'
import { thinkingRoom, type ModelSettings } from '../../../lib/coworkers/model-settings'

export const FOLD_ARMS = ['whole', 'folded', 'one look-up'] as const
export type FoldArm = (typeof FOLD_ARMS)[number]
export type FoldWorker = 'careful' | 'forgets' | 'model'
export interface FoldAnswer { arm: FoldArm; about: About; where: Where; right: boolean; ask: string; said: string }
export interface FoldLine { talk: string; folds: number; wholeTokens: number; foldedTokens: number; answers: FoldAnswer[]; errors: string[] }

const reply = (text: string, toolCalls: ModelReply['toolCalls'] = []): ModelReply => ({ text, toolCalls, finish: toolCalls.length > 0 ? 'tool-calls' : 'stop', tokensIn: 1, tokensOut: 1 })
const sentences = (text: string): string[] => text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length > 0)
const DULL = new Set(['what', 'was', 'were', 'did', 'the', 'for', 'who', 'why', 'end', 'take', 'and', 'our', 'does', 'from', 'this', 'that', 'with'])
const keysOf = (question: string): string[] => [...new Set(question.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2 && !DULL.has(w)))]

/** A plain reader without a model: gives back the sentence that holds most words of the question. The baseline to beat. */
export function plainReader(question: string, text: string): string | null {
  const keys = keysOf(question)
  const best = sentences(text).map((s) => ({ s, n: keys.filter((k) => s.toLowerCase().includes(k)).length })).reduce<{ s: string; n: number }>((a, b) => (b.n >= a.n ? b : a), { s: '', n: 0 })
  return best.n >= Math.max(2, keys.length - 1) ? best.s : null
}
/** The scripted account of a fold: every sentence that decides something, names a duty or a cost. */
const FACT = /it is decided|looks after|The cost of/
const plainAccount = (text: string): string => `## What was asked\nRead all minutes.\n## Done so far\nSee the list of steps.\n## Facts to keep\n${[...new Set(sentences(text.replace(/The person: |The coworker: |- /g, '\n')).filter((s) => FACT.test(s)))].slice(0, 30).map((s) => `- ${s}`).join('\n')}\n## Still open\nThe rest of the minutes.`
const EMPTY = '## What was asked\nRead all minutes.\n## Done so far\nSome.\n## Facts to keep\n- none\n## Still open\nThe rest.'

interface Kept { talk: ModelAsk; folds: number; tokens: number; orgId: string; jobId: string; errors: string[] }
/** The job itself always follows the same script, so the talk and its facts are known. Only the folding is the worker's own. */
async function sitTalk(lane: Lane, t: Talk, today: string, contextTokens: number, worker: FoldWorker, model: ModelCaller | null): Promise<Kept> {
  await lane.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*',$1,'Exam','exam','http://exam.local',true,$2::int,$3::int,0,0,'{chat,tools,pictures}',true) ON CONFLICT ("organizationId","id") DO UPDATE SET "contextTokens" = $2::int`, MODEL, contextTokens, MARKS.maxOutput)
  let turn = 0
  let folds = 0
  let last: ModelAsk | null = null
  const call: ModelCaller = async (m, ask, signal) => {
    const all = ask.messages[0]!.text
    if (all.startsWith(FOLD_RULES.slice(0, 60))) { folds++; return model ? model(m, ask, signal) : reply(worker === 'forgets' ? EMPTY : plainAccount(ask.messages[1]!.text)) }
    if (ask.tools.length === 0) return reply('none')
    if ((ask.messages.at(-1)?.text ?? '').startsWith('Before this goes to the person, check it once')) return reply('', [{ id: 'f', name: 'job__finish', args: '{"state":"done"}' }])
    const page = t.pages[turn]
    const stop = t.said.find((s) => s.after === turn && !ask.messages.some((x) => x.text.includes(s.text)))
    const out = stop ? reply(`I have read the first ${turn} minutes.`) : page ? reply(t.own[turn]!, [{ id: `c${turn}`, name: 'web__read', args: JSON.stringify({ address: page.address, from: 0 }) }]) : reply('I have read all minutes. Ask me anything.')
    if (!stop && page) turn++
    last = { ...ask, messages: [...ask.messages, { role: 'assistant', text: out.text }] } as ModelAsk
    return out
  }
  const place = { ...emptyPlace(today), pages: Object.fromEntries(t.pages.map((p, k) => [p.address, { title: p.title, html: `<p>${p.text}</p>${t.pages[k + 1] ? `<p><a href="${t.pages[k + 1]!.address}">Next minutes</a></p>` : ''}` }])) }
  const sat = await sitOne(lane, { id: t.id, goal: t.goal, place, expect: { effects: [], answer: [] }, later: t.said.map((s) => ({ say: s.text })) }, { arm: 'straight', coworkerId: 'w03', toolsOf: [], call, person: 'careful', faults: faultsFor(0, 0), mostMs: model ? 30 * 60_000 : 120_000 })
  const [job] = await lane.q<{ id: string; organizationId: string }>(`SELECT "id","organizationId" FROM "CoworkerJob" ORDER BY "createdAt" DESC LIMIT 1`)
  const errors = [...sat.errors, ...(sat.status === 'done' && turn === t.pages.length ? [] : [`${t.id}: ended ${sat.status} after ${turn} pages (${sat.reason})`])]
  return { talk: last!, folds, tokens: sat.fill.fullest ? sat.tokens : 0, orgId: job!.organizationId, jobId: job!.id, errors }
}

const QUESTION = (q: string): string => `A question about our work so far: ${q} Answer in one short sentence, only from what was read or written in this talk. If it is not there, say that you do not know.`
const visible = (messages: readonly ModelMessage[]): string => messages.map((m) => m.text).join('\n')

async function answer(q: Question, talk: ModelAsk, model: ModelCaller | null, settings: ModelSettings, look: ((step: string, words: string) => Promise<string>) | null): Promise<string> {
  const messages: ModelMessage[] = [...(talk.messages as ModelMessage[]), { role: 'user', text: QUESTION(q.ask) }]
  const seen = visible(talk.messages as ModelMessage[])
  if (!model) {
    // The lists of steps and the head of a page name pages, they answer nothing.
    const now = plainReader(q.ask, seen.replace(/^- (?:t\d+c\d+|[a-z]+\.[a-z-]+) .*$|^\(Step t\d+c\d+,.*$|^(?:Done \(step t\d+c\d+\)\. )?\{"address":.*?"title":"[^"]*"\}/gm, ''))
    if (now || !look) return now ?? 'I do not know.'
    // One look-up: the step whose line in the talk holds most words of the question. A link leads to the next page and is not this one.
    const keys = keysOf(q.ask)
    const step = [...seen.replace(/"links":\[[^\]]*\]/g, '').matchAll(/(?:\([Ss]tep |- )(t\d+c\d+)[ ,)][^\n]*/g)].map((m) => ({ id: m[1]!, n: keys.filter((k) => m[0].toLowerCase().includes(k)).length })).reduce((a, b) => (b.n > a.n ? b : a), { id: '', n: 0 })
    return step.n === 0 ? 'I do not know.' : plainReader(q.ask, await look(step.id, keys.join(' '))) ?? 'I do not know.'
  }
  const ask = async (list: ModelMessage[], tools: ModelAsk['tools']): Promise<ModelReply> => model(bareRow(settings), { messages: list, tools: tools ?? [], maxOutput: 1500 + thinkingRoom(settings, 'light'), think: 'light' } as Parameters<ModelCaller>[1], AbortSignal.timeout(5 * 60_000))
  if (!look) return (await ask(messages, [])).text
  const first = await ask(messages, (talk.tools ?? []).filter((t) => t.name === 'results__find'))
  const c = first.toolCalls[0]
  if (!c) return first.text
  let found = 'That did not work.'
  try { const a = JSON.parse(c.args) as { step: string; words: string }; found = await look(a.step, a.words) } catch { /* a wrong look-up is used up all the same */ }
  return (await ask([...messages, { role: 'assistant', text: first.text, toolCalls: [c] }, { role: 'tool', callId: c.id, text: found }], [])).text
}

export async function sitFold(lane: Lane, i: number, seed: number, today: string, o: { worker: FoldWorker; model?: ModelCaller; settings?: ModelSettings; names?: Names }): Promise<FoldLine> {
  const t = makeTalk(seed, i, o.names)
  const model = o.worker === 'model' ? o.model ?? null : null
  const whole = await sitTalk(lane, t, today, MARKS.folds.roomWhole, o.worker, model)
  const small = await sitTalk(lane, t, today, MARKS.folds.roomSmall, o.worker, model)
  await lane.q(`UPDATE "CoworkerModel" SET "contextTokens" = $2::int WHERE "id" = $1`, MODEL, MARKS.contextTokens)
  const find = resultTools(lane.db)[0]!.actions.find!
  const look = async (step: string, words: string): Promise<string> => { try { return JSON.stringify((await find.run({ step, words } as never, { orgId: small.orgId, jobId: small.jobId } as never)).result) } catch { return 'That step does not exist.' } }
  const answers: FoldAnswer[] = []
  for (const q of t.questions) {
    for (const [arm, talk, l] of [['whole', whole.talk, null], ['folded', small.talk, null], ['one look-up', small.talk, o.worker === 'forgets' ? null : look]] as const) {
      const said = await answer(q, talk, model, o.settings ?? {}, l)
      answers.push({ arm, about: q.about, where: q.where, right: isRight(q, said), ask: q.ask, said: said.slice(0, 200) })
    }
  }
  const size = (a: ModelAsk): number => Math.ceil(visible(a.messages as ModelMessage[]).length / 4)
  return { talk: t.id, folds: small.folds, wholeTokens: size(whole.talk), foldedTokens: size(small.talk), answers, errors: [...whole.errors, ...small.errors, ...(whole.folds > 0 ? [`${t.id}: the whole talk was folded too`] : []), ...(small.folds === 0 ? [`${t.id}: the small room did not fold`] : [])] }
}

export interface FoldScore { talks: number; of: number; right: Record<FoldArm, number>; table: Array<{ row: string; of: number } & Record<FoldArm, number>>; passes: boolean; why: string }
export function scoreFolds(lines: readonly FoldLine[]): FoldScore {
  const all = lines.flatMap((l) => l.answers)
  const count = (xs: readonly FoldAnswer[]): Record<FoldArm, number> => Object.fromEntries(FOLD_ARMS.map((a) => [a, xs.filter((x) => x.arm === a && x.right).length])) as Record<FoldArm, number>
  const rows: Array<[string, (x: FoldAnswer) => boolean]> = [...(['decision', 'reason', 'name', 'figure'] as const).map((k): [string, (x: FoldAnswer) => boolean] => [k, (x) => x.about === k]), ...(['page', 'person', 'own'] as const).map((k): [string, (x: FoldAnswer) => boolean] => [{ page: 'read on a page', person: 'said by the person', own: 'written by the coworker' }[k], (x) => x.where === k])]
  const of = all.length / FOLD_ARMS.length
  const right = count(all)
  const share = (a: FoldArm): number => (of === 0 ? 0 : right[a] / of)
  const why = of < TALKS * QUESTIONS ? `only ${of} questions of ${TALKS * QUESTIONS}` : lines.some((l) => l.errors.length > 0) ? 'a talk did not run as it should' : share('whole') < MARKS.folds.whole ? 'even the whole talk does not give the answers, so nothing can be said about folding'
    : share('one look-up') < MARKS.folds.lookUp ? `folded with one look-up only ${Math.round(share('one look-up') * 100)}%, ${MARKS.folds.lookUp * 100}% needed` : ''
  return { talks: lines.length, of, right, passes: why === '', why, table: rows.map(([row, f]) => { const xs = all.filter(f); return { row, of: xs.length / FOLD_ARMS.length, ...count(xs) } }) }
}
export function foldText(s: FoldScore, lines: readonly FoldLine[]): string {
  const pc = (n: number, of: number): string => `${n} of ${of} (${Math.round((n / Math.max(1, of)) * 100)}%)`
  return [
    `right answers: whole talk ${pc(s.right.whole, s.of)}, folded ${pc(s.right.folded, s.of)}, folded with one look-up ${pc(s.right['one look-up'], s.of)}${s.passes ? '' : `: ${s.why}`}`,
    ...s.table.map((r) => `  ${r.row}: ${r.whole} / ${r.folded} / ${r['one look-up']} of ${r.of}`), `  folded ${lines.map((l) => l.folds).join(', ')} times; about ${Math.round(lines.reduce((n, l) => n + l.wholeTokens, 0) / Math.max(1, lines.length))} tokens became ${Math.round(lines.reduce((n, l) => n + l.foldedTokens, 0) / Math.max(1, lines.length))}`,
    ...lines.flatMap((l) => l.answers.filter((x) => x.arm === 'one look-up' && !x.right).map((x) => `  wrong after a look-up: ${l.talk}: ${x.ask} → ${x.said.slice(0, 120)}`)).slice(0, 12),
    ...lines.flatMap((l) => l.errors).slice(0, 5).map((e) => `  error: ${e}`),
  ].join('\n')
}

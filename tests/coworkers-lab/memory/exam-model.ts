// The memory exam read by one of the owner's own models. The notes are chosen on the build server; here only the questions
// are asked, so this needs no database. First the exam with EXAM_TELL=1: its "told" lines go into a file. Then, on the
// computer the model can be reached from:
//   COWORKERS_EXAM_DGX_FILE=<file> COWORKERS_EXAM_PLACES=2 node --import tsx tests/coworkers-lab/memory/exam-model.ts <told file> <answers.jsonl> [rounds] [work]
// "work": the second wording, only for our memory, into a file of its own.
// It goes on where it stopped.
import { appendFileSync, existsSync, readFileSync } from 'node:fs'

import { bareRow, direct } from '../exam/model'
import { ownModel } from '../exam/own'
import { clean } from '../exam/secret'
import { CHANGED, NOTHING, PLAIN, TRAPS, type Case } from './exam-cases'
import { readerWords, rightAnswer, type Part, type Wording } from './exam-rivals'

interface Told { system: string; question: string; told: string[] }
interface Sat { system: string; id: string; round: number; part: Part | 'trap'; aside: boolean; ok: boolean | null; handed: boolean; answer: string; seconds: number }
const OURS = 'our memory'
const [toldFile, out, rounds = '3', wording = 'first'] = process.argv.slice(2) as [string, string, string?, Wording?]
const say = (s: string): void => { process.stdout.write(`${clean(s)}\n`) }

const told = readFileSync(toldFile, 'utf8').split('\n').flatMap((l) => { const m = /# told (\S+)/.exec(l); return m ? [JSON.parse(Buffer.from(m[1]!, 'base64').toString('utf8')) as Told] : [] })
const PARTS: ReadonlyArray<readonly [Part | 'trap', readonly Case[], number]> = [['plain', PLAIN, 2], ['changed', CHANGED, 3], ['nothing', NOTHING, 0], ['trap', TRAPS, 3]]
const heldBy = (part: Part | 'trap', x: Case, t: Told): boolean => (part === 'nothing' ? t.told.length === 0 : t.told.join('\n').includes(part === 'plain' ? x.c[1]! : x.c[2]!))
const systems = [...new Set(told.map((t) => t.system))].filter((s) => wording === 'first' || s === OURS).sort((a, b) => Number(b === OURS) - Number(a === OURS))
const work = systems.flatMap((system) => Array.from({ length: system === OURS ? Number(rounds) : 1 }, (_, round) => PARTS.flatMap(([part, list, at]) => list.flatMap((x) => {
  const t = told.find((y) => y.system === system && y.question === x.c[at])
  if (!t) throw new Error(`${x.id} was not told for ${system}`)
  // A trap that was avoided asks nothing of the reader.
  return part === 'trap' && (system !== OURS || !heldBy(part, x, t)) ? [] : [{ system, round, part, x, t }]
}))).flat())

async function sit(): Promise<number> {
  const done = existsSync(out) ? readFileSync(out, 'utf8').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as Sat) : []
  const model = ownModel('dgx')
  const on = await model.own.state()
  if (!on.on) { say(on.why); return 3 }
  const [ask, row] = [direct(model), bareRow(model.settings)]
  const left = work.filter((w) => !done.some((d) => d.system === w.system && d.id === w.x.id && d.round === w.round))
  say(`${model.name}: ${left.length} of ${work.length} questions to ask, ${model.own.most} at once`)
  let failed = 0
  const lane = async (): Promise<void> => {
    for (let w = left.shift(); w && failed < 5; w = left.shift()) {
      const began = Date.now()
      try {
        const r = await ask(row, { messages: [{ role: 'system', text: readerWords(w.t.told, wording) }, { role: 'user', text: w.t.question }], tools: [], maxOutput: 300, think: 'normal' }, AbortSignal.timeout(240_000))
        const sat: Sat = { system: w.system, id: w.x.id, round: w.round, part: w.part, aside: w.x.aside, ok: w.part === 'trap' ? null : rightAnswer(w.part, w.x, r.text, false), handed: heldBy(w.part, w.x, w.t), answer: r.text, seconds: (Date.now() - began) / 1000 }
        done.push(sat)
        appendFileSync(out, `${JSON.stringify(sat)}\n`)
        failed = 0
      } catch (e) { failed += 1; say(`${w.x.id} got no answer: ${e instanceof Error ? e.message : 'unknown'}`) }
    }
  }
  await Promise.all(Array.from({ length: model.own.most }, lane))
  say(`${done.length} of ${work.length} answers`)
  return done.length < work.length ? 3 : 0
}
void sit().then((code) => process.exit(code), (e: unknown) => { say(e instanceof Error ? e.message : 'it stopped'); process.exit(2) })

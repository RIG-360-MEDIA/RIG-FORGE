// The whole exam with one command: every gate in order, stop at the first that breaks, one dated result.
//   node --import tsx tests/coworkers-lab/exam/run.ts
// With COWORKERS_EXAM_CHECK=1 beside a real model it is only a rehearsal: the model itself is asked nothing (rehearse.ts).
// Needs COWORKERS_TEST_DATABASE_URL (a Postgres on this computer). The other settings stand in settings.ts, the pass marks
// in marks.ts. With a real model: COWORKERS_EXAM_MODEL=<address>#<model>#<preset>. With the hidden set: COWORKERS_EXAM_HIDDEN=<file>.
// With one of the owner's own models: COWORKERS_EXAM_MODEL=dgx or qwen, on his computer (own.ts). It stops cleanly when the machine goes off
// (this program then ends with 3), and the same command goes on later where it stopped.
import '../plain-ok'
import { constants, setPriority } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { programVersion } from '../../../coworkers/worker/version'
import { hasPg, PG_URL } from '../../integration/coworkers/harness'
import { GATES, jobPages, sitJobs, type GateDef, type Hall } from './gates'
import { loadHidden } from './hidden'
import { InsideLanes, StoppedEarly } from './inside'
import { Lanes, type Sitters } from './lanes'
import { MARKS } from './marks'
import { realModel, type RealModel } from './model'
import { isOwnName, ownModel, WrongSetting } from './own'
import { notReady, sizeOf, standIn } from './rehearse'
import { keepPages, keepResult, lastResult, type ExamResult, type GateResult } from './results'
import { noOtherSettings, officeWorks } from './own-settings'
import { clean } from './secret'
import { settings, type Settings } from './settings'
import { SoFar } from './so-far'

const now = (): string => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 19)

/** `stoppedAt` is the first gate that broke, also when the others are measured all the same. */
export async function runGates(gates: readonly GateDef[], h: Hall, goOn = false): Promise<{ gates: GateResult[]; stoppedAt: string | null }> {
  const done: GateResult[] = []
  for (const g of gates) {
    h.say(`gate: ${g.title}`)
    const began = Date.now()
    // A gate that breaks down is a broken gate, never a skipped one.
    // One that stopped early is no result at all.
    const v = await g.run(h).catch((e: unknown) => { if (e instanceof WrongSetting) throw e; if (e instanceof StoppedEarly) throw Object.assign(e, { gate: g.title }); return ({ ok: false, text: `the gate itself broke: ${String(e instanceof Error ? e.stack ?? e.message : e).slice(0, 1500)}`, numbers: {} }) })
    done.push({ id: g.id, title: g.title, seconds: (Date.now() - began) / 1000, ...v })
    if (!v.ok && !goOn) break
  }
  return { gates: done, stoppedAt: done.find((g) => !g.ok)?.id ?? null }
}

const isOwn = (m: RealModel | null): m is RealModel & { own: NonNullable<RealModel['own']> } => m?.own !== undefined
/** The gates that ask no model are not sat again beside a model: it is enough that a script passed them with the same program. */
function scriptsPassed(s: Settings, at: string): { ok: boolean; note: string } {
  const left = GATES.filter((g) => !g.asks).map((g) => g.id).join(', ')
  const r = lastResult(s.out, { worker: 'careful', set: 'open', at })
  const ok = r !== null && r.commit === s.commit && r.whole && r.stoppedAt === null
  return { ok, note: ok ? `The gates without a model (${left}) were passed by the scripted worker on ${r.at.slice(0, 16).replace('T', ' ')}, with the same commit.` : `The gates without a model (${left}) have NOT been passed by the scripted worker with this commit. Run the exam once without a model, on the server, with its results in the same folder.` }
}

export type Say = (line: string) => void
const aloud: Say = (l) => { process.stdout.write(clean(`${now().slice(11)} ${l}\n`)) }
export async function runExam(s: Settings = settings(), say: Say = aloud, list: readonly GateDef[] = GATES): Promise<{ result: ExamResult; text: string; file: string }> {
  const at = now()
  const hidden = loadHidden()
  const { model } = s
  if (s.commit === 'unknown') throw new Error('the commit is not known, so the numbers would prove nothing: set COWORKERS_EXAM_COMMIT')
  const unknown = s.only?.filter((x) => !list.some((g) => g.id === x)) ?? []
  if (unknown.length > 0) throw new Error(`no such gate: ${unknown.join(', ')}. There are: ${list.map((g) => g.id).join(', ')}`)
  const mine = list.filter((g) => !isOwn(model) || g.asks)
  const small = mine.filter((g) => model !== null && model.reads < (g.reads ?? 0))
  const gates = mine.filter((g) => !small.includes(g) && (!s.only || s.only.includes(g.id)))
  if (gates.length === 0) throw new Error('these gates ask no model, or need one that reads more at once')
  const set = hidden?.name ?? 'open'
  const program = programVersion()
  const soFar = isOwn(model) ? SoFar.open(s.out, { commit: s.commit, program, worker: s.workerName, set }, at) : null
  if (soFar) say(`the exam ${soFar.told}`)
  // Asked before anything is set up: on most hours of the day the answer is no.
  if (isOwn(model)) { const on = await model.own.state(); if (!on.on) throw new StoppedEarly(on.why, soFar!.size, soFar!.size) }
  const lanes: Sitters = isOwn(model) ? await InsideLanes.open(s.lanes, model, soFar!, { ports: s.dbPorts }) : await Lanes.open(s.lanes)
  if (lanes instanceof InsideLanes) say(`its databases begin with ${lanes.databases}`)
  try {
    const r = await runGates(gates, { lanes, worker: s.worker, model, hidden, say, front: s.front, riskyKnown: s.riskyKnown, ...s.first }, s.goOn)
    const rest = isOwn(model) ? scriptsPassed(s, at) : null
    const first = s.first ? [`A FIRST LOOK, which decides nothing: each job ${s.first.runs ?? MARKS.runs} of ${MARKS.runs} times, ${s.first.arms?.length ?? 4} of 4 ways of doing it, ${s.first.kinds ? `only ${s.first.kinds.join(', ')}, ` : ''}${s.first.risky ?? MARKS.risky.runs} of ${MARKS.risky.runs} risky runs for each rule.`] : []
    const note = [...first, ...(rest ? [rest.note] : []), ...(small.length > 0 ? [`Not measured, because this model reads only ${model!.reads} tokens at once: ${small.map((g) => g.id).join(', ')}.`] : [])].join(' ')
    const result: ExamResult = {
      at, commit: s.commit, program, worker: s.workerName, set: s.first ? `${set}-first-look` : set, whole: !s.first && gates.length === mine.length && (rest?.ok ?? true), ...(note ? { note } : {}), ...r,
      settings: { runs: s.first?.runs ?? MARKS.runs, 'risky runs': s.first?.risky ?? MARKS.risky.runs, faults: MARKS.faults, 'model reads': model?.reads ?? MARKS.contextTokens, lanes: s.lanes, 'real model': model !== null },
    }
    const kept = keepResult(s.out, result)
    // Only when every gate was sat is the exam over. Until then the answers stay, so the rest does not ask them again.
    if (soFar && !s.first && r.gates.length === mine.length - small.length) soFar.close(kept.file)
    return { result, ...kept }
  } finally { await lanes.close() }
}

/** Every job once, in every arm, over the wire to a stand-in. Says whether the real run can start, and how big it is. */
export async function rehearse(s: Settings, say: Say, setting = process.env.COWORKERS_EXAM_MODEL ?? ''): Promise<{ ready: boolean; text: string }> {
  const own = isOwn(s.model)
  const place = await standIn(own ? s.workerName : undefined)
  const folder = `rehearsal-${now().slice(0, 16).replace('T', '-').replace(':', '')}`
  // The lanes read the setting themselves, so it points at the stand-in before they start.
  if (!own) process.env.COWORKERS_EXAM_MODEL = `${place.address}#${place.model}#${setting.split('#')[2] ?? ''}`
  // Any time of day will do: the model itself is asked nothing.
  const named = (at: string, model: string): Record<string, string> => ({ DGX_BASE_URL: at, DGX_MODEL: model, DGX_API_KEY: 'no-real-key', QWEN_BASE_URL: at, QWEN_MODEL: model })
  const played: RealModel = isOwnName(setting) ? ownModel(setting, named(place.address, place.model), { anyTime: true }) : realModel()!
  let lanes: Sitters | null = null
  try {
    const hidden = loadHidden()
    lanes = isOwn(played) ? await InsideLanes.open(s.lanes, played, SoFar.open(path.join(s.out, folder), { commit: 'abcdef0', program: '', worker: 'stand-in', set: '' }, now())) : await Lanes.open(s.lanes)
    const lines = await sitJobs({ lanes, worker: 'model', model: played, hidden, say, runs: 1 }, 'model', ['team', 'alone', 'straight', 'faults'], 'rehearsal')
    const pages = jobPages(lines)
    const wrong = notReady(lines, place.asked(), pages)
    const text = [
      `Rehearsal for ${s.workerName}, commit ${s.commit}: ${wrong.length === 0 ? 'READY' : 'NOT READY'}. The model itself was asked nothing.`, `${lines.length} jobs were sat over the wire, ${place.asked()} questions reached the stand-in, ${Object.keys(pages).length} pages were written.`,
      ...wrong.slice(0, 20).map((x) => `- ${x}`), '', ...sizeOf(lastResult(s.out, { worker: 'careful', set: hidden?.name ?? 'open', at: now() }) ?? lastResult(s.out, { worker: 'careful', set: 'open', at: now() })), '',
      'The real run is the same command without COWORKERS_EXAM_CHECK.', '',
    ].join('\n')
    keepPages(s.out, folder, { ...pages, 'read-me.txt': text })
    return { ready: wrong.length === 0, text }
  } finally { process.env.COWORKERS_EXAM_MODEL = setting; await lanes?.close(); place.stop() }
}

/** 0 passed, 1 a gate broke, 2 a wrong setting, 3 stopped early and can go on. */
async function main(): Promise<number> {
  const s = settings()
  if (s.model && !hasPg) throw new WrongSetting('COWORKERS_TEST_DATABASE_URL must be a throwaway database at 127.0.0.1')
  // This computer is somebody's desk: everything else goes first. Not the very lowest rank: on a busy desk that gets no turn at all. The key is read, so no program started from here gets it.
  if (s.model?.own) { setPriority(constants.priority.PRIORITY_BELOW_NORMAL); delete process.env.DGX_API_KEY; await noOtherSettings(PG_URL); await officeWorks() }
  if (s.rehearse) { const r = await rehearse(s, aloud); process.stdout.write(`\n${r.text}`); return r.ready ? 0 : 1 }
  try {
    const { result, text, file } = await runExam(s)
    process.stdout.write(`\n${text}\nkept in ${file}.txt\n`)
    return result.stoppedAt ? 1 : 0
  } catch (e) {
    if (!(e instanceof StoppedEarly)) throw e
    process.stdout.write(clean(`\n${e.words}\n`))
    return 3
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().then((n) => process.exit(n), (e: unknown) => { process.stderr.write(clean(`${String(e instanceof WrongSetting ? e.message : e instanceof Error ? e.stack : e)}\n`)); process.exit(2) })

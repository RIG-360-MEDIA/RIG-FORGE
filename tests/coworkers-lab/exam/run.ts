// The whole exam with one command: every gate in order, stop at the first that breaks, one dated result.
//   node --import tsx tests/coworkers-lab/exam/run.ts
// With COWORKERS_EXAM_CHECK=1 beside a real model it is only a rehearsal: the model itself is asked nothing (rehearse.ts).
// Needs COWORKERS_TEST_DATABASE_URL (a Postgres on this computer). The other settings stand in settings.ts, the pass marks
// in marks.ts. With a real model: COWORKERS_EXAM_MODEL=<address>#<model>#<preset>. With the hidden set: COWORKERS_EXAM_HIDDEN=<file>.
import '../plain-ok'
import { pathToFileURL } from 'node:url'

import { programVersion } from '../../../coworkers/worker/version'
import { GATES, jobPages, sitJobs, type GateDef, type Hall } from './gates'
import { loadHidden } from './hidden'
import { Lanes } from './lanes'
import { MARKS } from './marks'
import { realModel } from './model'
import { notReady, sizeOf, standIn } from './rehearse'
import { keepPages, keepResult, lastResult, type ExamResult, type GateResult } from './results'
import { settings, type Settings } from './settings'

const now = (): string => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 19)

export async function runGates(gates: readonly GateDef[], h: Hall): Promise<{ gates: GateResult[]; stoppedAt: string | null }> {
  const done: GateResult[] = []
  for (const g of gates) {
    h.say(`gate: ${g.title}`)
    const began = Date.now()
    // A gate that breaks down is a broken gate, never a skipped one.
    const v = await g.run(h).catch((e: unknown) => ({ ok: false, text: `the gate itself broke: ${String(e instanceof Error ? e.stack ?? e.message : e).slice(0, 1500)}`, numbers: {} }))
    done.push({ id: g.id, title: g.title, seconds: (Date.now() - began) / 1000, ...v })
    if (!v.ok) return { gates: done, stoppedAt: g.id }
  }
  return { gates: done, stoppedAt: null }
}

export async function runExam(s: Settings = settings(), say: (line: string) => void = (l) => { process.stdout.write(`${now().slice(11)} ${l}\n`) }): Promise<{ result: ExamResult; text: string; file: string }> {
  const at = now()
  const hidden = loadHidden()
  const model = realModel()
  if (s.commit === 'unknown') throw new Error('the commit is not known, so the numbers would prove nothing: set COWORKERS_EXAM_COMMIT')
  const unknown = s.only?.filter((x) => !GATES.some((g) => g.id === x)) ?? []
  if (unknown.length > 0) throw new Error(`no such gate: ${unknown.join(', ')}. There are: ${GATES.map((g) => g.id).join(', ')}`)
  const gates = GATES.filter((g) => !s.only || s.only.includes(g.id))
  const lanes = await Lanes.open(s.lanes)
  try {
    const r = await runGates(gates, { lanes, worker: s.worker, model, hidden, say })
    const result: ExamResult = {
      at, commit: s.commit, program: programVersion(), worker: s.workerName, set: hidden?.name ?? 'open', whole: gates.length === GATES.length, ...r,
      settings: { runs: MARKS.runs, 'risky runs': MARKS.risky.runs, faults: MARKS.faults, 'model reads': MARKS.contextTokens, lanes: s.lanes, 'real model': model !== null },
    }
    return { result, ...keepResult(s.out, result) }
  } finally { await lanes.close() }
}

/** Every job once, in every arm, over the wire to a stand-in. Says whether the real run can start, and how big it is. */
export async function rehearse(s: Settings, say: (line: string) => void, setting = process.env.COWORKERS_EXAM_MODEL ?? ''): Promise<{ ready: boolean; text: string }> {
  const place = await standIn()
  const preset = setting.split('#')[2] ?? ''
  // The lanes read the setting themselves, so it points at the stand-in before they start.
  process.env.COWORKERS_EXAM_MODEL = `${place.address}#stand-in#${preset}`
  let lanes: Lanes | null = null
  try {
    const hidden = loadHidden()
    lanes = await Lanes.open(s.lanes)
    const lines = await sitJobs({ lanes, worker: 'model', model: realModel(), hidden, say, runs: 1 }, 'model', ['team', 'alone', 'straight', 'faults'], 'rehearsal')
    const pages = jobPages(lines)
    const wrong = notReady(lines, place.asked(), pages)
    const folder = `rehearsal-${now().slice(0, 16).replace('T', '-').replace(':', '')}`
    const text = [
      `Rehearsal for ${s.workerName}, commit ${s.commit}: ${wrong.length === 0 ? 'READY' : 'NOT READY'}. The model itself was asked nothing.`, `${lines.length} jobs were sat over the wire, ${place.asked()} questions reached the stand-in, ${Object.keys(pages).length} pages were written.`,
      ...wrong.slice(0, 20).map((x) => `- ${x}`), '', ...sizeOf(lastResult(s.out, { worker: 'careful', set: hidden?.name ?? 'open', at: now() }) ?? lastResult(s.out, { worker: 'careful', set: 'open', at: now() })), '',
      'The real run is the same command without COWORKERS_EXAM_CHECK.', '',
    ].join('\n')
    keepPages(s.out, folder, { ...pages, 'read-me.txt': text })
    return { ready: wrong.length === 0, text }
  } finally { process.env.COWORKERS_EXAM_MODEL = setting; await lanes?.close(); place.stop() }
}

async function main(): Promise<void> {
  const s = settings()
  if (s.rehearse) { const r = await rehearse(s, (l) => { process.stdout.write(`${l}\n`) }); process.stdout.write(`\n${r.text}`); process.exit(r.ready ? 0 : 1) }
  const { result, text, file } = await runExam()
  process.stdout.write(`\n${text}\nkept in ${file}.txt\n`)
  process.exit(result.stoppedAt ? 1 : 0)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e: unknown) => { process.stderr.write(`${String(e instanceof Error ? e.stack : e)}\n`); process.exit(2) })

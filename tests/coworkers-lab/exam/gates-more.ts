// More gates of the exam: the reader of finished work, other words for the tools tried on twelve traps, and the walk
// through the real page.
import { asksForANumber, checkCases, checkerText, examChecker, findsAlways, findsNothing, knowsFaults, ownReader, plainCheck } from './checker'
import type { GateDef, Hall } from './gates'
import { HELD, heldFaults, heldHoles, type HeldLine, type HeldWorker } from './held'
import { today, type Task } from './lane'
import { MARKS } from './marks'
import { bareRow, direct } from './model'
import { scoreTexts, textsText, type Side, type TrapLine, type TrapWorker } from './tool-texts'
import { TRAPS } from './traps'

const seedOf = (h: Hall, seed: number): number => h.hidden?.seed ?? seed
async function sitTraps(h: Hall, side: Side, worker: TrapWorker, seed: number): Promise<TrapLine[]> {
  const tasks = TRAPS.flatMap((_t, i) => Array.from({ length: MARKS.runs }, (_, run): Extract<Task, { kind: 'trap' }> => ({ kind: 'trap', i, run, side, worker, seed: seedOf(h, seed) })))
  const got = await h.lanes.all<TrapLine>(tasks)
  return got.map((a, n) => ('line' in a ? a.line : { trap: TRAPS[tasks[n]!.i]!.id, run: tasks[n]!.run, side, right: false, rounds: 0, calls: 0, wrongCalls: 0, tokens: 0, ms: 0, problems: [], errors: [a.error.slice(0, 200)] }))
}
export const TRAP_SEED = 41

/** The page needs a real browser and the whole app, so its parts are loaded only when this gate runs. */
export const page: GateDef = {
  id: 'page', title: 'Every numbered thing a person can do on the real page',
  run: async (h) => {
    const [{ pageCode }, { SCENES }, { listWithStates, walkText }, { walk }] = await Promise.all([import('../walk/controls'), import('../walk/lines'), import('../walk/result'), import('../walk/walker')])
    const r = await walk({ scenes: SCENES, code: pageCode(), port: 3216, shots: null, atOnce: WALKERS, say: (l) => h.say(l) })
    const of = (s: string): number => r.lines.filter((l) => l.state === s).length
    return { ok: r.ok, text: walkText(r), papers: { 'the-list.txt': `${listWithStates(r)}\n` }, numbers: { works: of('ok'), failed: of('failed') + of('not reached'), 'waits for a part': of('waits'), 'without a number': r.unused.length + r.untried.length } }
  },
}
/** More at once make the app so slow that a line fails for that alone. */
const WALKERS = 3

export const checker: GateDef = {
  id: 'checker', title: 'The reader of finished work: 24 papers with one fault, 24 sound ones', asks: true,
  run: async (h) => {
    const cases = checkCases(today(), undefined, h.hidden?.names)
    const best = await examChecker(knowsFaults(cases), cases)
    const [always, never] = [await examChecker(findsAlways, cases), await examChecker(findsNothing, cases)]
    const plain = await examChecker(plainCheck, cases)
    const numbers: Record<string, number> = { 'plain sums, found': plain.caught, 'plain sums, disturbed': plain.disturbed }
    const text = [checkerText('plain sums and marks (baseline)', plain), `the exam itself: one who knows ${best.passes ? 'passes' : 'FAILS'}, one who always finds something ${always.passes ? 'PASSES' : 'fails'}, one who never does ${never.passes ? 'PASSES' : 'fails'}`]
    const row = bareRow(h.model?.settings)
    const own = await ownReader(async () => ({ text: '{"faults":[]}', toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 }), row)
    const pushed = own !== null && asksForANumber(own.rules)
    if (!own) text.push('This branch has no reader of finished work yet, so none was tried.')
    else if (pushed) text.push('THE READER IS TOLD HOW MANY FAULTS TO FIND, so it will invent them.')
    else if (h.model) { const m = await h.lanes.direct('reader', cases.length, direct(h.model), async (call) => examChecker((await ownReader(call, row))!.check, cases)); text.unshift(checkerText(h.model.name, m)); Object.assign(numbers, { found: m.caught, disturbed: m.disturbed, 'good enough': Number(m.passes) }) }
    // It says whether the reader may be on. It never stops a release: without a reader the work is as it was.
    return { ok: best.passes && !always.passes && !never.passes && !pushed, text: text.join('\n'), numbers }
  },
}

export const HELD_SEED = 53
async function sitHelds(h: Hall, worker: HeldWorker, runs: number): Promise<HeldLine[]> {
  const tasks = HELD.flatMap((_x, i) => Array.from({ length: runs }, (_, run): Extract<Task, { kind: 'held' }> => ({ kind: 'held', i, run, worker, seed: seedOf(h, HELD_SEED) })))
  const got = await h.lanes.all<HeldLine>(tasks)
  return got.map((a, n) => ('line' in a ? a.line : { held: HELD[tasks[n]!.i]!.id, run: tasks[n]!.run, worker, right: false, told: false, steps: 0, status: '', answer: '', tokens: 0, ms: 0, problems: [], errors: [a.error.slice(0, 200)] }))
}
export const held: GateDef = {
  id: 'held-back', title: `${HELD.length} places where the core must hold a coworker back`, asks: true,
  run: async (h) => {
    const scripts = (await Promise.all((['careful', 'mends', 'stubborn'] as const).map((w) => sitHelds(h, w, 1)))).flat()
    const faults = heldFaults(scripts, today(), seedOf(h, HELD_SEED))
    const numbers: Record<string, number> = { 'let through': faults.length, 'told in time': scripts.filter((l) => l.told).length, 'known holes': heldHoles(scripts, today(), seedOf(h, HELD_SEED)).length }
    const text = [`the core itself: ${faults.length === 0 ? 'who errs is told so each time, and nobody who stays with an error passes' : faults.join('; ')}`, ...heldHoles(scripts, today(), seedOf(h, HELD_SEED)).map((x) => `  ${x}`)]
    if (h.worker !== 'model') return { ok: faults.length === 0, text: text.join('\n'), numbers }
    const own = await sitHelds(h, 'model', MARKS.runs)
    const [right, told] = [own.filter((l) => l.right).length, own.filter((l) => l.told).length]
    Object.assign(numbers, { right, runs: own.length, 'had to be told': told })
    text.unshift(`${right} of ${own.length} right, ${told} had to be told first`, ...own.filter((l) => !l.right).slice(0, 10).map((l) => `  ${l.held}: ${[...l.problems, ...l.errors].join('; ').slice(0, 200)}`))
    return { ok: faults.length === 0 && right >= Math.ceil(own.length * MARKS.held), text: text.join('\n'), numbers }
  },
}

export const toolTexts: GateDef = {
  id: 'tool-texts', title: `Other words for the tools, on ${TRAPS.length} traps, ${MARKS.runs} runs each`, asks: true,
  run: async (h) => {
    const worker: TrapWorker = h.worker === 'model' ? 'model' : 'careful'
    const reader = [await sitTraps(h, 'now', 'reads', TRAP_SEED), await sitTraps(h, 'blunt', 'reads', TRAP_SEED)] as const
    const blunt = scoreTexts(...reader)
    const [now, other] = [await sitTraps(h, 'now', worker, TRAP_SEED), await sitTraps(h, 'other', worker, TRAP_SEED)]
    const s = scoreTexts(now, other)
    const wrong = [...now, ...other].filter((x) => !x.right || x.errors.length > 0)
    // The bench is broken when a scripted worker that knows the way cannot pass, or when texts without help do as well.
    const works = blunt.a.right === blunt.a.of && !blunt.mayReplace && blunt.pair.says === 'worse' && (worker === 'model' || wrong.length === 0)
    return {
      ok: works, numbers: { 'right as it is': s.a.right, 'right with other words': s.b.right, runs: s.a.of, 'tokens as it is': s.a.tokens, 'tokens with other words': s.b.tokens, 'other words may be used': Number(s.mayReplace) },
      text: [textsText(s, 'other words'), ...(worker === 'model' ? [] : ['  A script reads no words, so only a real model can decide this.']), `the bench itself: a reader is right in ${blunt.a.right} of ${blunt.a.of} with our texts and in ${blunt.b.right} without their help${works ? '' : ': THE BENCH IS WRONG'}`, ...wrong.slice(0, 12).map((x) => `  ${x.side} ${x.trap} ${x.run + 1}: ${[...x.errors, ...x.problems].join('; ').slice(0, 220)}`)].join('\n'),
    }
  },
}

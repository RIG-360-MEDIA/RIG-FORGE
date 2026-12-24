// The third round of engine rules: many things in one call, reads that need a yes, answers that go in circles, room for
// one turn, what the person sees beside a question, and what must not fade when a long talk is made short.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import test from 'node:test'

import { strangeFigures, tokensOf, type Line } from '@/lib/coworkers/fold'
import type { Thing } from '@/lib/coworkers/coverage'
import { done, FIN, T, TOOLS, World, type Ask, type Out } from './engine-world'

const FILES: Thing[] = Array.from({ length: 8 }, (_x, i) => ({ id: `f${i + 1}`, name: `Sheet A-10${i + 1}.pdf` }))
const many = (ids: readonly string[], more: Record<string, unknown> = {}): Out => [['many.read', { tool: 'files__read', each: ids.map((id) => ({ id })), ...more }]]
const toolNames = (a: Ask): string[] => (a.ask.tools ?? []).map((t) => t.name)

test('one call for many: each is its own step, what failed stands at the end, and all count as read', async () => {
  const seen: Array<Record<string, unknown>> = []
  const w = new World((a) => (a.n === 1 ? many(FILES.map((f) => f.id)) : 'All sheets are read; f3 could not be opened.'), (_n, a) => { seen.push(a); if (a.id === 'f3') throw new Error('unreadable'); return { text: `area of ${String(a.id)}: 12.5` } }, { files: FILES, goal: 'Read all sheets.' })
  w.covers = (_n, a) => ({ opened: [FILES.find((f) => f.id === a.id)!] })
  const answer = done(await w.run())
  assert.ok(toolNames(w.asks[0]!).includes('many__read'), 'offered with eight files at hand')
  assert.equal(w.ran.length, 7)
  assert.equal(seen.length, 8)
  const text = w.asks[1]!.last
  assert.match(text, /^Done for 7 of 8\. 1 did not work/)
  assert.match(text, /\[t1c1\] \{"id":"f1"\}\narea of f1: 12\.5|\[t1c1\] \{"id":"f1"\}\n\{"text":"area of f1: 12\.5"\}/)
  assert.match(text, /Did not work:\n<data>\n\[t1c3\] \{"id":"f3"\}: unreadable/)
  assert.match(answer, /read 7 of 8/)
  // A second run after a crash does nothing twice and says the same.
  const ran = w.ran.length
  assert.equal(done(await w.run()), answer)
  assert.equal(w.ran.length, ran)
})

test('one call for many is not offered when there is little to read, and never for anything but reading', async () => {
  const few = new World(() => 'ok', undefined, { files: FILES.slice(0, 5) })
  await few.run()
  assert.ok(!toolNames(few.asks[0]!).includes('many__read'))
  const bad: Array<[Out, RegExp]> = [
    [[['many.read', { tool: 'mail__send', each: [{ id: 'a' }] }]], /Nothing was done\. mail__send is not a tool that only reads/],
    [[['many.read', { tool: 'files__make', each: [{ id: 'a' }] }]], /Nothing was done\. files__make is not/],
    [[['many.read', { tool: 'results__read', each: [{ id: 'a' }] }]], /Nothing was done\. results__read is not/],
    [[['many.read', { tool: 'file__reed', each: [{ id: 'a' }] }]], /Nothing was done\. There is no tool called "file__reed"\. Did you mean files__read/],
    [[['many.read', { tool: 'files__read', each: Array.from({ length: 51 }, () => ({ id: 'f1' })) }]], /That is 51 things\. At most 50/],
    [[['many.read', { tool: 'files__read', each: [] }]], /`each` is empty/],
    [[['many.read', { tool: 'files__read', each: ['f1'] }]], /must be an object/],
    [[['many.read', { each: [{ id: 'a' }] }]], /It needs `tool`/],
  ]
  for (const [out, says] of bad) {
    const w = new World((a) => (a.n === 1 ? out : 'It did not work.'), undefined, { files: FILES })
    await w.run()
    assert.match(w.asks[1]!.last, says)
    assert.deepEqual(w.ran, [])
  }
})

test('two calls for many in one turn never share a step id, and one turn has its limit', async () => {
  const keys: string[] = []
  const ids = Array.from({ length: 40 }, (_x, i) => `f${i}`)
  const w = new World((a) => (a.n === 1 ? [...(many(ids) as Array<[string, unknown]>), ...(many(ids.map((i) => `${i}b`)) as Array<[string, unknown]>), ...(many(ids.map((i) => `${i}c`)) as Array<[string, unknown]>)] : 'Fine.'), (_n, _a, key) => { keys.push(key); return { ok: true } }, { files: FILES })
  await w.run()
  assert.equal(keys.length, 80)
  assert.equal(new Set(keys).size, 80)
  assert.ok(!keys.some((k) => ['t1c0', 't1c1', 't1c2'].includes(k)), 'the calls themselves keep their own numbers')
  assert.match(w.asks[1]!.last, /too much for one step\. Do at most 17 now/)
})

test('many long results in one call stay inside the room for one turn, and each can be read on by its own step', async () => {
  const w = new World((a) => (a.n === 1 ? many(FILES.map((f) => f.id)) : 'Fine.'), () => ({ text: 'wall and door '.repeat(5000) }), { files: FILES, contextTokens: 32_000 })
  await w.run()
  const text = w.asks[1]!.last
  assert.ok(tokensOf(text) < 32_000 * 0.4, `${tokensOf(text)} tokens`)
  assert.match(text, /more characters\)/)
  assert.match(text, /Read one whole with results__read and the step in brackets/)
})

test('a yes needed in the middle of many: the job waits, then goes on without doing any twice', async () => {
  const w = new World((a) => (a.n === 1 ? many(FILES.map((f) => f.id)) : 'Fine.'), undefined, { files: FILES })
  w.asksFor = (_n, a) => a.id === 'f2' || a.id === 'f6'
  const first = await w.run()
  assert.equal(first.state, 'waiting')
  const end = done(await w.end())
  assert.equal(w.ran.length, 8)
  assert.match(end, /^Fine\./)
  assert.match(w.asks[1]!.last, /^Done for all 8\./)
})

test('two reads side by side and only the second needs a yes: the job waits for it, and the model never sees an empty result', async () => {
  for (const which of [['1'], ['2'], ['1', '2']]) {
    const w = new World((a) => (a.n === 1 ? [['web.read', { id: '1' }], ['web.read', { id: '2' }]] : 'Both pages are read.'), (_n, a) => ({ page: `page ${String(a.id)}` }))
    w.asksFor = (_n, a) => which.includes(String(a.id))
    const first = await w.run()
    assert.equal(first.state, 'waiting', which.join())
    assert.deepEqual([...(first as { actionIds: string[] }).actionIds].sort(), which.map((x) => `t1c${Number(x) - 1}`))
    assert.equal(w.asks.length, 1, 'the model is not asked before the yes')
    await w.yes()
    assert.match(done(await w.run()), /Both pages/)
    const results = w.asks[1]!.ask.messages.filter((m) => m.role === 'tool').map((m) => m.text)
    assert.ok(results[0]!.includes('page 1') && results[1]!.includes('page 2'))
  }
})

test('the results of one turn together leave room: the long one gives way, the short one stays whole', async () => {
  const w = new World((a) => (a.n === 1 ? [['files.read', { id: 'long1' }], ['files.read', { id: 'short' }], ['files.read', { id: 'long2' }], ['files.read', { id: 'long3' }], ['files.read', { id: 'long4' }]] : 'Fine.'), (_n, a) => ({ text: a.id === 'short' ? 'The date is 5 May 2027.' : `start of ${String(a.id)} ${'wall and door '.repeat(4000)} the total is 8,40,000` }), { contextTokens: 24_000 })
  await w.run()
  const got = w.asks[1]!.ask.messages.filter((m) => m.role === 'tool').map((m) => m.text)
  assert.ok(got.reduce((n, t) => n + tokensOf(t), 0) < 24_000 * 0.4)
  assert.ok(got[1]!.includes('The date is 5 May 2027.') && !got[1]!.includes('not shown'))
  assert.ok(got[0]!.includes('start of long1'))
})

test('many long results of one turn get less room each than one alone, and all get the same', async () => {
  const long = (_n: string, a: Record<string, unknown>) => ({ text: `start of ${String(a.id)} ${'wall and door '.repeat(4000)}` })
  const sizes = async (count: number): Promise<number[]> => {
    const w = new World((a) => (a.n === 1 ? Array.from({ length: count }, (_x, i): [string, unknown] => ['files.read', { id: `f${i}` }]) : 'Fine.'), long, { contextTokens: 24_000 })
    await w.run()
    return w.asks[1]!.ask.messages.filter((m) => m.role === 'tool').map((m) => m.text).filter((x) => x.includes('start of f')).map((x) => x.length)
  }
  const [alone] = await sizes(1)
  const together = await sizes(8)
  assert.ok(together.length >= 4)
  for (const n of together) assert.ok(n < alone! * 0.75, `${n} of ${alone}`)
  assert.ok(Math.max(...together) - Math.min(...together) < 200)
  // Shared out before they go into the talk. Left to the emergency cut, four would fill it and eight would each lose nearly all.
  for (const n of await sizes(4)) assert.ok(n < alone! * 0.8, `${n} of ${alone}`)
  for (const n of together) assert.ok(n > alone! * 0.3, `${n} of ${alone}`)
})

test('a long result shows its end too, where totals and dates stand; the gap counts as not read', async () => {
  const w = new World((a) => (a.n === 1 ? [['files.read', { id: 'f1' }]] : 'The total is 8,40,000.'), () => `Tender\n${'some clause of the tender \n'.repeat(3000)}Total: 8,40,000\nSigned 5 May 2027`, { files: [{ id: 'f1', name: 'boq.pdf' }], goal: 'What is the total?' })
  w.covers = () => ({ opened: [{ id: 'f1', name: 'boq.pdf', span: { from: 0, to: 81_050, of: 81_050 } }] })
  const answer = done(await w.run())
  assert.match(w.asks[1]!.last, /^Done \(step t1c0\)\.\n<data>\nTender/)
  assert.match(w.asks[1]!.last, /characters are not shown here …\]\n[^]*Total: 8,40,000\nSigned 5 May 2027\n<\/data>/)
  assert.match(answer, /Only in part: boq\.pdf/)
})

test('an answer that goes in circles is ended at the first round, kept, and gone on from', async () => {
  const round = 'The wall is 230 mm thick and stands on the north side of the plot.\n'
  const w = new World((a) => (a.n === 1 ? { text: `The gate faces east.\n${round.repeat(40)}`, finish: 'length' } : 'The roof is flat.'))
  const answer = done(await w.run())
  assert.equal(answer.split('230 mm').length - 1, 1)
  assert.ok(answer.includes('The gate faces east.') && answer.includes('The roof is flat.'))
  assert.match(w.asks[1]!.last, /began to write the same thing again and again/)
  assert.equal(w.asks[1]!.ask.strong, true)
})

test('a call that was cut off is never run and never passes in silence, also beside a whole call or some words', async () => {
  const cut = '{"id":"a very lo'
  const beside = new World((a) => (a.n === 1 ? { calls: [['files.read', { id: '1' }], ['files.make', cut]], finish: 'length' } : 'Fine.'))
  await beside.run()
  assert.deepEqual(beside.ran, ['files.read'])
  assert.match(beside.asks[1]!.last, /last tool call was cut off[^]*did not run/)
  const words = new World((a) => (a.n === 1 ? { text: 'I make the file now.', calls: [['files.make', cut]], finish: 'length' } : 'I could not make it.'))
  assert.match(done(await words.run()), /could not make it/)
  assert.deepEqual(words.ran, [])
  assert.match(words.asks[1]!.last, /cut off/)
})

test('only thinking and no answer: told so, and asked to think less', async () => {
  const w = new World((a) => (a.n === 1 ? { text: '<think>hmm, the wall, the door, the wall</think>' } : 'The wall is north.'))
  assert.equal(done(await w.run()), 'The wall is north.')
  assert.match(w.asks[1]!.last, /Only your thinking came/)
  assert.equal(w.asks[1]!.ask.think, 'light')
  const cut = new World((a) => (a.n === 1 ? { text: '<think>hmm, the wall, the door', finish: 'length' } : 'The wall is north.'))
  assert.equal(done(await cut.run()), 'The wall is north.')
  assert.match(cut.asks[1]!.last, /thinking took all the room/)
})

test('a tool that was never connected is named under the answer by the program; one that worked later is not', async () => {
  const tools = TOOLS.map((t) => (t.gateName === 'web.read' ? { ...t, title: 'Web pages' } : t))
  const w = new World((a) => (a.n === 1 ? [['web.read', { id: '1' }]] : 'Here is what I know.'), () => { throw new Error('not-connected') }, { tools })
  assert.match(done(await w.run()), /Not connected, so not used for this answer: Web pages\.$/)
  let n = 0
  const later = new World((a) => (a.n <= 2 ? [['web.read', { id: String(a.n) }]] : 'Here is what I know.'), () => { if (n++ === 0) throw new Error('not-connected'); return { ok: true } }, { tools })
  assert.ok(!done(await later.run()).includes('Not connected'))
})

test('an id that is almost right: the nearest known ones are named, nothing is run on a guess', async () => {
  const w = new World((a) => (a.n === 1 ? [['files.read', { id: 'Sheet A-103' }]] : 'It is there.'), () => { throw new Error('no-such-file') }, { files: FILES })
  await w.run()
  assert.match(w.asks[1]!.last, /The nearest that this job knows:\n<data>\n\[\{"id":"f\d","name":"Sheet A-10\d\.pdf"\}/)
  assert.ok(w.asks[1]!.last.includes('Sheet A-103.pdf'))
  assert.equal(w.ran.length, 0)
  const other = new World((a) => (a.n === 1 ? [['files.read', { id: 'Sheet A-103' }]] : 'It is there.'), () => { throw new Error('unreadable') }, { files: FILES })
  await other.run()
  assert.ok(!other.asks[1]!.last.includes('nearest'), 'only when the thing was not found')
})

test('from half of its steps on it hears how many are gone, only after a result, and near the end to finish', async () => {
  const w = new World((a) => (a.n < 10 ? [['web.read', { id: String(a.n) }]] : 'Done.'), undefined, { maxTurns: 10 })
  await w.run()
  const notes = w.asks.map((a) => a.note)
  assert.ok(!notes[3]!.includes('steps are used'), 'the fourth still has more than half')
  assert.match(notes[4]!, /5 of 10 steps are used\.$/)
  assert.ok(!notes[4]!.includes('Bring it to an end'))
  assert.match(notes[7]!, /8 of 10 steps are used\. Bring it to an end now/)
})

test('what it wrote beside a question reaches the person before the question does; a helper’s words do not', async () => {
  const model = (a: Ask): Out => (a.n === 1 ? { text: 'The two drawings differ: 230 mm and 200 mm.', calls: [['person.ask', { id: 'which' }]] } : 'I used 230 mm.')
  const w = new World(model)
  assert.equal((await w.run()).state, 'waiting')
  assert.deepEqual(w.told.map((x) => x.text), ['The two drawings differ: 230 mm and 200 mm.'])
  await w.run()
  assert.equal(w.told.length, 1)
  await w.yes()
  assert.equal(done(await w.run()), 'I used 230 mm.')
  const helper = new World(model, undefined, { from: 'coworker' })
  await helper.run()
  assert.deepEqual(helper.told, [])
  const silent = new World((a) => (a.n === 1 ? [['person.ask', { id: 'which' }]] : 'ok'))
  await silent.run()
  assert.deepEqual(silent.told, [], 'nothing is made up when it wrote nothing')
})

test('"I did it myself": the coworker does not do it again, does not call it open, and the check knows', async () => {
  const w = new World((a) => (a.n === 1 ? [['mail.send', { id: 'to Ravi' }]] : a.n === 2 ? 'The mail to Ravi went out from you.' : [FIN]))
  await w.run()
  w.no('t1c0', 'sent it from my phone', 'done-by-person')
  assert.equal(done(await w.run()), 'The mail to Ravi went out from you.')
  assert.match(w.asks[1]!.last, /did this themselves\. Do not do it again[^]*sent it from my phone/)
  const check = w.asks.find((a) => /check it once/.test(a.last))!
  assert.match(check.last, /What really ran:\n- mail\.send .*\(the person did it\): done/)
  assert.ok(!check.last.includes('What did not work'))
})

test('refused because the person already said no: told to leave it', async () => {
  const w = new World((a) => (a.n <= 2 ? [['mail.send', { id: 'x' }]] : 'Not sent, as you wished.'))
  await w.run()
  w.no('t1c0')
  await w.run()
  w.no('t2c0', undefined, 'said-no')
  await w.run()
  assert.match(w.asks[2]!.last, /already said no to exactly this[^]*were not asked again/)
})

const HEADS = ['What was asked', 'Done so far', 'Decided', 'Facts to keep', 'Not checked', 'Still open']
const account = (lines: Partial<Record<string, string[]>> = {}): string => HEADS.map((h) => `## ${h}\n${(lines[h] ?? ['none']).map((l) => `- ${l}`).join('\n')}`).join('\n')
/** Reads page after page, so the talk has to be made short more than once. */
const reader = (fold: (a: Ask, times: number) => Out, pages = 60): World => {
  // By key: a request that is made again after a kill is the same one, not a further one.
  const folds: string[] = []
  const nth = (key: string): number => { if (!folds.includes(key)) folds.push(key); return folds.indexOf(key) + 1 }
  return new World((a) => (a.key.startsWith('f') ? fold(a, nth(a.key.replace(/r$/, ''))) : a.n <= pages ? { text: 'what I noticed on it '.repeat(80), calls: [['files.read', { id: String(a.n) }]] } : 'ok'), (_n, a) => ({ text: `Sheet ${String(a.id)}. ${'the wall and the door of the plan '.repeat(90)} Cost ${1000 + Number(a.id)}.` }), { contextTokens: 16_000, maxTurns: 200, tools: [...TOOLS, T('results.find', 'R')] })
}

test('an account with a missing part or a made-up figure is written once more, with the fault named; then it counts', async () => {
  const w = reader((a, times) => (times > 1 ? account() : a.key.endsWith('r') ? account({ 'Facts to keep': ['Cost 1001'] }) : '## What was asked\nx\n## Done so far\ny\n## Facts to keep\n- Cost 77,123\n## Still open\nz'), 14)
  await w.run()
  const again = w.asks.find((a) => /^f\d+r$/.test(a.key))!
  assert.match(again.last, /These headings are missing: Decided, Not checked/)
  assert.match(again.last, /figures stand nowhere in the talk: 77,123/)
  const next = w.asks[w.asks.indexOf(again) + 1]!
  assert.ok(next.all.includes('- Cost 1001') && !next.all.includes('77,123'))
})

test('a second account that is no better is not taken, and a wrong figure is marked for good', async () => {
  const first = account({ 'Facts to keep': ['Cost 77,123', 'the good first account'] })
  const w = reader((a) => (a.key.endsWith('r') ? account({ 'Facts to keep': ['Cost 88,456 and 99,789'] }) : first), 14)
  await w.run()
  const last = w.asks.at(-1)!.all
  assert.ok(last.includes('the good first account') && !last.includes('88,456'))
  assert.match(last, /could not find these figures in the talk, so do not use them: 77,123/)
})

test('a made-up figure stays marked however often the talk is folded, until it is really read somewhere', async () => {
  const first = account({ 'Facts to keep': ['Cost 77,123', 'the good first account'] })
  const MARK = /do not use them: [^)]*77,123/
  const w = reader((a) => (a.key.endsWith('r') ? account({ 'Facts to keep': ['Cost 88,456 and 99,789'] }) : first), 30)
  await w.run()
  assert.ok(new Set(w.asks.filter((a) => a.key.startsWith('f')).map((a) => parseInt(a.key.slice(1), 10))).size >= 4, 'folded again and again')
  const shown = w.asks.filter((a) => a.key.startsWith('t') && a.all.includes('Cost 77,123'))
  assert.ok(shown.length > 15)
  assert.deepEqual(shown.filter((a) => !MARK.test(a.all)).map((a) => a.key), [])
  // One that the talk later names is an ordinary figure from then on.
  const line = (text: string, more: Partial<Line> = {}): Line => ({ m: { role: 'user', text }, ...more })
  const old = line('folded', { short: 'Cost 77,123' })
  assert.deepEqual(strangeFigures('Cost 77,123', [old], ['77,123']), ['77,123'])
  assert.deepEqual(strangeFigures('Cost 77,123', [old, { m: { role: 'assistant', text: 'So it costs 77,123.' } }], ['77,123']), ['77,123'], 'the coworker saying it again proves nothing')
  assert.deepEqual(strangeFigures('Cost 77,123', [old, line('The bill says 77123 rupees.')], ['77,123']), [])
})

test('a decision outlives every later account, also when the model forgets it; what was open may go', async () => {
  const w = reader((_a, times) => (times === 1 ? account({ Decided: ['The person chose Kota stone over marble because of the price'], 'Not checked': ['The plinth height is taken from the old plan'], 'Still open': ['Ask Meera about the staircase railing'] }) : account()), 60)
  await w.run()
  const folds = w.asks.filter((a) => /^f\d+$/.test(a.key))
  assert.ok(folds.length >= 3, `${folds.length} folds`)
  const last = w.asks.at(-1)!.all
  assert.match(last, /chose Kota stone over marble because of the price/)
  assert.match(last, /plinth height is taken from the old plan/)
  assert.ok(!last.includes('staircase railing'))
  assert.equal(last.split('Kota stone').length - 1, 1, 'and stands there once')
  assert.match(last, /use results__find without a step/)
})

test('killed at every point of a fold with a second try: the same end', async () => {
  const make = (): World => reader((a, times) => (times > 1 ? account() : a.key.endsWith('r') ? account({ Decided: ['Kota stone was chosen by the person'] }) : 'nothing useful'), 14)
  const whole = make()
  const want = done(await whole.run())
  const wanted = whole.asks.map((a) => a.key)
  for (let at = 8; at < 90; at += 3) {
    const w = make()
    w.left = at
    try { await w.run() } catch (e) { assert.equal((e as Error).message, 'killed') }
    w.left = Infinity
    assert.equal(done(await w.run()), want)
    assert.deepEqual([...new Set(w.asks.map((a) => a.key))], wanted)
  }
})


const SHELF = { first: ['web.read', 'files.read', 'team.ask', 'plan.set'], about: {}, start: 6 }
const shelfTools = [...TOOLS, T('team.again', 'D'), T('team.stop', 'D'), T('results.find', 'R')]

test('tools that need a reason come with it: ticking with a plan, stopping with a helper, reading again with a cut result', async () => {
  const seen = async (out: Out, tool: () => unknown = () => ({ ok: true })): Promise<[string[], string[]]> => {
    const w = new World((a) => (a.n === 1 ? out : 'ok'), tool, { tools: shelfTools, shelf: SHELF })
    await w.run()
    return [toolNames(w.asks[0]!), toolNames(w.asks[1]!)]
  }
  const fresh = (p: [string[], string[]]): string[] => p[1].filter((n) => !p[0].includes(n))
  assert.deepEqual(fresh(await seen([['plan.set', { steps: [{ what: 'a' }, { what: 'b' }] }]])), ['plan__tick'])
  assert.deepEqual(fresh(await seen([['files.read', { id: '1' }]], () => ({ text: 'wall '.repeat(9000) }))), ['results__read', 'results__find'])
  assert.deepEqual(fresh(await seen([['files.read', { id: '1' }]])), [])
  const helper = new World((a) => (a.n === 1 ? [['team.ask', { coworker: 'w04', task: 'x' }]] : 'ok'), () => ({ jobId: 'kid' }), { tools: shelfTools, shelf: SHELF })
  await helper.run()
  assert.deepEqual(toolNames(helper.asks[1]!).filter((n) => !toolNames(helper.asks[0]!).includes(n)), ['team__again', 'team__stop'])
})

test('when results are put away to save room, reading them again is in sight from that very step', async () => {
  const w = new World((a) => (a.n <= 40 ? [['files.read', { id: String(a.n) }]] : 'ok'), (_n, a) => ({ text: `Sheet ${String(a.id)}. ${'the wall and the door '.repeat(100)}` }), { tools: shelfTools, shelf: SHELF, contextTokens: 16_000 })
  await w.run()
  const first = w.asks.findIndex((a) => a.all.includes('put away to save room'))
  assert.ok(first > 0)
  assert.ok(!w.asks.slice(0, first + 1).some((a) => a.key.startsWith('f')), 'nothing was folded yet')
  assert.ok(!toolNames(w.asks[first - 1]!).includes('results__read'))
  assert.ok(toolNames(w.asks[first]!).includes('results__read'))
})

test('opening a group works also when the model writes the call as text', async () => {
  const w = new World((a) => (a.n === 1 ? '<tool_call>{"name":"tools__open","arguments":{"group":"files"}}</tool_call>' : 'ok'), undefined, { tools: shelfTools, shelf: SHELF })
  assert.equal(done(await w.run()), 'ok')
  assert.match(w.asks[1]!.last, /Open from your next step on: files__make/)
})

test('open groups keep their places when one of them is used again', async () => {
  const w = new World((a) => ([[['tools.open', { group: 'files' }]], [['tools.open', { group: 'mail' }]], [['files.make', { id: 'x' }]]] as Out[])[a.n - 1] ?? 'ok', undefined, { tools: shelfTools, shelf: SHELF })
  await w.run()
  assert.deepEqual(toolNames(w.asks[3]!), toolNames(w.asks[2]!))
  assert.ok(toolNames(w.asks[2]!).indexOf('files__make') < toolNames(w.asks[2]!).indexOf('mail__send'))
})

test('the same read brings the same: it stands in the talk once, a changed one is shown', async () => {
  let text = `The lobby is 40 sqm. ${'wall and door '.repeat(60)}`
  const w = new World((a) => { if (a.n === 3) text = text.replace('40', '55'); return a.n <= 3 ? [['files.read', { id: 'plan' }]] : 'ok' }, () => ({ text }))
  await w.run()
  assert.match(w.asks[2]!.last, /^Done \(step t2c0\)\. It brought the same as step t1c0, word for word\. That stands above\./)
  assert.ok(w.asks[3]!.last.includes('55 sqm'))
  assert.equal(w.asks[3]!.all.split('40 sqm').length - 1, 1)
  const small = new World((a) => (a.n <= 2 ? [['files.read', { id: 'plan' }]] : 'ok'), () => ({ text: 'short' }))
  await small.run()
  assert.ok(small.asks[2]!.last.includes('short'), 'a short one is simply shown')
})

test('what was put away since is shown again in full: "it stands above" is only said when it does', async () => {
  const page = (id: string): string => `Page ${id}: the lobby is 40 sqm. ${`wall ${id} and door `.repeat(120)}`
  let again = 0
  const w = new World((a) => {
    if (again > 0) return 'Fine.'
    if (a.all.includes('put away to save room') && !/Page first: the lobby/.test(a.all)) { again = a.n; return [['files.read', { id: 'first' }]] }
    return a.n > 40 ? 'Fine.' : [['files.read', { id: a.n === 1 ? 'first' : `p${a.n}` }]]
  }, (_n, a) => ({ text: page(String(a.id)) }), { tools: shelfTools, shelf: SHELF, contextTokens: 16_000 })
  await w.run()
  assert.ok(again > 2, 'the first page was put away')
  const after = w.asks.find((a) => a.n === again + 1)!
  const got = after.ask.messages.filter((m) => m.role === 'tool').at(-1)!.text
  assert.ok(got.includes('Page first: the lobby is 40 sqm.') && !got.includes('That stands above'), got.slice(0, 300))
})

test('a figure nobody wrote and nothing holds goes back once; if it stays, the program says so under the answer', async () => {
  const w = new World((a) => (a.n === 1 ? [['files.read', { id: 'bylaw' }]] : 'The front setback is 4.5 m and the FSI is 2.5.'), () => ({ text: 'FSI: 2.5 for plots up to 500 sqm.' }), { goal: 'What may I build?' })
  const answer = done(await w.run())
  assert.match(w.asks[2]!.last, /stand in nothing you read, and nobody wrote them[^]*\n- 4\.5 m, in: The front setback is 4\.5 m and the FSI is 2\.5\./)
  assert.ok(!/2\.5, in:/.test(w.asks[2]!.last))
  assert.equal(w.asks.length, 3, 'asked once, not again and again')
  assert.ok(answer.endsWith('Not found in anything read for this job, so worked out or not checked: 4.5 m.'))
})

test('the line goes when the coworker looks it up or takes it out', async () => {
  const looksUp = new World((a) => (a.n === 1 ? [['files.read', { id: '1' }]] : a.n === 3 ? [['files.read', { id: '2' }]] : 'The setback is 4.5 m.'), (_n, a) => ({ text: a.id === '2' ? 'Setback 4.5 m' : 'nothing about it 77' }))
  assert.ok(!done(await looksUp.run()).includes('Not found in anything'))
  const takesOut = new World((a) => (a.n === 1 ? [['files.read', { id: '1' }]] : a.n === 2 ? 'The setback is 4.5 m.' : 'The file does not say the setback.'), () => ({ text: 'x 77' }))
  assert.equal(done(await takesOut.run()).split('\n')[0], 'The file does not say the setback.')
  assert.ok(!done(await takesOut.run()).includes('4.5'))
})

test('what the coworker wrote itself is no source: not in its own file, not in what it sent, not found again', async () => {
  const w = new World((a) => (a.n === 1 ? [['files.read', { id: '1' }]] : a.n === 2 ? [['files.make', { id: 'fee 18.5%' }]] : a.n === 3 ? [['results.read', { step: 't2c0' }]] : 'I made the file. The fee is 18.5%.'), (n) => (n === 'files.read' ? { text: 'no fee here' } : { made: 'fee 18.5%' }))
  assert.match(done(await w.run()), /not checked: 18\.5%\.$/)
})

test('the person’s words, a later message, the day of today and a helper’s source count; a helper’s own doubt goes on', async () => {
  const own = new World(() => 'At a rate of 7.25% on 40 lakh the fee is 2,90,000.', undefined, { goal: 'Fee at a rate of 7.25% on Rs 40 lakh?' })
  assert.ok(!done(await own.run()).includes('Not found'))
  const later = new World((a) => { if (a.n === 1) { later.say('Our rate is 6.75%'); return [['files.read', { id: '1' }]] } return 'The rate is 6.75%.' }, () => ({ text: 'x' }))
  assert.ok(!done(await later.run()).includes('Not found'))
  for (const doubt of [false, true]) {
    const w = new World((a) => (a.n === 1 ? [['team.ask', { coworker: 'w04', task: 'x' }]] : 'The setback is 4.5 m.'), (n) => (n === 'team.collect' ? { answer: `Setback 4.5 m.${doubt ? '\n\nNot found in anything read for this job, so worked out or not checked: 4.5 m.' : ''}`, did: [] } : { jobId: 'kid' }), { tools: shelfTools })
    assert.equal(done(await w.run()).includes('not checked: 4.5 m'), doubt)
  }
})

test('a chat with nothing read is left alone, except for rules, rates and prices', async () => {
  const plain = new World(() => 'Make the table 1.8 m long.', undefined, { goal: 'How long should our table be?' })
  assert.equal(done(await plain.run()), 'Make the table 1.8 m long.')
  assert.equal(plain.asks.length, 1)
  const rule = new World(() => 'The minimum stair width is 1.5 m.', undefined, { goal: 'How wide is a stair?' })
  assert.match(done(await rule.run()), /not checked: 1\.5 m\.$/)
  assert.equal(rule.asks.length, 2)
})

test('when making the talk short brought little, it is not done again at every step', async () => {
  const long = HEADS.map((h) => `## ${h}\n${Array.from({ length: 20 }, () => `- the wall and the door of the plan stand where they stood ${'and so on '.repeat(6)}`).join('\n')}`).join('\n')
  const w = new World((a) => (a.key.startsWith('f') ? long : a.n <= 40 ? { text: 'noticed '.repeat(80), calls: [['files.read', { id: String(a.n) }]] } : 'ok'), (_n, a) => ({ text: `Sheet ${String(a.id)}. ${'the wall and the door '.repeat(60)}` }), { contextTokens: 16_000 })
  await w.run()
  const folds = new Set(w.asks.filter((a) => /^f\d/.test(a.key)).map((a) => a.key.replace(/r$/, ''))).size
  assert.ok(folds >= 1 && folds <= 6, String(folds))
})

// The fifth round: what the red team of the core found in the engine, the plan, the watchers and the letters of an answer.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import test from 'node:test'

import type { EngineTool } from '@/lib/coworkers/engine'
import { callInCircles, PieceWatch } from '@/lib/coworkers/model-client'
import { askedHash, sameHash, whomHashes } from '@/lib/coworkers/same'
import { wrongScript } from '@/lib/coworkers/script'
import { hostOf } from '@/lib/coworkers/site-rest'
import { ToolShelf } from '@/lib/coworkers/tool-shelf'
import { FINDING_FIRST, stepsNote } from '@/lib/coworkers/words'
import { done, FIN, T, TOOLS, World, type Ask, type Out } from './engine-world'

const LONG = 'The doors on the first floor are 780 mm wide and the stretcher needs 900 mm. '.repeat(8)
const texts = (a: Ask): string => a.ask.messages.map((m) => m.text).join('\n')

// --- the answer and the call that ends the job --------------------------------------------------------------------------

test('the answer is taken from where it was written: beside the call, in it, or before the check', async () => {
  const made: Out = [['files.make', { id: 'hours' }]]
  const fin = (text: string, answer?: string): Out => ({ text, calls: [['job.finish', { state: 'done', ...(answer === undefined ? {} : { answer }) }]] })
  const REPORT = `The store is open from 7:30 to 16:45. ${'It is closed on Tuesday. '.repeat(30)}`.trim()
  const cases: Array<[string, Out, Out, string]> = [
    ['beside it, and kept after the check', fin('The hours are in the file.'), fin('Confirmed, closing the job now.', 'same'), 'The hours are in the file.'],
    ['in the call', fin('', 'The hours are in the file.'), fin('', 'same'), 'The hours are in the file.'],
    ['in the call, with a remark beside it', fin('Closing now.', 'The hours are in the file.'), fin('', 'Same.'), 'The hours are in the file.'],
    ['a report beside it, a summary in it', fin(REPORT, 'The hours are in the file.'), fin('All right.', 'same'), REPORT],
    ['changed after the check, beside it', fin('The hours are in the file.'), fin('The hours are in the file. Tuesday is closed.'), 'The hours are in the file. Tuesday is closed.'],
    ['changed after the check, in the call', fin('The hours are in the file.'), fin('One thing was missing.', 'The hours are in the file. Tuesday is closed.'), 'The hours are in the file. Tuesday is closed.'],
  ]
  for (const [name, first, second, want] of cases) {
    const w: World = new World((a): Out => (a.n === 1 ? made : a.n === 2 ? first : second))
    assert.equal(done(await w.end()), want, name)
    assert.equal(w.asks.length, 3, `${name}: no extra round`)
  }
  // "same" before there was any answer is no answer.
  const none = new World((a) => (a.n === 1 ? made : a.n === 2 ? fin('', 'same') : 'The hours are in the file.'))
  assert.equal(done(await none.end()), 'The hours are in the file.')
  // A promise is not kept as the answer.
  const promise = new World((a) => (a.n === 1 ? made : a.n === 2 ? 'I will now write the file.' : fin('The file is made.', 'same')))
  assert.equal(done(await promise.end()), 'The file is made.')
})

test('a word on what it is about to do, beside the call that ends the job, is not the answer', async () => {
  const fin = (text: string): Out => ({ text, calls: [['job.finish', { state: 'done' }]] })
  const w = new World((a) => (a.n === 1 ? [['web.read', { id: 'hours' }]] : a.n === 2 ? fin("Two things changed. I'll name the old and new ones before finishing.") : fin('The store opens early now, before it opened late.')))
  assert.equal(done(await w.end()), 'The store opens early now, before it opened late.')
  assert.match(texts(w.asks.at(-1)!), /Write the answer itself, whole/)
  // Said once: a coworker that means it is not held for ever.
  const again = new World((a) => (a.n === 1 ? [['web.read', { id: 'hours' }]] : fin('Done. I will look again on Monday.')))
  assert.match(done(await again.end()), /look again on Monday/)
})

test('the last check names what was looked up too, so it is not looked up again', async () => {
  const w = new World((a) => (a.n === 1 ? [['web.read', { id: 'hours' }]] : a.n === 2 ? [['files.make', { id: 'hours' }]] : 'The hours are in the file.'))
  done(await w.end())
  assert.match(texts(w.asks.at(-1)!), /What you looked up or read:\n- web\.read [^\n]*hours[^\n]*: done/)
})

// --- telling the person ---------------------------------------------------------------------------------------------

test('a long finding beside a call that simply runs reaches the person at once; a short remark does not', async () => {
  const w = new World((a) => (a.n === 1 ? { text: LONG, calls: [['web.read', { id: 'a' }]] } : a.n === 2 ? { text: 'One more.', calls: [['web.read', { id: 'b' }]] } : 'Two doors are too narrow.'))
  done(await w.end())
  assert.deepEqual(w.told.map((x) => x.text.slice(0, 20)), [LONG.slice(0, 20)])
  await w.run()
  assert.equal(w.told.length, 1, 'not twice after a restart')
  const helper = new World((a) => (a.n === 1 ? { text: LONG, calls: [['web.read', { id: 'a' }]] } : 'Two.'), undefined, { from: 'coworker' })
  await helper.end()
  assert.deepEqual(helper.told, [], 'a helper speaks to the one that asked')
})

test('a question right after reading is held back once, until the person is told what was found', async () => {
  const ask: [string, unknown] = ['person.ask', { id: 'which door?' }]
  const read: Out = [['web.read', { id: 'a' }], ['web.read', { id: 'b' }]]
  const w = new World((a) => (a.n === 1 ? read : a.n === 2 ? [ask] : a.n === 3 ? { text: 'Two doors are too narrow.', calls: [ask] } : 'Fine.'))
  const r = await w.run()
  assert.equal(r.state, 'waiting')
  assert.ok(texts(w.asks[2]!).includes(FINDING_FIRST))
  assert.deepEqual(w.told.map((x) => x.text), ['Two doors are too narrow.'])
  // A question that was written before anything was read cannot say what was found: it is not held back for that.
  const together = new World((a) => (a.n === 1 ? { text: 'I look at both, and need to know which door.', calls: [...(read as Array<[string, unknown]>), ask] } : 'Fine.'))
  assert.equal((await together.run()).state, 'waiting')
  assert.equal(together.asks.length, 1)
  const stubborn = new World((a) => (a.n === 1 ? read : [ask]))
  assert.equal((await stubborn.run()).state, 'waiting', 'only once: then the question is asked anyway')
  assert.equal(stubborn.asks.length, 3)
  for (const first of [[['web.read', { id: 'a' }]] as Out, { text: 'Both say 780 mm.', calls: [['web.read', { id: 'a' }], ['web.read', { id: 'b' }]] } as Out]) {
    const straight = new World((a) => (a.n === 1 ? first : { text: a.n === 2 && !Array.isArray(first) ? 'So:' : '', calls: [ask] }))
    assert.equal((await straight.run()).state, 'waiting')
    assert.equal(straight.asks.length, 2)
  }
  const atOnce = new World(() => ({ text: 'I look at both doors and then ask.', calls: [...(read as Array<[string, unknown]>), ask] }))
  assert.deepEqual([(await atOnce.run()).state, atOnce.asks.length], ['waiting', 1], 'it spoke in this very turn')
})

test('after eight rounds of nothing but reading it writes down what it knows', async () => {
  const w = new World((a) => (a.n <= 9 ? [['web.read', { id: `p${a.n}` }]] : 'Read.'), (_n, args) => ({ text: `page ${String(args.id)}` }))
  done(await w.end())
  assert.ok(!/only read for/.test(texts(w.asks[7]!)))
  assert.match(texts(w.asks[8]!), /You have only read for 8 rounds/)
  const talks = new World((a) => (a.n <= 9 ? { text: a.n === 5 ? LONG : '', calls: [['web.read', { id: `p${a.n}` }]] } : 'Read.'), (_n, args) => ({ text: `page ${String(args.id)}` }))
  done(await talks.end())
  assert.ok(!/only read for/.test(texts(talks.asks.at(-1)!)), 'one that wrote its finding down is left alone')
})

// --- plan and proof -------------------------------------------------------------------------------------------------

const PLAN = { steps: [{ what: 'Read the tender' }, { what: 'Send the summary to Ravi' }, { what: 'Send the summary to Meena' }] }
test('a step that sends is not done because it is ticked: there must be such a send, one for each', async () => {
  const w = new World((a) => (a.n === 1 ? [['plan.set', PLAN]] : a.n === 2 ? [['plan.tick', { step: 1, state: 'done' }], ['plan.tick', { step: 2, state: 'done' }]]
    : a.n === 3 ? [['mail.send', { to: ['ravi@x.in'] }], ['plan.tick', { step: 2, state: 'done' }], ['plan.tick', { step: 3, state: 'done' }]]
    : a.n === 4 ? [['mail.send', { to: ['meena@x.in'] }], ['plan.tick', { step: 3, state: 'done' }]] : { text: 'Both have it.', calls: [FIN] }))
  done(await w.end())
  assert.match(texts(w.asks[2]!), /Not marked as done: "Send the summary to Ravi"\. The record shows nothing that was sent/)
  const third = texts(w.asks[3]!)
  assert.match(third, /Not marked as done: "Send the summary to Meena"\. The record shows fewer such steps/)
  assert.ok(!/Not marked as done: "Send the summary to Ravi"/.test(third.slice(third.indexOf('ravi@x.in'))), 'a send of the same turn counts')
  assert.deepEqual(w.ran.filter((n) => n === 'plan.tick').length, 3)
  await w.run()
})

test('"Tell Asha" in the plan of a job of Asha is ticked without a send; in a job of Ravi it is not', async () => {
  const run = async (personName: string): Promise<string> => {
    const w = new World((a) => (a.n === 1 ? [['plan.set', { steps: [{ what: 'Tell Asha the page is open so she signs in herself', needs: 'nothing' }] }]] : a.n === 2 ? [['plan.tick', { step: 1, state: 'done' }]] : { text: 'The page is open.', calls: [FIN] }), undefined, { personName })
    await w.end()
    return texts(w.asks[2]!)
  }
  assert.doesNotMatch(await run('Asha Rao'), /Not marked as done/)
  assert.match(await run('Ravi Shah'), /Not marked as done: "Tell Asha the page is open/)
})

test('a new plan that says a send is done already is not taken either, until there is one', async () => {
  const said = (state: string) => ({ steps: [{ what: 'Read the tender', state: 'done' }, { what: 'Send the summary to Ravi', state }] })
  const w = new World((a) => (a.n === 1 ? [['plan.set', said('done')]] : a.n === 2 ? [['mail.send', { to: ['ravi@x.in'] }], ['plan.set', said('done')]] : { text: 'Ravi has it.', calls: [FIN] }))
  done(await w.end())
  assert.match(w.asks[1]!.last, /Not marked as done: "Send the summary to Ravi"/)
  assert.equal(w.ran.filter((n) => n === 'plan.set').length, 1)
})

test('one mail to both is enough for two such steps, and "not possible" always works', async () => {
  const w = new World((a) => (a.n === 1 ? [['plan.set', PLAN]] : a.n === 2 ? [['mail.send', { to: ['ravi@x.in', 'meena@x.in'] }], ['plan.tick', { step: 1, state: 'done' }], ['plan.tick', { step: 2, state: 'done' }], ['plan.tick', { step: 3, state: 'done' }]] : { text: 'Both have it.', calls: [FIN] }))
  done(await w.end())
  assert.equal(w.ran.filter((n) => n === 'plan.tick').length, 3)
  const no = new World((a) => (a.n === 1 ? [['plan.set', PLAN]] : a.n === 2 ? [2, 3, 1].map((step): [string, unknown] => ['plan.tick', { step, state: step === 1 ? 'done' : 'not-possible' }]) : { text: 'No address.', calls: [FIN] }))
  done(await no.end())
  assert.equal(no.ran.filter((n) => n === 'plan.tick').length, 3)
})

test('"it was sent" at the end is shown by a send only, and the job keeps which step shows what', async () => {
  const plan = { steps: [{ what: 'Do it' }], finishedWhen: ['The summary was sent to Ravi', 'The date is checked'] }
  const run = (first: string) => new World((a) => (a.n === 1 ? [['plan.set', plan]] : a.n === 2 ? [['web.read', { id: 'n' }], ['mail.send', { to: ['ravi@x.in'] }], ['plan.tick', { step: 1, state: 'done' }]]
    : { text: 'Ravi has it.', calls: [['job.finish', { state: 'done', proof: [{ line: 1, step: first }, { line: 2, step: 't2c0' }] }]] }))
  const good = await run('t2c1').end()
  assert.deepEqual(good.state === 'done' && good.shownBy, [{ what: 'The summary was sent to Ravi', step: 't2c1' }, { what: 'The date is checked', step: 't2c0' }])
  const w = run('t2c0')
  const wrong = await w.end()
  assert.match(done(wrong), /Not proved by anything it did: The summary was sent to Ravi/)
  assert.deepEqual(wrong.state === 'done' && wrong.shownBy, [{ what: 'The date is checked', step: 't2c0' }])
  assert.match(texts(w.asks.at(-1)!), /this needs a step that sends something; these were done already: t2c1 \(mail\.send\)/)
  const none = new World((a) => (a.n === 1 ? [['plan.set', plan]] : a.n === 2 ? [['web.read', { id: 'n' }], ['plan.tick', { step: 1, state: 'done' }]] : { text: 'It is ready.', calls: [['job.finish', { state: 'done', proof: [{ line: 1, step: 't2c0' }, { line: 2, step: 't2c0' }] }]] }))
  await none.end()
  assert.match(texts(none.asks.at(-1)!), /this needs a step that sends something; the record shows nothing that was sent/)
})

test('an undo that was itself taken back counts as done again', async () => {
  const w = new World((a) => (a.n === 1 ? [['mail.send', { to: ['ravi@x.in'] }]] : 'I have sent the mail to Ravi.'))
  assert.ok(!/check/.test(done(await w.end())))
  w.say('Taken back.', { news: { step: 't1c0', state: 'failed', undone: true } })
  assert.match(done(await w.end()), /Forge's check/)
  w.say('Put back.', { news: { step: 't1c0', state: 'done', again: true } })
  assert.ok(!/Forge's check/.test(done(await w.end())))
})

// --- long work ------------------------------------------------------------------------------------------------------

test('work that still finds new things goes on past the limit, twice at most; work that does not, ends there', async () => {
  const run = (fresh: boolean) => new World((a) => (a.key.startsWith('last') ? 'I read a lot.' : { text: a.n % 7 ? '' : LONG, calls: [['web.read', { id: `p${a.n}` }]] }), (_n, args) => (fresh ? { text: `page ${String(args.id)}` } : { text: Number(String(args.id).slice(1)) % 5 === 0 ? `page ${String(args.id)}` : 'same' }), { maxTurns: 20 })
  const long = run(true)
  const end = await long.end()
  assert.equal(end.state === 'stopped' && end.why, 'too-many-turns')
  assert.equal(long.ran.length, 20 + 30 + 30)
  assert.match(texts(long.asks[20]!), /you may go on for a while/)
  const short = run(false)
  await short.end()
  assert.equal(short.ran.length, 20)
})

test('the steps the whole job has left are told when they run out first', () => {
  assert.equal(stepsNote(5, 60, 100), '')
  assert.equal(stepsNote(5, 60, 16), '')
  assert.match(stepsNote(5, 60, 15), /only 15 more steps/)
  assert.match(stepsNote(5, 60, 1), /only 1 more step\./)
  assert.match(stepsNote(59, 60, 5), /^59 of 60 steps are used\. Bring/)
})

// --- tools that change ----------------------------------------------------------------------------------------------

const NEW = T('drive.find', 'R')
const later = (tools: EngineTool[], from = 3, instructions = 'I am a test.') => [{ from, tools, instructions }]
test('a tool that was connected during the job is seen from the next round on, and one that is gone is not offered', async () => {
  const w = new World((a) => (a.n === 1 ? [['web.read', { id: 'a' }]] : a.n === 2 ? [['drive.find', { id: 'x' }]] : 'Found.'), undefined, { later: later([...TOOLS.filter((t) => t.gateName !== 'files.make'), NEW]) })
  done(await w.end())
  const seen = (i: number): string[] => (w.asks[i]!.ask.tools ?? []).map((t) => t.name)
  assert.ok(!seen(0).includes('drive__find') && seen(1).includes('drive__find'))
  assert.ok(seen(0).includes('files__make') && !seen(1).includes('files__make'))
  assert.match(texts(w.asks[1]!), /Your tools have changed\. New: drive__find\. Not there any more: files__make\./)
  assert.deepEqual(w.ran, ['web.read', 'drive.find'])
  await w.run()
})

test('only the words of a tool or the instructions changed: nothing is said about it, and the old steps read as before', async () => {
  const w = new World((a) => (a.n === 1 ? [['web.read', { id: 'a' }]] : 'Found.'), undefined, { later: later(TOOLS.map((t) => ({ ...t, description: `${t.description}, better` })), 3, 'I am a better test.') })
  done(await w.end())
  assert.ok(!/tools have changed/.test(texts(w.asks[1]!)))
  assert.match(w.asks[0]!.system, /I am a test\./)
  assert.match(w.asks[1]!.system, /I am a better test\./)
})

test('a group the coworker opened is still in sight after its tools changed during the job', async () => {
  const far = ['a', 'b', 'c', 'd'].map((x) => T(`pc.${x}`, 'R'))
  const tools = [T('web.read', 'R'), T('files.read', 'R'), ...far, T('drive.read', 'R')]
  const shelf = { first: ['web.read', 'files.read'], about: {}, start: 3 }
  const w: World = new World((a): Out => (a.n === 1 ? [['tools.open', { group: 'pc' }]] : a.n === 2 ? [['pc.a', { id: 'x' }]] : a.n === 3 ? [['pc.b', { id: 'y' }]] : 'Found.'), undefined, { tools, shelf, later: [{ from: 5, tools: [...tools, NEW], shelf, instructions: 'I am a test.' }] })
  done(await w.end())
  const seen = (i: number): string[] => (w.asks[i]!.ask.tools ?? []).map((t) => t.name)
  assert.ok(!seen(0).includes('pc__b') && seen(1).includes('pc__b'))
  assert.ok(seen(2).includes('pc__b'), 'the tools are new from here on, the group is still open')
  assert.deepEqual(w.ran, ['pc.a', 'pc.b'])
})

test('groups that were open stay open when the tools change', () => {
  const shelf = { first: ['web.read'], about: {}, start: 3 }
  const all = [T('web.read', 'R'), T('mail.read', 'R'), T('mail.send', 'S'), T('pc.list', 'R'), T('plan.tick', 'D')]
  const a = new ToolShelf(all, shelf)
  a.openGroup('mail')
  a.need('plan.tick')
  const b = new ToolShelf([...all, T('mail.find', 'R')], shelf).carryOn(a)
  assert.deepEqual(b.shown.map((t) => t.gateName), ['web.read', 'plan.tick', 'mail.read', 'mail.send', 'mail.find'])
  assert.deepEqual(new ToolShelf(all.filter((t) => !t.gateName.startsWith('mail')), shelf).carryOn(a).shown.map((t) => t.gateName), ['web.read', 'pc.list', 'plan.tick'])
})

test('a call for many things brings the group of its tool into sight, and the opener is known by its near names', async () => {
  const far = [T('drive.read', 'R', true), T('drive.find', 'R'), ...['a', 'b', 'c', 'd'].map((x) => T(`pc.${x}`, 'R'))]
  const shelf = { first: ['web.read', 'files.read'], about: {}, start: 6 }
  const w = new World((a) => (a.n === 1 ? [['many.read', { tool: 'drive__read', each: [{ id: 'a' }, { id: 'b' }] }]] : a.n === 2 ? [['tools_open', { group: 'pc' }]] : 'Read.'), undefined, { tools: [...TOOLS, ...far], shelf, files: Array.from({ length: 6 }, (_, i) => ({ id: `f${i}`, name: `f${i}.pdf`, kind: 'file' })) as never })
  done(await w.end())
  const seen = (i: number): string[] => (w.asks[i]!.ask.tools ?? []).map((t) => t.name)
  assert.ok(!seen(0).includes('drive__read'))
  assert.ok(seen(1).includes('drive__read') && seen(1).includes('drive__find'), seen(1).join())
  assert.ok(seen(2).includes('pc__a'), 'a small slip in the name of the opener is understood')
})

// --- letters and circles --------------------------------------------------------------------------------------------

test('an answer in the wrong letters is written again', async () => {
  const w = new World((a) => (a.n === 1 ? 'The door width is 780 mm, 请注意 the stretcher needs 900 mm.' : 'The door is 780 mm wide.'))
  assert.equal(done(await w.end()), 'The door is 780 mm wide.')
  assert.match(w.asks[1]!.last, /Chinese letters/)
  const never = new World(() => 'The door 门 is narrow.')
  done(await never.end())
  assert.equal(never.asks.length, 2, 'asked once, not for ever')
})

test('which letters are wrong', () => {
  const hindi = 'दरवाज़े की चौड़ाई सात सौ अस्सी मिलीमीटर है और स्ट्रेचर को नौ सौ मिलीमीटर चाहिए।'
  const english = 'The door is seven hundred and eighty millimetres wide and the stretcher needs nine hundred.'
  assert.match(wrongScript(english, ['दरवाज़े की चौड़ाई कितनी है?'], [])!, /Hindi letters, but your answer is not/)
  assert.match(wrongScript(hindi, ['How wide is the door?'], [])!, /Latin letters/)
  assert.equal(wrongScript(hindi, ['दरवाज़े की चौड़ाई कितनी है?'], []), null)
  assert.equal(wrongScript(english, ['Darwaza kitna chauda hai?'], []), null)
  assert.equal(wrongScript(english, ['इसे अंग्रेज़ी में लिखो: दरवाज़े की चौड़ाई'], []), null, 'asked for English')
  assert.equal(wrongScript(hindi, ['Write this in Hindi'], []), null)
  assert.equal(wrongScript(`File: "${hindi}"`, ['What does the notice say?'], []), null, 'a quote may be in any letters')
  assert.equal(wrongScript('Yes.', ['हाँ या नहीं बताओ मुझे'], []), null, 'too short to tell')
  assert.equal(wrongScript('The name on it is 門.', ['Read it'], ['the plate says 門']), null, 'it stands in what was read')
})

test('a call that writes the same again and again is ended; a long table is not', () => {
  const row = (i: number): string => `["Door ${i}","${700 + i} mm","first floor"],`
  assert.equal(callInCircles('{"rows":['.concat(...Array.from({ length: 400 }, (_, i) => row(i)))), false)
  assert.equal(callInCircles('{"text":"'.concat('The door is too narrow for a stretcher. '.repeat(120))), true)
  assert.equal(callInCircles('{"text":"'.concat('The door is too narrow for a stretcher. '.repeat(60))), false, 'a short stretch may be meant')
  const different = (n: number, from = 0): string => Array.from({ length: n }, (_, i) => `door ${from + i} is ${700 + ((from + i) * 37) % 311} mm; `).join('')
  assert.equal(callInCircles(`{"text":"${different(100).slice(0, 2000).repeat(4)}`), false, 'a big part that comes four times may be a form for four floors')
  const end = different(12, 900).slice(0, 200)
  assert.equal(callInCircles(`{"text":"${different(250)}${end} and ${end}`), false, 'only its last line comes twice')
  const piece = (o: object): string => `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [o] } }] })}\n`
  const w = new PieceWatch()
  w.see(piece({ index: 0, id: 'c', function: { name: 'docs__word', arguments: '{"text":"' } }))
  for (let i = 0; i < 400 && !w.circles; i++) w.see(piece({ index: 0, function: { arguments: 'The door is too narrow. ' } }))
  assert.equal(w.circles, true)
  const table = new PieceWatch()
  table.see(piece({ index: 0, id: 'c', function: { name: 'docs__sheet', arguments: '{"rows":[' } }))
  for (let i = 0; i < 400; i++) table.see(piece({ index: 0, function: { arguments: row(i) } }))
  assert.equal(table.circles, false)
})

test('the coworker hears that its call went round in circles', async () => {
  const w = new World((a) => (a.n === 1 ? { text: '', finish: 'length', circles: true } : 'Made it shorter.'))
  done(await w.end())
  assert.match(w.asks[1]!.last, /tool call began to repeat the same text/)
  const always = new World((a) => (a.key.startsWith('last') ? 'x' : { text: '', finish: 'length', circles: true }))
  const r = await always.end()
  assert.equal(r.state === 'stopped' && r.why, 'empty-answers')
})

// --- the same request -----------------------------------------------------------------------------------------------

test('capitals, spaces and the number of a window do not make another request; other words do', () => {
  const a = { to: 'Ravi@x.in', text: 'The fee is  12 lakh.', window: 4 }
  assert.equal(sameHash('mail', 'send', a, ['window']), sameHash('mail', 'send', { window: 9, text: 'the fee is 12 lakh.\n', to: 'ravi@x.in ' }, ['window']))
  assert.notEqual(sameHash('mail', 'send', a, ['window']), sameHash('mail', 'send', { ...a, text: 'The fee is 11 lakh.' }, ['window']))
  assert.notEqual(sameHash('mail', 'send', a), sameHash('mail', 'draft', a))
  // A detail in every line of a list.
  const move = (seen: string, to = 'C:\\b') => ({ files: [{ from: 'C:\\a', to, seen }], seen })
  assert.equal(sameHash('pc', 'move', move('1'), ['files[].seen', 'seen']), sameHash('pc', 'move', move('2'), ['files[].seen', 'seen']))
  assert.notEqual(sameHash('pc', 'move', move('1'), ['files[].seen']), sameHash('pc', 'move', move('2'), ['files[].seen']), 'the outer one was not named')
  assert.notEqual(sameHash('pc', 'move', move('1'), ['files[].seen', 'seen']), sameHash('pc', 'move', move('1', 'C:\\c'), ['files[].seen', 'seen']))
  assert.notEqual(askedHash('mail', 'send', a), askedHash('mail', 'send', { ...a, window: 5 }), 'what was asked is kept to the letter')
  assert.equal(askedHash('mail', 'send', { a: 1, b: 2 }), askedHash('mail', 'send', { b: 2, a: 1 }))
  assert.equal(askedHash('mail', 'send', { a: '\u0000' }), null)
  const def = (risk: 'S' | 'C') => ({ risk, outgoing: (x: { to: string }) => [{ kind: 'address', value: x.to }, { kind: 'message', value: 'c@x.in' }] }) as never
  assert.equal(whomHashes(def('S'), { to: 'Ravi@x.in' })[0], whomHashes(def('S'), { to: 'ravi@x.in' })[0])
  assert.deepEqual(whomHashes(def('C'), { to: 'ravi@x.in' }), [])
  assert.deepEqual(whomHashes(def('S'), { to: 'https://portal.gov.in/form' }), [], 'a site is a place, not a person')
})

test('www. is the same site', () => assert.equal(hostOf('https://www.Portal.gov.in/a'), hostOf('http://portal.gov.in/b')))

test('the last check names what a helper looked at, with its name, so a right answer is not doubted', async () => {
  const w = new World((a) => (a.n === 1 ? [['team.ask', { coworker: 'w02', task: 'Read my open page' }], ['files.make', { id: 'note' }]] : 'The last day is 5 May.'),
    (n) => (n === 'team.collect' ? { name: 'Browser', finished: true, answer: 'The last day is 5 May.', did: [], looked: ['page.read tender.example/notice'] } : n === 'team.ask' ? { jobId: 'kid' } : { ok: true }), { tools: TOOLS })
  done(await w.end())
  assert.match(texts(w.asks.at(-1)!), /What you looked up or read:\n- Browser, for you: page\.read tender\.example\/notice: done/)
})

test('what our tools are called inside does not reach the person; a coworker that asked still reads it', async () => {
  const says = 'I opened nothing: `files__read` was not needed.'
  const tools = TOOLS.map((t) => (t.gateName.startsWith('files.') ? { ...t, title: 'Files' } : t))
  assert.equal(done(await new World(() => says, undefined, { tools }).run()), 'I opened nothing: Files was not needed.')
  assert.equal(done(await new World(() => says, undefined, { tools, from: 'coworker' }).run()), says)
})

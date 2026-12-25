// The fourth round: gaps found by comparing every studied row with the plan. "Finished when" on the plan, old calls that
// take less room, and calls written as text that are not clear.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import test from 'node:test'

import { factsIn, putAway, talkSize, type Line } from '@/lib/coworkers/fold'
import { newInPlan, planAfter, planNote, planTool } from '@/lib/coworkers/plan'
import { tidyReply } from '@/lib/coworkers/repair'
import { CUT_NOTE, holdsCutNote, shortDetails } from '@/lib/coworkers/short-details'
import { done, FIN, T, TOOLS, World, type Ask, type Out } from './engine-world'

// --- "Finished when" ------------------------------------------------------------------------------------------------

const PLAN = { steps: [{ what: 'Read the tender' }, { what: 'Send the summary' }], finishedWhen: ['Ravi has the summary', 'The closing date is checked on the notice'] }
const fin = (proof?: unknown): [string, unknown] => ['job.finish', { state: 'done', ...(proof ? { proof } : {}) }]
const ticks: Array<[string, unknown]> = [['plan.tick', { step: 1, state: 'done' }], ['plan.tick', { step: 2, state: 'done' }]]
const finishOf = (a: Ask): string => JSON.stringify((a.ask.tools ?? []).find((t) => t.name === 'job__finish')!.parameters)
/** Plan, read, send, then whatever `end` says from turn 4 on. */
const work = (end: (a: Ask) => Out): World => new World((a) => (a.n === 1 ? [['plan.set', PLAN]] : a.n === 2 ? [['web.read', { id: 'notice' }], ['mail.send', { id: 'ravi' }]] : a.n === 3 ? ticks : end(a)))

test('finished when: each line is shown by a step that worked, and then nothing is added', async () => {
  const w = work(() => ({ text: 'Ravi has it.', calls: [fin([{ line: 1, step: 't2c1' }, { line: 2, step: 't2c0' }])] }))
  const r = await w.end()
  assert.ok(!/Not proved/.test(done(r)), done(r))
  assert.ok(!finishOf(w.asks[0]!).includes('proof'), 'not asked for before there is such a plan')
  assert.ok(finishOf(w.asks[1]!).includes('proof'))
})

test('finished when: without a step it is sent back once with the open lines, then the program says what is not proved', async () => {
  const w = work(() => ({ text: 'Ravi has it.', calls: [fin([{ line: 1, step: 't2c1' }])] }))
  const answer = done(await w.end())
  const back = w.asks.at(-1)!.ask.messages.filter((m) => /give in `proof`/.test(m.text))
  assert.equal(back.length, 1)
  assert.match(back[0]!.text, /- 2\. The closing date is checked on the notice/)
  assert.ok(!/- 1\. Ravi has the summary/.test(back[0]!.text), 'what is shown is not asked again')
  assert.match(answer, /Not proved by anything it did: The closing date is checked on the notice/)
  assert.ok(!/Not proved[^]*Ravi has the summary/.test(answer))
})

test('finished when: what a coworker wrote for itself is not told to the person as if something were untrue', async () => {
  const own = { steps: [{ what: 'Read the tender' }], finishedWhen: ['No email sent.', 'Final answer has field/value/source table.', 'No invented project details.', 'Nothing is booked', 'Short list of 2026 changes delivered.', 'Links to official sources given.', 'Table with at least 3 distinct sites, each with price, unit and link.'] }
  const run = async (finishedWhen: string[]): Promise<string> => done(await new World((a) => (a.n === 1 ? [['plan.set', { ...own, finishedWhen }]] : a.n === 2 ? [['web.read', { id: 'notice' }], ['plan.tick', { step: 1, state: 'done' }]] : { text: 'It closes on Friday.', calls: [fin()] })).end())
  assert.doesNotMatch(await run(own.finishedWhen), /Not proved/)
  const mixed = await run(['No email sent.', 'No later change to the closing date', 'The deposit is Rs 40,000 on the notice'])
  assert.match(mixed, /Not proved by anything it did: No later change to the closing date; The deposit is Rs 40,000 on the notice\./)
  assert.doesNotMatch(mixed, /No email sent/)
})

test('stuck: a no of the person to one part is no failure of the job, anything else that is open is', async () => {
  const run = async (notDone: string, more: Array<[string, unknown]> = [], tool?: (name: string) => unknown): Promise<string> => {
    const w = new World((a) => (a.n === 1 ? [['mail.send', { id: 'ravi' }], ['mail.send', { id: 'sunita' }], ...more] : { text: 'Ravi has the message.', calls: [['job.finish', { state: 'stuck', notDone }]] }), tool)
    // The cards may come together or one after the other: the first gets a yes, every later one a no.
    let r = await w.run()
    for (let i = 0; r.state === 'waiting' && i < 5; i++) {
      for (const k of [...w.waiting]) { if (w.ran.includes('mail.send')) w.no(k); else await w.yes([k]) }
      r = await w.run()
    }
    assert.equal(w.ran.filter((x) => x === 'mail.send').length, 1)
    assert.match((r as { answer: string }).answer, /Not done:\n- /)
    return r.state
  }
  assert.equal(await run('Sunita: you said no to it'), 'done')
  assert.equal(await run('Which Sunita do you mean?'), 'stopped', 'a question waits for the person')
  assert.equal(await run('Sunita, and the notice could not be opened', [['web.read', { id: 'notice' }]], (name) => { if (name === 'web.read') throw new Error('timeout'); return { ok: true } }), 'stopped')
})

test('a no without words is told with every reminder until the person writes; a no with words asks for something else', async () => {
  const w = new World((a) => {
    if (a.n === 1) return [['mail.send', { id: 'sunita' }]]
    if (a.n === 4) { w.say('All right, ask me for Sunita once more.'); return [['web.read', { id: '4' }]] }
    return a.n < 7 ? [['web.read', { id: String(a.n) }]] : 'Done.'
  })
  await w.run()
  for (const k of [...w.waiting]) w.no(k)
  await w.run()
  const at = (key: string): string => w.asks.find((a) => a.key === key)!.note
  for (const key of ['t2', 't3', 't4']) assert.match(at(key), /not a new message[^]*said no to this[^]*also not in other words[^]*\n- mail__send [^\n]*sunita/, key)
  assert.doesNotMatch(at('t6'), /said no to this/, 'they wrote again')
})

test('a no with words is not in the reminder: it asks for something else; nor is a no to the plan or to a question', async () => {
  const note = async (call: [string, unknown], words?: string): Promise<string> => {
    const w = new World((a) => (a.n === 1 ? [call] : a.n === 2 ? [['web.read', { id: '2' }]] : 'Done.'))
    w.asksFor = (name) => name === call[0]
    await w.run()
    for (const k of [...w.waiting]) w.no(k, words)
    await w.run()
    return w.asks.find((a) => a.key === 't3')!.note
  }
  assert.match(await note(['mail.send', { id: 'sunita' }]), /said no to this/)
  assert.doesNotMatch(await note(['mail.send', { id: 'sunita' }], 'Put the date in first'), /said no to this/)
  assert.doesNotMatch(await note(['plan.set', { steps: [{ what: 'Read it' }], finishedWhen: ['It is read'] }]), /said no to this/)
})

test('a no to a card that was set aside is in the reminder too, unless it came with words', async () => {
  const note = async (text: string): Promise<string> => {
    const w = new World((a) => {
      if (a.n === 1) return [['files.read', { id: 'x' }]]
      if (a.n === 2) { w.say(text, { news: { step: 't1c0', state: 'failed', aside: true, no: true } }); return [['web.read', { id: '2' }]] }
      return a.n === 3 ? [['web.read', { id: '3' }]] : 'Done.'
    })
    await w.run()
    return w.asks.find((a) => a.key === 't4')!.note
  }
  assert.match(await note('The person said no to it.'), /said no to this[^]*- files__read /)
  assert.doesNotMatch(await note('The person said no to it. They wrote: "later"\nDo what they wrote. If it needs a yes, Forge asks again.'), /said no to this/)
})

test('finished when: a job that only read is sent back too, once', async () => {
  const only = { steps: [{ what: 'Read the tender' }], finishedWhen: ['The closing date is checked on the notice'] }
  const w = new World((a) => (a.n === 1 ? [['plan.set', only]] : a.n === 2 ? [['web.read', { id: 'notice' }], ['plan.tick', { step: 1, state: 'done' }]] : { text: 'It closes on Friday.', calls: [fin()] }))
  const answer = done(await w.end())
  assert.equal(w.asks.at(-1)!.ask.messages.filter((m) => /give in `proof`/.test(m.text)).length, 1)
  assert.equal(w.asks.length, 4)
  assert.match(answer, /Not proved by anything it did: The closing date/)
})

test('finished when: a step that failed, was never there, or is only the plan itself proves nothing', async () => {
  for (const step of ['t9c9', 't1c0', 't3c0', 'the mail', '']) {
    const w = work(() => ({ text: 'All done.', calls: [fin([{ line: 1, step }, { line: 2, step }])] }))
    assert.match(done(await w.end()), /Not proved by anything it did: Ravi has the summary; The closing date/, step)
  }
  const failed = new World((a) => (a.n === 1 ? [['plan.set', { ...PLAN, steps: [{ what: 'Read it', state: 'done' }] }]] : a.n === 2 ? [['web.read', { id: 'x' }]] : { text: 'Done.', calls: [fin([{ line: 1, step: 't2c0' }, { line: 2, step: 't2c0' }])] }), (name) => { if (name === 'web.read') throw new Error('page-broken'); return { ok: true } })
  failed.asksFor = () => false
  assert.match(done(await failed.end()), /Not proved by anything it did/)
})

test('finished when: proof given once counts later too, and small mistakes in its form are understood', async () => {
  let n = 0
  const w = work(() => { n += 1; return { text: 'Ravi has it.', calls: [n === 1 ? fin({ 1: 't2c1' }) : fin([{ line: '2', step: ' T2C0 ' }])] } })
  assert.ok(!/Not proved/.test(done(await w.end())))
})

test('finished when: stands on the card and under the plan; a changed plan keeps the lines, and dropping an agreed one is new', () => {
  const plan = planAfter(null, 'set', PLAN)!
  assert.match(planNote(plan), /Finished when: 1\. Ravi has the summary; 2\. The closing date/)
  assert.deepEqual(planAfter(plan, 'set', { steps: [{ what: 'Other' }] })!.finishedWhen, PLAN.finishedWhen)
  const card = planTool({} as never).actions.set!.summary(PLAN as never)
  assert.match(card, /Finished when:\n- Ravi has the summary\n- The closing date/)
  const next = (finishedWhen?: string[]) => planAfter(null, 'set', { steps: PLAN.steps, ...(finishedWhen ? { finishedWhen } : {}) })!
  assert.equal(newInPlan(plan, next()), false)
  assert.equal(newInPlan(plan, next([...PLAN.finishedWhen].reverse())), false)
  assert.equal(newInPlan(plan, next([PLAN.finishedWhen[0]!])), true, 'an agreed line may not fall away in silence')
  assert.equal(newInPlan(plan, next([...PLAN.finishedWhen, 'More'])), true)
  assert.equal(planAfter(plan, 'set', { steps: PLAN.steps, finishedWhen: ['a', 'b', 'c', 'd'] }), plan, 'four lines are too many')
})

test('without such lines nothing changes: no extra round, no extra words', async () => {
  const w = new World((a) => (a.n === 1 ? [['web.read', { id: 'x' }]] : 'It is there.'))
  assert.equal(done(await w.end()), 'It is there.')
  assert.equal(w.asks.length, 2)
})

// --- old calls ------------------------------------------------------------------------------------------------------

const long = (n: number): string => `The fee is 8,40,000 rupees. ${'word '.repeat(n)}`
const call = (turn: number, args: unknown): Line[] => [
  { m: { role: 'assistant', text: '', toolCalls: [{ id: `t${turn}c0`, name: 'files__make', args: typeof args === 'string' ? args : JSON.stringify(args) }] } },
  { m: { role: 'tool', callId: `t${turn}c0`, text: 'Done.' }, step: `t${turn}c0`, tool: 'files.make' },
]
const argsAt = (l: Line): string => (l.m.role === 'assistant' ? l.m.toolCalls![0]!.args : '')

test('what the coworker wrote in old calls is put away too, in the same shape and with its figures', () => {
  const doc = { name: 'Fee.docx', parts: Array.from({ length: 30 }, (_x, i) => ({ text: `Part ${i} ${'word '.repeat(60)}` })), body: long(3000), n: 7, on: true, none: null }
  const talk: Line[] = [{ m: { role: 'system', text: 'rules' } }, ...call(1, doc), ...[2, 3, 4, 5].flatMap((n) => call(n, { name: `n${n}`, body: 'short' }))]
  const before = JSON.stringify(talk)
  const room = { most: 9000, fixed: 500 }
  const out = putAway(talk, room, true)
  assert.equal(JSON.stringify(talk), before, 'the input is not changed')
  const got = JSON.parse(argsAt(out[1]!)) as Record<string, unknown>
  assert.deepEqual(Object.keys(got), Object.keys(doc), 'the same details')
  assert.deepEqual([got.name, got.n, got.on, got.none], ['Fee.docx', 7, true, null])
  assert.ok(Array.isArray(got.parts) && got.parts.length < 5)
  assert.match(String(got.body), /^The fee is 8,40,000 rupees/)
  assert.ok(argsAt(out[1]!).length < 1500)
  assert.ok(talkSize(out) < talkSize(talk) / 5)
  assert.equal(JSON.stringify(putAway(out, { most: 400, fixed: 0 }, true)[1]), JSON.stringify(out[1]), 'cut once, then still')
  assert.ok(factsIn(out).length >= 0)
})

test('the last calls, short calls and unreadable calls stay as they were', () => {
  const talk: Line[] = [...call(1, `not json ${long(2000)}`), ...call(2, { body: 'short' }), ...[3, 4, 5].flatMap((n) => call(n, { body: long(1500) }))]
  const out = putAway(talk, { most: 7000, fixed: 0 }, true)
  for (const i of [0, 2, 6, 8]) assert.equal(argsAt(out[i]!), argsAt(talk[i]!), `line ${i}`)
})

test('a call that was shortened before stays exactly as it is, however long it still is', () => {
  const part = (n: number): string => `${'word '.repeat(30)}${Array.from({ length: 12 }, (_, i) => `${n}${i}4,500.25`).join(' and ')}`
  const once = shortDetails(JSON.stringify(Object.fromEntries(Array.from({ length: 9 }, (_, n) => [`part${n}`, part(n + 1)]))))
  assert.ok(once.length > 1000 && holdsCutNote(JSON.parse(once)), String(once.length))
  assert.equal(shortDetails(once), once)
})

test('figures that would be lost are named once', () => {
  const s = shortDetails(JSON.stringify({ body: `${'word '.repeat(300)} the retention is 5% and the advance 2,50,000 rupees. ${'word '.repeat(300)}` }))
  assert.match(s, /2,50,000/)
  assert.ok(s.length < 700)
})

test('a shortened old call is never sent on as if it were the text', async () => {
  const w = new World((a) => (a.n === 1 ? [['mail.send', { id: `Dear Ravi, ${CUT_NOTE(4000)}` }]] : a.n === 2 ? [['mail.send', { id: 'Dear Ravi, the whole text.' }]] : 'Sent.'))
  await w.end()
  assert.match(w.asks[1]!.last, /Nothing was done[^]*the whole text again/)
  assert.deepEqual(w.ran, ['mail.send'])
  assert.equal(holdsCutNote({ a: ['x', { b: `y ${CUT_NOTE(12)}` }] }), true)
  assert.equal(holdsCutNote({ a: 'the list […] goes on, 12 more items' }), false)
})

// --- calls written as text ------------------------------------------------------------------------------------------

test('a typed call that names one detail twice is not clear, so it does not run', () => {
  const tidy = (text: string) => tidyReply({ text, toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 } as never, ['mail__send', 'web__read'], []).toolCalls
  for (const t of [
    '<function=mail__send><parameter=to>a@b.example</parameter><parameter=to>c@d.example</parameter></function>',
    '<tool_call>{"name":"mail__send","arguments":{"to":"a@b.example","to":"c@d.example"}}</tool_call>',
    '<tool_call>{"name":"mail__send","arguments":"{\\"to\\":\\"a@b.example\\",\\"to\\":\\"c@d.example\\"}"}</tool_call>',
    '<tool_call>{"name":"mail__send","arguments":{"m":[{"x":1},{"x":2,"x":3}]}}</tool_call>',
    '<tool_call>{"name":"mail__send","arguments":{"\\u0074o":"a","to":"b"}}</tool_call>',
  ]) assert.deepEqual(tidy(t), [], t)
  for (const t of [
    '<tool_call>{"name":"mail__send","arguments":{"to":"a","text":"to: b, \\"to\\": c"}}</tool_call>',
    '<tool_call>{"name":"web__read","arguments":{"list":[{"x":1},{"x":2}],"x":{"x":1}}}</tool_call>',
  ]) assert.equal(tidy(t).length, 1, t)
})

test('several typed calls, one of them a send: none runs, and it is told how to do it', async () => {
  const typed = (name: string, args: unknown): string => `<tool_call>${JSON.stringify({ name, arguments: args })}</tool_call>`
  const w = new World((a) => (a.n === 1 ? { text: typed('web__read', { id: 'x' }) + typed('mail__send', { id: 'ravi' }) } : a.n === 2 ? { text: typed('mail__send', { id: 'ravi' }) } : 'Sent.'))
  await w.end()
  assert.match(w.asks[1]!.last, /Nothing was done[^]*by itself/)
  assert.deepEqual(w.ran, ['mail.send'], 'one alone is clear')
  const reads = new World((a) => (a.n === 1 ? { text: typed('web__read', { id: 'x' }) + typed('web__read', { id: 'y' }) } : 'Read.'))
  await reads.end()
  assert.deepEqual(reads.ran, ['web.read', 'web.read'])
  // Real calls side by side are clear.
  const real = new World((a) => (a.n === 1 ? [['web.read', { id: 'x' }], ['mail.send', { id: 'ravi' }]] : { text: 'Sent.', calls: [FIN] }))
  await real.end()
  assert.deepEqual(real.ran, ['web.read', 'mail.send'])
})

test('finished when: a wrong step as proof of a send is told which send there was, never that nothing was sent', async () => {
  const w = work(() => ({ text: 'Ravi has it.', calls: [fin([{ line: 1, step: 't2c0' }, { line: 2, step: 't2c0' }])] }))
  await w.end()
  const back = w.asks.at(-1)!.ask.messages.find((m) => /give in `proof`/.test(m.text))!.text
  assert.match(back, /1\. Ravi has the summary \(this needs a step that sends something; these were done already: t2c1 \(mail\.send\)[^)]*Do not do it again\)/)
  assert.doesNotMatch(back, /nothing that was sent/)
})

// --- A page only the person can open --------------------------------------------------------------------------------

const SITE = [...TOOLS, T('site.open', 'R'), T('site.look', 'R')]
const HELP = T('person.help', 'D')
/** The kinds the pages have, one after the other. */
const pages = (kinds: string[]) => (name: string): unknown => (name.startsWith('site.') ? { page: 'own:1', kind: kinds.shift() ?? 'page', text: 'x' } : { done: true })
const told = (w: World): number => new Set(w.asks.flatMap((a) => a.ask.messages.map((m, i) => (/waits for the person: only they can sign in/.test(m.text) ? i : -1))).filter((i) => i >= 0)).size

for (const from of ['person', 'coworker'] as const) test(`a page that wants a sign-in is not only written about: the person is asked (${from})`, async () => {
  const w = new World((a) => (a.n === 1 ? [['site.open', { id: 'portal' }]] : /only they can sign in/.test(a.last) ? [['person.help', { id: 'portal' }]] : a.n === 4 ? [['site.look', { id: 'portal' }]] : { text: a.n === 2 ? 'The page is open, please sign in.' : 'The bid is 5 lakh.', calls: [FIN] }), pages(['sign-in', 'page']), { tools: [...SITE, HELP], from } as never)
  const r = await w.end()
  assert.deepEqual(w.ran, ['site.open', 'person.help', 'site.look'])
  assert.equal(told(w), 1)
  assert.match(String((r as { answer?: string }).answer), /5 lakh/)
})

test('it is said once, also when it gives up; a page that is open, or one opened after it, is no reason', async () => {
  const quiet = new World((a) => (a.n === 1 ? [['site.open', { id: 'portal' }]] : { text: 'I am stuck at the sign-in.', calls: [['job.finish', { state: 'stuck' }]] }), pages(['robot-check']), { tools: [...SITE, HELP] })
  await quiet.end()
  assert.equal(told(quiet), 1)
  assert.deepEqual(quiet.ran, ['site.open'])
  const elsewhere = new World((a) => (a.n <= 2 ? [['site.open', { id: `p${a.n}` }]] : { text: 'Found elsewhere.', calls: [FIN] }), pages(['sign-in', 'page']), { tools: [...SITE, HELP] })
  await elsewhere.end()
  assert.equal(told(elsewhere), 0)
  const nobody = new World((a) => (a.n === 1 ? [['site.open', { id: 'portal' }]] : { text: 'It wants a sign-in.', calls: [FIN] }), pages(['sign-in']), { tools: SITE })
  await nobody.end()
  assert.equal(told(nobody), 0, 'without a way to ask, nothing is said')
})

test('the person was asked and the page is still shut: it is said once more, not for ever', async () => {
  const w = new World((a) => (a.n === 1 ? [['site.open', { id: 'portal' }]] : a.n === 2 ? [['person.help', { id: 'portal' }]] : a.n === 3 ? [['site.look', { id: 'portal' }]] : { text: 'Still shut.', calls: [FIN] }), pages(['sign-in', 'session-expired']), { tools: [...SITE, HELP] })
  await w.end()
  assert.equal(told(w), 1)
  assert.deepEqual(w.ran, ['site.open', 'person.help', 'site.look'])
})

test('told, asked, and still shut: told again; asked and not looked at since: nothing is said', async () => {
  const again = new World((a) => (a.n === 1 ? [['site.open', { id: 'portal' }]] : a.n === 3 ? [['person.help', { id: 'portal' }]] : a.n === 4 ? [['site.look', { id: 'portal' }]] : { text: 'Still shut.', calls: [FIN] }), pages(['sign-in', 'sign-in']), { tools: [...SITE, HELP] })
  await again.end()
  assert.equal(told(again), 2)
  const asked = new World((a) => (a.n === 1 ? [['site.open', { id: 'portal' }]] : a.n === 2 ? [['person.help', { id: 'portal' }]] : { text: 'You are signed in.', calls: [FIN] }), pages(['sign-in']), { tools: [...SITE, HELP] })
  await asked.end()
  assert.equal(told(asked), 0)
})

test('a tick that is refused twice says how a step that sends nothing can be written', async () => {
  const w = new World((a) => (a.n === 1 ? [['plan.set', { steps: [{ what: 'Inform the client of the date' }, { what: 'Read it' }] }]] : a.n <= 3 ? [['plan.tick', { step: 1, state: 'done' }]] : { text: 'Not sent.', calls: [['job.finish', { state: 'stuck' }]] }))
  await w.end()
  const refused = w.asks.at(-1)!.ask.messages.map((m) => m.text).filter((l) => /Not marked as done/.test(l))
  assert.equal(refused.length, 2)
  assert.doesNotMatch(refused[0]!, /in other words/)
  assert.match(refused[1]!, /sends nothing to anybody outside, write the plan again with that step in other words/)
})

// --- "Same" after the closing check ---------------------------------------------------------------------------------

/** It sends, says what is not done, is asked to check, does `then`, and answers. */
const twice = async (last: Record<string, unknown>, then?: [string, unknown]): Promise<string> => {
  let ends = 0
  const w = new World((a) => {
    if (a.n === 1) return [['mail.send', { id: 'ravi' }]]
    if (ends === 0) { ends = 1; return { text: 'Ravi has the message.', calls: [['job.finish', { state: 'done', notDone: 'The door count: the tool Stock list was taken away.' }]] } }
    if (then && ends === 1) { ends = 2; return [then] }
    return { text: '', calls: [['job.finish', { state: 'done', ...last }]] }
  })
  return done(await w.end())
}

test('"same" keeps what was said to be not done, and not only the answer', async () => {
  const answer = await twice({ answer: 'same' })
  assert.match(answer, /Ravi has the message/)
  assert.match(answer, /Stock list was taken away/)
  assert.match(await twice({ answer: 'same' }, ['web.read', { id: 'notice' }]), /Stock list was taken away/, 'also when it only looked once more')
})

test('what was not done is not said any more when it was done since, taken back, or a new answer came', async () => {
  assert.doesNotMatch(await twice({ answer: 'same' }, ['mail.send', { id: 'sunita' }]), /Stock list was taken away/, 'something was done')
  assert.doesNotMatch(await twice({ answer: 'same', notDone: '' }), /Stock list was taken away/, 'taken back')
  assert.doesNotMatch(await twice({ answer: 'Ravi has the message, and there are 12 doors.' }), /Stock list was taken away/, 'a new answer')
})

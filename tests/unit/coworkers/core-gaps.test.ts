// Four gaps the attack on the core left: values of the wrong kind, tools too big for the room, a helper cut off while it
// still finds things, and a tool Forge has but this coworker has not.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import test from 'node:test'

import { ASKED_VALUE, askedOnce, askedValue, wrongKinds, type ValueKind } from '@/lib/coworkers/asked-values'
import type { EngineInput, EngineTool } from '@/lib/coworkers/engine'
import { notYours } from '@/lib/coworkers/nearby'
import { ToolShelf } from '@/lib/coworkers/tool-shelf'
import { finishTool } from '@/lib/coworkers/words'
import { done, T, TOOLS, World, type Ask, type Out } from './engine-world'

const texts = (a: Ask): string => a.ask.messages.map((m) => m.text).join('\n')

// --- the kind of a value -------------------------------------------------------------------------------------------------

test('a value is asked for by name and kind; a bare name is text, and Hindi names work', () => {
  assert.deepEqual(['price: number', 'last date:date', 'site visit needed: yes/no', 'note', 'मूल्य: number', 'remarks: text'].map(askedValue), [
    { name: 'price', kind: 'number' }, { name: 'last date', kind: 'date' }, { name: 'site visit needed', kind: 'yes/no' }, { name: 'note', kind: 'text' }, { name: 'मूल्य', kind: 'number' }, { name: 'remarks', kind: 'text' }])
  for (const good of ['price', 'price: number', 'अंतिम तिथि: date']) assert.equal(ASKED_VALUE.safeParse(good).success, true, good)
  for (const bad of ['price: money', ': number', 'a'.repeat(41), 'price: number: date', 'x\ny', 'see "page"']) assert.equal(ASKED_VALUE.safeParse(bad).success, false, bad)
  assert.deepEqual(askedOnce(['price', 'days', 'price: number', 'price: text']), ['price: number', 'days'], 'one line for each name, and the kind is not lost')
})

test('what counts as a figure, a date, a yes or no', () => {
  const good: Array<[ValueKind, string[]]> = [
    ['number', ['1250000', '12,50,000', 'Rs. 12,50,000/-', '₹5 lakh', 'रु. ५,००,०००', '12.5 lakh', '30 days', '2%', '-4', '3.5 m', 'about 40', '1,200 sq m', 'not found', 'N/A']],
    ['date', ['15 January 2027', '15.01.2027', '2027-01-15', '15 जनवरी 2027', '15 January 2027, 5 pm', '29 February 2028', 'Not found.']],
    ['yes/no', ['yes', 'No', 'Yes, on 4 January', 'no: it is not needed', 'हाँ', 'नहीं', 'haan']],
    ['text', ['anything', 'see page 4']],
  ]
  const bad: Array<[ValueKind, string[]]> = [
    ['number', ['see page 4', 'twelve or so, ask them', '12 to 15', '15 January 2027', 'as in clause 4.2', 'high', `5 lakh ${'and more words '.repeat(6)}`]],
    ['date', ['soon', '2027-13-05', '15 January', '31 February 2027', '15.01.2027 or 22.01.2027', '30 days', `the notice says that bids are to be handed in at the latest on 15 January 2027`]],
    ['yes/no', ['maybe', 'nothing', 'not sure', 'it is needed', 'yesterday', 'number 4']],
  ]
  for (const [kind, all] of good) for (const v of all) assert.deepEqual(wrongKinds([`x: ${kind}`], { x: v }), [], `${kind}: ${v}`)
  for (const [kind, all] of bad) for (const v of all) assert.equal(wrongKinds([`x: ${kind}`], { x: v }).length, 1, `${kind}: ${v}`)
  assert.deepEqual(wrongKinds(['price: number'], {}), [], 'one that is missing is asked for elsewhere')
  assert.deepEqual(wrongKinds(['price: number'], { price: 'see page 4' }), ['price: "see page 4" is not one figure, written first, such as 1250000, 12.5 lakh or 30 days (or nil, exempted, free, when that is what the paper says)'])
})

test('the form of the last call says what each value must be; plain names look as before', () => {
  const fields = (give: string[]) => (finishTool(give, true).parameters as unknown as { properties: { values: { required: string[]; properties: Record<string, unknown> } } }).properties.values
  assert.deepEqual(fields(['price']).properties, { price: { type: 'string', maxLength: 2000 } })
  const f = fields(['price: number', 'note'])
  assert.deepEqual(f.required, ['price', 'note'])
  assert.match(JSON.stringify(f.properties.price), /It must be one figure/)
})

const helper = (give: string[], more: Partial<EngineInput> = {}): Partial<EngineInput> => ({ from: 'coworker', give, ...more })
const fin = (values: Record<string, unknown>, answer = 'Here it is.'): Out => ({ text: '', calls: [['job.finish', { state: 'done', answer, values }]] })

test('a value of the wrong kind goes back once, word for word; the second one stands', async () => {
  const w = new World((a) => (a.n === 1 ? fin({ price: 'see page 4', open: true }) : fin({ price: '12.5 lakh', open: true })), undefined, helper(['price: number', 'open: yes/no']))
  const r = await w.end()
  assert.equal(done(r), 'Here it is.')
  assert.deepEqual((r as { values: unknown }).values, { price: '12.5 lakh', open: 'yes' })
  assert.equal(w.asks.length, 2)
  assert.match(w.asks[1]!.all, /Values you gave that are not what was asked for[^\n]*\n- price: "see page 4" is not one figure/)
  assert.doesNotMatch(w.asks[1]!.all, /open: "/)
  const stubborn = new World(() => fin({ price: 'see page 4' }), undefined, helper(['price: number']))
  const s = await stubborn.end()
  assert.equal(stubborn.asks.length, 2, 'said once, not for ever')
  assert.deepEqual((s as { values: unknown }).values, { price: 'see page 4' }, 'nothing is thrown away: the one who asked is told what is wrong with it')
  const honest = new World(() => fin({ price: 'not found' }), undefined, helper(['price: number']))
  await honest.end()
  assert.equal(honest.asks.length, 1)
})

// --- how much room tools take --------------------------------------------------------------------------------------------

const big = (name: string, words: number): EngineTool => ({ ...T(name, 'R'), description: 'long '.repeat(words) })
const shelfOf = (tools: EngineTool[], most: number) => new ToolShelf(tools, { first: ['web.read'], about: {}, start: 3 }, { most, sizeOf: (t) => t.description.length, shorter: (t) => ({ ...t, description: t.description.slice(0, 60) }) })

test('groups that take too much room are put away, the oldest first, and the last one opened always stays', () => {
  const tools = [T('web.read', 'R'), big('a.one', 100), big('b.one', 100), big('c.one', 100), T('d.one', 'R')]
  const small = shelfOf(tools, 1100)
  small.openGroup('a')
  assert.deepEqual(small.openGroup('b')!.closed, [], 'two fit')
  assert.deepEqual(small.openGroup('c')!.closed, ['a'], 'three do not')
  assert.deepEqual(small.shown.map((t) => t.gateName), ['web.read', 'b.one', 'c.one'])
  const tiny = shelfOf(tools, 100)
  assert.deepEqual(tiny.openGroup('a')!.closed, [])
  assert.deepEqual(tiny.openGroup('b')!.closed, ['a'])
  assert.deepEqual(tiny.shown.map((t) => t.gateName), ['web.read', 'b.one'], 'one that is too big by itself can still be used')
  const free = new ToolShelf(tools, { first: ['web.read'], about: {}, start: 3 })
  for (const g of ['a', 'b', 'c']) assert.deepEqual(free.openGroup(g)!.closed, [], 'without a size only the number counts')
})

test('in a job the room of its model decides, and a second run shows the same', async () => {
  const tools = [...TOOLS.slice(0, 3), big('a.one', 1500), big('b.one', 1500), ...Array.from({ length: 12 }, (_, i) => T(`e${i}.one`, 'R'))]
  const shelf = { first: ['web.read'], about: {} }
  const open = (group: string): [string, unknown] => ['tools.open', { group }]
  const seen = async (contextTokens: number): Promise<string[]> => {
    const w = new World((a) => (a.n === 1 ? [open('a')] : a.n === 2 ? [open('b')] : 'Done.'), undefined, { tools, shelf, contextTokens })
    done(await w.end())
    return (w.asks.at(-1)!.ask.tools ?? []).map((t) => t.name).filter((n) => /^[ab]__/.test(n))
  }
  assert.deepEqual(await seen(100_000), ['a__one', 'b__one'])
  assert.deepEqual(await seen(16_000), ['b__one'])
})

// --- a helper that is still finding things ----------------------------------------------------------------------------------

/** Counts the steps down as the gate does, and lends more when asked. */
function lent(steps: number, more: number[], model: (a: Ask) => Out, input: Partial<EngineInput> = {}, tool: (name: string, args: Record<string, unknown>) => unknown = (_n, args) => ({ text: `page ${String(args.id)}` })) {
  const drawn: string[] = []
  let left = steps
  const w: World = new World(model, (name, args, key) => {
    if (name !== 'team.more') return tool(name, args)
    drawn.push(key)
    const n = more.shift()
    if (!n) throw new Error('not enough steps left')
    left += n
    return { steps: n }
  }, { from: 'coworker', ...input })
  w.stepsLeft = () => { left -= 1; return left }
  return { w, drawn, left: () => left }
}

test('it draws more steps before the last are gone, at most twice, and is not told to end while it may', async () => {
  const j = lent(20, [15, 15, 15], (a) => (a.n <= 40 ? [['web.read', { id: `p${a.n}` }]] : 'All read.'))
  assert.equal(done(await j.w.end()), 'All read.')
  assert.equal(j.drawn.length, 2, 'twice and no more')
  assert.match(j.drawn[0]!, /^t\d+m$/)
  const early = j.w.asks.filter((a) => a.n < 25 && /more steps?\. Bring it to an end/.test(a.note))
  assert.deepEqual(early.map((a) => a.n), [], 'it is not hurried while more can come')
  assert.ok(j.w.asks.some((a) => /This job may take only \d+ more steps?\. Bring it to an end/.test(a.note)), 'at the real end it is told')
})

test('at the last step a helper hands over all it found; for a person that is only after much reading, else a few lines', async () => {
  const lastAsk = async (from: 'coworker' | 'person', maxTurns: number, id = ''): Promise<string> => {
    const j = lent(500, [], (a) => (/You must stop now/.test(a.last) ? 'The fee is 500 (P1).' : [['web.read', { id: id || `p${a.n}` }]]), { from, maxTurns })
    const end = await j.w.end()
    assert.equal(end.state, 'stopped')
    return j.w.asks.map((a) => a.last).filter((t) => /You must stop now/.test(t)).at(-1) ?? ''
  }
  assert.match(await lastAsk('coworker', 5), /everything you found that the task asks for[^]*each with its source/)
  assert.match(await lastAsk('person', 20), /At most 900 words/)
  assert.match(await lastAsk('person', 20, 'same'), /at most 120 words/)
})

test('one that goes in circles, only searches, or works for the person gets no more', async () => {
  const same = lent(12, [15], (a) => (a.n <= 8 ? [['web.read', { id: 'same' }]] : 'Nothing.'))
  await same.w.end()
  assert.deepEqual(same.drawn, [])
  const person = lent(12, [15], (a) => (a.n <= 8 ? [['web.read', { id: `p${a.n}` }]] : 'Read.'), { from: 'person' })
  done(await person.w.end())
  assert.deepEqual(person.drawn, [])
  const plenty = lent(100, [15], (a) => (a.n <= 8 ? [['web.read', { id: `p${a.n}` }]] : 'Read.'))
  done(await plenty.w.end())
  assert.deepEqual(plenty.drawn, [], 'and none while there are enough')
})

test('looking everywhere and finding nothing new is not getting on, also when the first looks did find something', async () => {
  const nothing = (_n: string, args: Record<string, unknown>) => ({ text: String(args.id).startsWith('new') ? `page ${String(args.id)}` : 'Nothing here.' })
  const never = lent(12, [15], (a) => (a.n <= 8 ? [['web.read', { id: `p${a.n}` }]] : 'Nothing.'), {}, nothing)
  await never.w.end()
  assert.deepEqual(never.drawn, [])
  const once = lent(18, [15], (a) => (a.n <= 3 ? [['web.read', { id: `new${a.n}` }]] : a.n <= 14 ? [['web.read', { id: `p${a.n}` }]] : 'Nothing more.'), {}, nothing)
  await once.w.end()
  assert.deepEqual(once.drawn, [], 'what it found long ago does not count')
})

test('what it just drew counts at once: the next need is measured with it', async () => {
  const ids = Array.from({ length: 4 }, (_, i) => ({ id: `d${i}` }))
  const j = lent(11, [15, 15], (a) => (a.n <= 3 ? [['web.read', { id: `p${a.n}` }]] : a.n === 4 ? [['many.read', { tool: 'web__read', each: ids }]] : 'Read.'))
  assert.equal(done(await j.w.end()), 'Read.')
  assert.deepEqual(j.drawn, ['t4m'], 'once, not a second time for the four')
})

test('nothing left to lend: asked once, then it comes to an end with what it has', async () => {
  const j = lent(12, [], (a) => (a.n <= 8 ? [['web.read', { id: `p${a.n}` }]] : 'Read what I could.'))
  assert.equal(done(await j.w.end()), 'Read what I could.')
  assert.equal(j.drawn.length, 1)
  assert.ok(j.w.asks.some((a) => /Bring it to an end now/.test(a.note)))
})

test('many things in one step: the steps for all of them are there before it begins', async () => {
  const ids = Array.from({ length: 12 }, (_, i) => ({ id: `d${i}` }))
  const j = lent(16, [15], (a) => (a.n <= 3 ? [['web.read', { id: `p${a.n}` }]] : a.n === 4 ? [['many.read', { tool: 'web__read', each: ids }]] : 'All twelve read.'))
  assert.equal(done(await j.w.end()), 'All twelve read.')
  assert.deepEqual(j.drawn, ['t4c0m'])
})

// --- Forge has it, but not for you ---------------------------------------------------------------------------------------------

test('a tool that is not turned on is not the same as one that does not exist', async () => {
  const lacks = { 'apps.click': { why: 'ask', who: 'w10 (Desktop)' }, 'payments.view': { why: 'off' } } as const
  const one = async (name: string, more: Partial<EngineInput> = {}): Promise<string> => {
    const w = new World((a) => (a.n === 1 ? [[name, {}]] : 'Done.'), undefined, { lacks, ...more })
    done(await w.end())
    return w.asks[1]!.last
  }
  assert.equal(await one('apps.click'), 'Forge has apps__click, but not for you: w10 (Desktop) works with it. Give that part to w10 with team__ask.')
  assert.match(await one('payments.view'), /^Forge has payments__view, but it is not turned on for you\. [^]*tell the person plainly that it has to be turned on/)
  assert.match(await one('payments.view', { from: 'coworker' }), /say in your answer that it was needed/)
  assert.match(await one('moon.land'), /^There is no tool called "moon__land"\. Tools: /)
  assert.match(await one('payments.view', { lacks: undefined }), /^There is no tool called/)
})

test('its own tool that was only written wrong comes first', () => {
  assert.equal(notYours('mail__sent', ['mail__send'], ['mails__sent_box']), null)
  assert.equal(notYours('mail_send', ['mail__send'], ['mails__send']), null, 'its own is nearer')
  assert.equal(notYours('mails_send', ['mail__send'], ['mails__send']), 'mails__send')
  assert.equal(notYours('payments__see', [], ['payments__view']), null, 'something like it is a guess, not that one')
  assert.equal(notYours('payments_view', ['projects__view'], ['payments__view']), 'payments__view')
  assert.equal(notYours('view', ['projects__view'], ['payments__view']), null, 'half a name is not surely that one')
})

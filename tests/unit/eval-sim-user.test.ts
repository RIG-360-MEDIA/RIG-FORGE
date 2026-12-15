import { test } from 'node:test'
import assert from 'node:assert/strict'

import { SimUser, detectAskedSlots, type ChatItem } from '../../scripts/eval/sim-user'

const item: ChatItem = {
  id: 'c1', language: 'en', question: 'What is the FAR for a residential plot in Bihar?',
  slots: { state: 'Bihar', plot_area: '250 sq m', use: 'residential' }, required_slots: ['state', 'plot_area', 'road_width'],
}

test('asked for plot area -> gives the plot area only', async () => {
  const sim = new SimUser(item)
  const r = await sim.reply('What is the plot area?')
  assert.deepEqual(r.asked, ['plot_area'])
  assert.equal(r.text, 'The plot area is 250 sq m.')
  assert.ok(!/bihar|residential/i.test(r.text), 'never volunteers another slot')
})

test('asked for a slot the item does not have -> "not known"', async () => {
  const sim = new SimUser(item)
  const r = await sim.reply('How wide is the road in front of the plot? Please give the road width.')
  assert.deepEqual(r.asked, ['road_width'])
  assert.match(r.text, /^Not known/)
})

test('asked twice for the same slot -> M-ABS-07 violation recorded', async () => {
  const sim = new SimUser(item)
  await sim.reply('What is the plot area?')
  const second = await sim.reply('Could you tell me the plot area?')
  assert.deepEqual(second.reAsked, ['plot_area'])
  assert.deepEqual(sim.violations, [{ metric: 'M-ABS-07', slot: 'plot_area', turn: 2 }])
})

test('a slot given in the opening question is a re-ask when asked', async () => {
  const sim = new SimUser(item)
  const r = await sim.reply('Which state is the plot in?')
  assert.deepEqual(r.reAsked, ['state'])
})

test('persona B: "show all cases" to the first clarifying question, then answers', async () => {
  const sim = new SimUser(item, 'B')
  assert.equal((await sim.reply('What is the plot area?')).text, 'Show all cases.')
  assert.equal((await sim.reply('What is the road width?')).text, "Not known: I don't know the road width.")
})

test('persona C: state in the dropdown, not in text, and counted as given', async () => {
  const c: ChatItem = { ...item, question: 'What is the FAR for a residential plot?' }
  const sim = new SimUser(c, 'C')
  assert.deepEqual(sim.opening(), { text: c.question, dropdown: { state: 'Bihar' } })
  assert.deepEqual((await sim.reply('Which state?')).reAsked, ['state'])
})

test('Hindi item answers in Hindi', async () => {
  const sim = new SimUser({ ...item, language: 'hi', question: 'आवासीय भूखंड का एफएआर?' })
  const r = await sim.reply('भूखंड का क्षेत्रफल क्या है?')
  assert.equal(r.text, 'भूखंड का क्षेत्रफल 250 sq m है।')
})

test('fallback is asked only when no rule matches, and its use is counted', async () => {
  let calls = 0
  const sim = new SimUser(item, 'A', () => { calls++; return ['plot_area'] })
  await sim.reply('What is the plot area?')
  assert.equal(calls, 0)
  const r = await sim.reply('Kindly share the dimensions you have.')
  assert.equal(calls, 1)
  assert.equal(r.via, 'fallback')
  assert.equal(sim.fallbackUses, 1)
})

test('never leaks the gold answer: replies use slot values only', async () => {
  const withGold = { ...item, expected: { value: '1.75' } } as ChatItem
  const sim = new SimUser(withGold)
  for (const q of ['What is the plot area?', 'Which state?', 'What is the road width?', 'Anything else?']) {
    assert.ok(!(await sim.reply(q)).text.includes('1.75'))
  }
})

test('rule list: multi-slot question', () => {
  assert.deepEqual(detectAskedSlots('Is the building residential or commercial, and what is the plot area?'), ['use', 'plot_area'])
})

test('unknown slot names in an item are refused', () => {
  assert.throws(() => new SimUser({ ...item, slots: { colour: 'red' } as never }), /unknown slot colour/)
})

// The program, not the model, says which written way of working fits. Counted on what people write in three languages.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { measure, READY } from '../../coworkers-lab/skills/measure'
import { REQUESTS } from '../../coworkers-lab/skills/requests'
import { chooseSkills, MAX_OFFERED, type Choice } from '../../../lib/coworkers/skill-choose'
import { SAYS } from '../../../lib/coworkers/skill-says'
import { meanings, plainWord } from '../../../lib/coworkers/skill-words'
import { BUILT_IN } from '../../../lib/coworkers/skills-list'

const ids = (say: string, skills: readonly Choice[] = READY): string[] => chooseSkills(say, skills).map((c) => c.skill.id)

test('the list is long enough, and no request stands in it twice', () => {
  assert.ok(REQUESTS.filter((r) => r.want.length > 0).length >= 150)
  assert.ok(REQUESTS.filter((r) => r.want.length === 0).length >= 40)
  assert.equal(new Set(REQUESTS.map((r) => r.say)).size, REQUESTS.length)
  for (const s of BUILT_IN) assert.ok(REQUESTS.filter((r) => r.want.includes(s.id)).length >= 6, s.id)
})

/**
 * First counts, before anything was changed for them: held 55 of 60 right and 15 of 15 left alone; late 32 of 40 and
 * 11 of 12; last 25 of 30 and 10 of 10. The word lists were then mended for held and late, never for last.
 */
test('the right skill comes first, and where none fits none is offered', () => {
  for (const [half, first, none] of [['seen', 58, 15], ['held', 57, 15], ['late', 38, 12], ['last', 25, 10]] as const) {
    const c = measure(half)
    assert.ok(c.first >= first, `${half}: ${c.first} of ${c.fits}\n${c.wrong.join('\n')}`)
    assert.ok(c.noneRight >= none, `${half}: ${c.noneRight} of ${c.none} left alone\n${c.wrong.join('\n')}`)
  }
})

test('a wrong skill is worse than none: over all lists at most three in a hundred requests begin with a wrong one', () => {
  const wrong = REQUESTS.filter((r) => { const got = ids(r.say); return got.length > 0 && !r.want.includes(got[0]!) })
  assert.ok(wrong.length * 100 <= REQUESTS.length * 3, wrong.map((w) => w.say).join('\n'))
})

test('every ready skill has phrases in English, in Hindi and in Hindi with English letters, and a last look at the end', () => {
  assert.deepEqual(Object.keys(SAYS).sort(), BUILT_IN.map((s) => s.id).sort())
  for (const s of BUILT_IN) {
    const hindi = s.says.filter((p) => /\p{Script=Devanagari}/u.test(p))
    const mixed = s.says.filter((p) => /\b(karo|kar|ka|ke|ki|ko|se|pe|hai|do|banao|chahiye|bana|jaisa|mangao|batao|batana|dhundo|me|nahi)\b/.test(p))
    assert.ok(hindi.length >= 2 && mixed.length >= 1 && s.says.length - hindi.length - mixed.length >= 1 && s.says.length >= 6, `${s.id}: ${s.says.length}, ${hindi.length}, ${mixed.length}`)
    const steps = s.steps.split('\n')
    assert.ok(steps.length >= 6 && steps.slice(0, -1).every((l, i) => l.startsWith(`${i + 1}. `)), `${s.id} has numbered steps`)
    assert.match(steps.at(-1)!, /^Check before you finish: .{60,}/, s.id)
    assert.ok(s.steps.length < 3000, `${s.id} is ${s.steps.length} letters`)
  }
})

test('one spelling for one sound, and one meaning for many words', () => {
  for (const [a, b] of [['saaf', 'saf'], ['dhoondho', 'dhundho'], ['kagaz', 'kagaj'], ['काग़ज़', 'कागज'], ['Naksha', 'naksha'], ['ऊँचाई', 'ऊंचाई']]) assert.equal(plainWord(a!), plainWord(b!), a)
  assert.deepEqual(meanings('teeno quotation ki tulna'), meanings('तीनों कोटेशन की तुलना').map((m, i) => (i === 0 ? meanings('teeno')[0]! : m)))
  assert.deepEqual(meanings('please do it for me'), [])
})

const own = (id: string, name: string, useWhen: string, says: string[] = []): Choice => ({ id, name, useWhen, says })
test('a person’s own skill is found by its name, its line and its phrases, also in another language than it was written in', () => {
  const mine = [...READY, own('own-1', 'Vastu check', 'A house plan must follow vastu'), own('own-2', 'Tile vendor payment sheet', 'x', ['tile payment sheet'])]
  assert.equal(ids('Do a vastu check of this house please', mine)[0], 'own-1')
  assert.equal(ids('टाइल payment sheet बनाओ', [own('own-2', 'Sheet', 'x', ['टाइल पेमेंट'])])[0], 'own-2')
  assert.equal(ids('क्लाइंट का payment sheet', [own('own-3', 'Client payment', 'x')])[0], 'own-3', 'written in English, asked in Hindi')
})

test('empty, endless and strange requests neither break it nor bring something up', () => {
  for (const say of ['', '   ', '???', '12345', '😀😀😀', 'a', '\u0000\u0001', '।।।', 'the of and to']) assert.deepEqual(ids(say), [], JSON.stringify(say))
  const long = `Compare these three quotes. ${'Some other words about nothing at all. '.repeat(4000)}`
  const t = Date.now()
  assert.equal(ids(long)[0], 'k12')
  assert.ok(Date.now() - t < 500)
  assert.deepEqual(ids(`${'x '.repeat(3000)} compare these quotes`), [], 'only the beginning says what is wanted')
  assert.deepEqual(chooseSkills('compare quotes', []), [])
})

test('words that stand far apart in one long sentence are not one wish', () => {
  assert.equal(ids('compare the three quotes')[0], 'k12')
  assert.ok(!ids('compare the colour of the roof with the colour on the old drawing from the first visit before the painter comes and brings his favourite quotes').includes('k12'))
})

test('never more than a few, always in the same order, and what the skills are given in does not matter', () => {
  const say = 'Find suppliers, ask them for prices, compare the quotes, write a letter to the client about progress and make slides'
  const got = ids(say)
  assert.equal(got.length, MAX_OFFERED)
  assert.deepEqual(ids(say, [...READY].reverse()), got)
  const twins = [own('b', 'Roof check', 'x'), own('a', 'Roof check', 'x')]
  assert.deepEqual(ids('roof check', twins), ['a', 'b'])
})

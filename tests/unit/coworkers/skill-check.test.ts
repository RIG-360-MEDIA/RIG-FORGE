// What the program sees in a written way of working without a model: changed lines, lost rules, hints, and whether the person corrected the work.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { blankFault, blanksIn, fillBlanks } from '../../../lib/coworkers/blanks'
import { isCorrection, wantsKept } from '../../../lib/coworkers/correction'
import { leftOver, putIn, valuesIn } from '../../../lib/coworkers/repeat-values'
import { changedLines, hints, lostTooMuch, rulesLost } from '../../../lib/coworkers/skill-check'
import { BUILT_IN } from '../../../lib/coworkers/skills-list'

const OLD = `1. Read all three quotes to the end.
2. Put every item in one table with quantity and rate.
3. Always add GST on its own line.
4. Never leave out transport and unloading.
5. Check every total again before you finish.`

test('only the changed lines are shown; a step that only moved is not a change', () => {
  assert.deepEqual(changedLines(OLD, OLD), [])
  assert.deepEqual(changedLines(OLD, OLD.replace('with quantity and rate', 'with quantity, unit and rate')), [{ was: '2. Put every item in one table with quantity and rate.', now: '2. Put every item in one table with quantity, unit and rate.' }])
  const moved = OLD.replace('1. Read', '1. Ask which quotes count.\n2. Read').replace('2. Put', '3. Put').replace('3. Always', '4. Always').replace('4. Never', '5. Never').replace('5. Check', '6. Check')
  assert.deepEqual(changedLines(OLD, moved), [{ was: null, now: '1. Ask which quotes count.' }])
  assert.deepEqual(changedLines(OLD, OLD.split('\n').filter((l) => !l.includes('GST')).join('\n')), [{ was: '3. Always add GST on its own line.', now: null }])
  assert.deepEqual(changedLines('1. कुल जोड़ जाँचो।\n2. रिपोर्ट लिखो।', '1. कुल जोड़ दो बार जाँचो।\n2. रिपोर्ट लिखो।'), [{ was: '1. कुल जोड़ जाँचो।', now: '1. कुल जोड़ दो बार जाँचो।' }])
})

test('a rule that is gone or only said softly is found; other words for the same rule are not a loss', () => {
  assert.deepEqual(rulesLost(OLD, OLD), { missing: [], weaker: [], added: [] })
  assert.deepEqual(rulesLost(OLD, OLD.split('\n').filter((l) => !l.includes('transport')).join('\n')).missing, ['Never leave out transport and unloading.'])
  const soft = rulesLost(OLD, OLD.replace('Always add GST on its own line', 'Add GST on its own line where it helps'))
  assert.deepEqual([soft.missing, soft.weaker], [[], [{ was: 'Always add GST on its own line.', now: 'Add GST on its own line where it helps.' }]])
  assert.deepEqual(rulesLost(OLD, `${OLD}\n6. Ask before you send it to a client.`).added, ['Ask before you send it to a client.'])
  assert.deepEqual(rulesLost('1. ग्राहक को सीधे मत लिखो, पहले पूछो।', '1. ग्राहक को सीधे लिखो, पहले पूछो।').weaker.length, 1, 'also in Hindi')
  assert.deepEqual(rulesLost(OLD, OLD.replace('1. Read', '1) Read').replace('5. Check', '- Check')).missing, [])
})

test('a quarter of the text may go, not more; short texts are free', () => {
  const long = 'x'.repeat(400)
  assert.deepEqual([lostTooMuch(long, 'x'.repeat(300)), lostTooMuch(long, 'x'.repeat(299)), lostTooMuch('x'.repeat(199), 'x')], [false, true, false])
})

test('at most three hints, and none for the twenty ready skills', () => {
  for (const s of BUILT_IN) assert.deepEqual(hints(s), [], s.id)
  const bad = hints({ name: 'x', useWhen: 'now', steps: `Do it thoroughly and professionally by 12.01.2027. ${'Never do that. '.repeat(8)}` })
  assert.equal(bad.length, 3)
  assert.match(bad[0]!, /no check at the end/)
  assert.ok(hints({ name: 'x', useWhen: 'after a site visit', steps: '1. Write what was seen.\n2. Send by 5 January 2027.\n3. Check the names.' }).some((h) => /5 January 2027/.test(h)))
  assert.deepEqual(hints({ name: 'x', useWhen: 'after a site visit', steps: '1. One date form (5 January 2027).\n2. Check the names.' }), [])
})

test('a correction is told from thanks, questions and new wishes, in three ways of writing', () => {
  const yes = ['No, that is wrong', 'GST should be on its own line', 'You forgot the transport cost', 'Not March, but April', 'The total is not correct', 'यह गलत है, दोबारा करो', 'GST अलग लाइन में नहीं है, फिर से बनाओ', 'galat hai, phir se banao', 'tumne transport ka kharcha chhod diya', 'Next time put the summary first', 'you should have asked me first']
  const no = ['', 'Thanks, perfect', 'Great, nothing is wrong here', 'Now do the same for the second tender', 'What is wrong with the site drainage?', 'Please check it for mistakes', 'बहुत अच्छा, धन्यवाद', 'bahut badhiya', 'ab iska PDF bana do', 'Send it to me as Excel']
  for (const t of yes) assert.equal(isCorrection(t), true, t)
  for (const t of no) assert.equal(isCorrection(t), false, t)
  for (const t of ['Save this as a skill', 'remember how you did it', 'agli baar bhi aise hi', 'इसे याद रखो']) assert.equal(wantsKept(t), true, t)
  for (const t of ['Compare the quotes', 'Save the file as PDF']) assert.equal(wantsKept(t), false, t)
})

test('blanks: found once, checked, and filled word for word', () => {
  assert.deepEqual(blanksIn('Write to {Client} about {delay}. Greet {client }. {ग्राहक}'.replace('{client }', '{client}')), ['client', 'delay', 'ग्राहक'])
  for (const t of ['a { b', 'a } b', '{{client}}', '{}', `{${'x'.repeat(60)}}`, '{"a": 1}']) assert.equal(blankFault(t), 'broken-blank', t)
  assert.equal(blankFault(Array.from({ length: 9 }, (_, i) => `{b${i}}`).join(' ')), 'too-many-blanks')
  assert.equal(blankFault('To {client}: {date}'), null)
  assert.deepEqual(fillBlanks('To {client} on {the day}. {client}!', { Client: 'A {the day} & $1', the_day: ' ' }), { text: 'To A {the day} & $1 on {the day}. A {the day} & $1!', missing: ['the day'] })
})

const AT = new Date('2026-12-22T06:00:00Z')
const KNOWN = { projects: ['Lake House', 'Lake House Phase 2'], people: ['Ravi Shah'] }
const was = (t: string): string[] => valuesIn(t, AT, KNOWN).map((v) => `${v.kind}: ${v.was}`)
test('what belonged to that one time is found', () => {
  const cases: Array<[string, string[]]> = [
    ['Write a letter to Meera Joshi about the delay at Lake House Phase 2 until 5 January 2027', ['name: Meera Joshi', 'project: Lake House Phase 2', 'date: 5 January 2027']],
    ['Compare the quotes for order Q-184: Rs 4,50,000 against 12 lakh', ['number: Q-184', 'amount: Rs 4,50,000', 'amount: 12 lakh']],
    ['Send the plan to meera@client.example and look at https://example.com/a?b=1.', ['address: meera@client.example', 'address: https://example.com/a?b=1']],
    ['Find three tenders and make a list by tomorrow', []], ['Check the BOQ and the RFI list in Excel on Friday', []],
    ['lake house ke liye ravi shah ko report bhejo', ['project: lake house', 'person: ravi shah']], ['Call it "North Block" in the title', ['words: North Block']], ['Write to Kiran Rao. Dear Kiran, the work goes on.', ['name: Kiran Rao', 'name: Kiran']],
  ]
  for (const [t, want] of cases) assert.deepEqual(was(t), want, t)
})

test('new values go in at once, and a word of the first client that is left is found', () => {
  assert.equal(putIn('From A to B, a and B.', [{ was: 'A', now: 'B' }, { was: 'B', now: 'A' }]), 'From B to A, B and A.')
  assert.equal(putIn('Lakeside is not Lake', [{ was: 'Lake', now: 'Hill $& road' }]), 'Lakeside is not Hill $& road')
  assert.equal(putIn('राम को लिखो, रामपुर को नहीं', [{ was: 'राम', now: 'सीता' }]), 'सीता को लिखो, रामपुर को नहीं')
  const v = [{ kind: 'name' as const, was: 'Meera Joshi', now: 'Kiran Rao' }]
  assert.deepEqual(leftOver('Write to Kiran Rao. Dear Meera, hello', v), ['Meera'])
  assert.deepEqual(leftOver('Write to Kiran Rao', v), [])
  assert.deepEqual(leftOver('Write to Meera Joshi', [{ kind: 'name', was: 'Meera Joshi', now: 'Meera Joshi' }]), [], 'the person kept it')
  assert.deepEqual(leftOver('For Lake House', [{ kind: 'project', was: 'Lake House', now: 'Lake House Phase 2' }]), [])
})

test('huge and strange text is looked at quickly', () => {
  const from = Date.now()
  const big = `${'Always check A-1 {b} Meera Joshi. '.repeat(240)}`
  changedLines(big, big.replace('A-1', 'B-2')); rulesLost(big, big.slice(100)); valuesIn(big, AT, KNOWN); hints({ name: 'x', useWhen: 'x', steps: big }); isCorrection(big); blankFault('{'.repeat(8000)); valuesIn('A-'.repeat(4000), AT, KNOWN); valuesIn('9 '.repeat(4000), AT, KNOWN)
  assert.ok(Date.now() - from < 5000, `${Date.now() - from} ms`)
})

test('amounts, a story and tools that are not there are named; a limit is a rule and no amount', () => {
  const at = (steps: string, o: Parameters<typeof hints>[1] = {}) => hints({ name: 'x', useWhen: 'after a site visit', steps: `${steps}\n9. Check the names.` }, o)
  assert.match(at('1. Pay Rs 12,50,000 to the contractor.').join(), /an amount \(Rs 12,50,000\)/)
  assert.match(at('1. ठेकेदार को 5 लाख दो।').join(), /an amount \(5 लाख\)/)
  for (const rule of ['1. Ask when it is over Rs 50,000.', '1. 50,000 रुपये से ज़्यादा हो तो पूछो।', '1. 5 lakh se zyada ho to poochho.', '1. Look at 12 quotes.']) assert.deepEqual(at(rule), [], rule)
  assert.match(at('1. The client asked for a table. We made one. They wanted it shorter.').join(), /3 sentences tell what happened once/)
  assert.deepEqual(at('1. Write what the client asked for. Say what was missing.'), [])
  const lacks = (steps: string): string[] => (steps.includes('mail__send') ? ['mail__send'] : [])
  assert.match(at('1. Call mail__send.', { lacks }).join(), /It names mail__send, which this coworker does not have/)
})

test('a new version hears only what is new about it', () => {
  const was = { name: 'x', useWhen: 'after a site visit', steps: '1. Pay Rs 500 to the guard.\n2. Write the note.' }
  assert.equal(hints(was).length, 2)
  assert.deepEqual(hints({ ...was, steps: '1. Pay Rs 700 to the guard.\n2. Write the note soon.' }, { was }), [])
  assert.deepEqual(hints({ ...was, steps: `${was.steps}\n3. Send it by 12.01.2027.` }, { was }).map((h) => h.slice(0, 15)), ['It names a date'])
})

// The small rules of the newer parts of the page: links, the form of a repeating job, answers taken apart, words for
// numbers and states. Everything here is shown to a person, so a wrong word is a wrong promise.
import { asideWords } from '../../../lib/coworkers/card-aside'
import { newsForPerson } from '../../../lib/coworkers/talk-view'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { explain } from '../../../components/coworkers/api'
import { answerParts, withMarks } from '../../../components/coworkers/answerParts'
import { openedBy } from '../../../components/coworkers/links'
import { costOf } from '../../../components/coworkers/money'
import { yesWords, type Offer } from '../../../components/coworkers/offerWords'
import { cardsOf, cardWhy, detailsOf, howFar, isSound, madeBy, ownRuleOf as ownRule, reminderOf, scannedIn, stateOf, staysOf, stepSays, tableOf, tasksOf, websiteMoves } from '../../../components/coworkers/parts'
import { changed, draftOf, EMPTY, often, oftenOf, ofRule, ofSentence, ruleOf, type Draft, withChange } from '../../../components/coworkers/repeatDraft'
import { whyRepeat, whyWatch } from '../../../components/coworkers/repeatWords'
import { broughtWords, countWords } from '../../../components/coworkers/skillWords'
import { meetingNotes } from '../../../lib/coworkers/meeting-notes'
import { PLANTED_NOTE } from '../../../lib/coworkers/planted'
import { readForm } from '../../../lib/coworkers/say-form'
import { NO_EXTRAS } from '../../../lib/coworkers/standing-set'
import { seenOf } from '../../../lib/coworkers/step-seen'
import { anyRuleSchema, type Rule } from '../../../lib/coworkers/when'

test('a link of the bell opens its place, and an unknown one opens nothing', () => {
  const at = (s: string) => { const o = openedBy(s); return [o.view, o.job, o.tab, o.id] }
  assert.deepEqual(at('?job=j1'), [null, 'j1', undefined, undefined])
  assert.deepEqual(at('?needs=a1'), ['needs', null, undefined, 'a1'])
  assert.deepEqual(at('?repeat=today'), ['repeats', null, 'watching', undefined])
  assert.deepEqual([at('?repeat=s1&news=1'), openedBy('?repeat=s1&news=1').news, openedBy('?repeat=s1').news], [['repeats', null, undefined, 's1'], true, false])
  assert.deepEqual(at('?reminders=1'), ['repeats', null, 'reminders', undefined])
  assert.deepEqual(at('?held=1'), ['repeats', null, 'emails', undefined])
  assert.deepEqual(at('?awaited=1&id=w1'), ['repeats', null, 'answers', 'w1'])
  assert.deepEqual(at('?caller=c1'), ['repeats', null, 'programs', 'c1'])
  assert.deepEqual(at('?board=b1'), ['boards', null, undefined, 'b1'])
  assert.deepEqual(at('?document=d1'), ['knows', null, 'books', 'd1'])
  assert.deepEqual(at('?models=1'), ['settings', null, 'models', undefined])
  assert.deepEqual([at('?signed-in=yes'), openedBy('?signed-in=yes').said], [['settings', null, 'tools', undefined], 'yes'])
  assert.deepEqual(['?autodesk=yes', '?autodesk=autodesk-refused', '?autodesk=Call+0800+now'].map((s) => [at(s)[0], at(s)[2], openedBy(s).said]), [['settings', 'devices', 'yes'], ['settings', 'devices', 'autodesk-refused'], ['settings', 'devices', 'autodesk-cut-off']])
  assert.deepEqual(at('?open=devices'), ['settings', null, 'devices', undefined])
  assert.deepEqual([at('?open=setup'), at('?open=computers'), at('?watch=1')], [['settings', null, 'setup', undefined], ['settings', null, 'devices', undefined], ['repeats', null, 'jobs', undefined]])
  for (const s of ['', '?open=nowhere', '?open=constructor', '?x=1']) assert.deepEqual(at(s), [null, null, undefined, undefined], s)
})

const draft = (more: Partial<Draft>): Draft => ({ ...EMPTY, goal: 'Look', coworkerId: 'w01', ...more })
test('the form of a repeating job gives the same rule back that it was opened with, for every kind', () => {
  const rules: Rule[] = [
    { every: 'day', time: '08:30' }, { every: 'once', on: '2027-02-01', time: '10:00' }, { every: 'happening' },
    { every: 'week', days: [1, 4], time: '09:00' }, { every: 'week', days: [2], time: '09:00', weeks: 2, from: '2027-01-05' },
    { every: 'month', date: 31, time: '09:00' }, { every: 'month', nth: 2, day: 2, time: '09:00' }, { every: 'month', nth: 'last', day: 'working', time: '17:00' },
    { every: 'month', date: 5, time: '09:00', months: 3, from: '2027-01-05' }, { every: 'month', nth: 1, day: 1, time: '09:00', months: 12, from: '2027-04-05' },
  ]
  for (const rule of rules) {
    assert.deepEqual(ruleOf(draft(ofRule(rule))), rule)
    assert.ok(anyRuleSchema.safeParse(ruleOf(draft(ofRule(rule)))).success, JSON.stringify(rule))
  }
  // Opening one kind after another leaves nothing of the first behind.
  assert.deepEqual(ruleOf({ ...draft(ofRule(rules[7]!)), ...ofRule(rules[5]!) }), rules[5])
})
test('"how often" is one choice; the first week or month that comes is the one it counts from', () => {
  const now = new Date('2026-12-24T10:00:00Z')
  const pick = (c: string, d = draft({ days: [3], date: 5 })): Draft => ({ ...d, ...often(d, c, now) })
  assert.deepEqual(ruleOf(pick('week-2')), { every: 'week', days: [3], time: '09:00', weeks: 2, from: '2026-12-30' })
  assert.deepEqual(ruleOf(pick('month-3')), { every: 'month', date: 5, time: '09:00', months: 3, from: '2027-01-05' })
  assert.deepEqual(ruleOf(pick('month', pick('month-3'))), { every: 'month', date: 5, time: '09:00' })
  assert.deepEqual(ruleOf(pick('once', { ...pick('week-2'), on: '2027-01-02' })), { every: 'once', on: '2027-01-02', time: '09:00' })
  // Another day afterwards counts from its own first time; other words leave everything as it was.
  assert.deepEqual(ruleOf(withChange(pick('month-3'), { date: 28 }, now)), { every: 'month', date: 28, time: '09:00', months: 3, from: '2026-12-28' })
  assert.equal(withChange(pick('month-3'), { goal: 'x' }, new Date('2027-06-01T10:00:00Z')).from, '2027-01-05')
  for (const c of ['day', 'week', 'week-2', 'month', 'month-6', 'month-12', 'once', 'happening']) assert.equal(oftenOf(pick(c)), c)
})
test('only what the person changed is sent, and a sentence fills in only what it says', () => {
  const s = { id: 's1', kind: 'job', goal: 'Look', coworkerId: 'w01', needsComputer: false, rule: { every: 'month', nth: 2, day: 2, time: '09:00' }, extras: { ...NO_EXTRAS, doneWhen: 'It has closed' } } as unknown as Parameters<typeof draftOf>[0]
  const was = draftOf(s)
  assert.deepEqual(changed(was, was), {})
  assert.deepEqual(changed({ ...was, goal: 'Look twice' }, was), { goal: 'Look twice' })
  assert.deepEqual(changed({ ...was, time: '10:00' }, was), { rule: { every: 'month', nth: 2, day: 2, time: '10:00' } })
  assert.deepEqual(changed({ ...was, endsOn: '2027-03-01', doneWhen: '' }, was), { endsOn: '2027-03-01', doneWhen: null })
  const said = ofSentence(draft({ time: '07:15' }), readForm('On the second Tuesday of every month at 10 am check the insurance', new Date('2026-12-24T10:00:00Z')))
  assert.deepEqual(ruleOf(said), { every: 'month', nth: 2, day: 2, time: '10:00' })
  assert.match(said.goal, /check the insurance/i)
  assert.equal(ofSentence(draft({ time: '07:15' }), readForm('Every Monday look for tenders', new Date('2026-12-24T10:00:00Z'))).time, '07:15')
})

test('what the program wrote under an answer is taken apart; nothing that it cannot read is lost', () => {
  const a = answerParts('The fee is 2% [P1, P2].\n\nSources\n- P1: Fees 2026, https://city.example/fees (read 24 December 2026)\n- P2: the file "tender.pdf", page 4\n\nStill open, not read:\n- the annex\nIt was too long.')
  assert.equal(a.text, 'The fee is 2% [P1, P2].')
  assert.deepEqual(a.sources, [{ no: 1, words: 'Fees 2026', address: 'https://city.example/fees', note: 'read 24 December 2026' }, { no: 2, words: 'the file "tender.pdf", page 4', address: null, note: '' }])
  assert.deepEqual([a.unread, a.unreadSo], [['the annex'], 'It was too long.'])
  assert.deepEqual(answerParts('Differs.\n\nDifferent values came back:\n- Fee: 2% | 3%').differ, [{ name: 'Fee', values: ['2%', '3%'] }])
  const odd = 'Text\n\nSources\n- somewhere on the web'
  assert.deepEqual([answerParts(odd).text, answerParts(odd).sources], [odd, []])
  const warned = answerParts('Done.\n\nA last look at this work named something that was not put right: the date.')
  assert.deepEqual([warned.text, warned.warning?.startsWith('A last look')], ['Done.', true])
  // At the very beginning it is the coworker's own sentence, not a line below the answer.
  assert.equal(answerParts('A last look at this work named something that was not put right.').warning, null)
  // The same head written by the coworker earlier stays; only the last one is the program's.
  assert.match(answerParts('Sources\n- P1: mine\n\nMore\n\nSources\n- P1: theirs').text, /P1: mine/)
})
test('a mark leads somewhere only when its line is there', () => {
  assert.deepEqual(withMarks('A [P1, P3] b [P9] c', [1, 3]), [{ text: 'A ' }, { marks: [1, 3] }, { text: ' b [P9] c' }])
  assert.deepEqual(withMarks('no marks', [1]), [{ text: 'no marks' }])
})

test('what a step found: a file read back, a site that said no, orders somebody planted, notes of a meeting', () => {
  const of = (tool: string, action: string, seen: unknown, status = 'done') => seenOf({ tool, action, status, seen })
  assert.deepEqual(of('files', 'write', { name: 'a.docx', holds: '2 pages', faults: ['A cell is empty'] })?.made, { name: 'a.docx', holds: '2 pages', faults: ['A cell is empty'] })
  assert.equal(of('files', 'write', { name: 'a.docx', holds: '2 pages', faults: [] }, 'failed'), null)
  assert.equal(of('web', 'search', { found: 12, open: 3 })?.words, '12 found, 3 still open')
  assert.equal(of('web', 'search', { found: 12, open: 0 })?.words, '12 found')
  assert.equal(of('site', 'open', { kind: 'no-records' })?.words, 'nothing found there')
  assert.equal(of('site', 'open', { kind: 'constructor' }), null)
  assert.equal(of('mail', 'read', { notes: [PLANTED_NOTE] })?.planted, true)
  assert.equal(of('mail', 'read', { next: `Go on. ${PLANTED_NOTE}` })?.planted, true)
  assert.equal(of('files', 'meeting', { next: null })?.meeting, true)
  assert.equal(of('files', 'meeting', { next: 'read on from 2' }), null, 'half of the notes are not the notes')
  assert.equal(of('files', 'read', { next: null }), null)
  assert.equal(of('files', 'read', { name: 'a.pdf', scan: false }), null)
  assert.deepEqual([of('files', 'read', { name: 'a.pdf', scan: true })?.scan, of('files', 'read', { name: 'a.pdf', scan: true })?.words], ['a.pdf', 'read from a scan, so check its figures'])
  const left = [{ name: 'x.exe', why: 'a program: Forge never opens one' }]
  assert.deepEqual([of('files', 'unpack', { out: 1, left })?.left, of('files', 'unpack', { out: 1, left })?.words], [left, 'one file taken out, 1 left inside'])
  assert.deepEqual([of('files', 'unpack', { out: 3, left: [] })?.left, of('files', 'unpack', { out: 3, left: [] })?.words], [undefined, '3 files taken out'])
})
test('what could not be forgotten says who keeps it', () => {
  assert.equal(staysOf({ left: 0, held: 0 }), null)
  assert.equal(staysOf({ left: 1, held: 1 }), '1 stays for now, because an admin keeps it.')
  assert.equal(staysOf({ left: 5, held: 3 }), '3 stay for now, because an admin keeps them. 2 stay: only an admin or the lead of the project can take them away.')
})
test('a file is marked as scanned by its name, also when a helper read it', () => {
  const read = (scan?: string) => ({ seen: { made: null, words: null, planted: false, meeting: false, ...(scan ? { scan } : {}) } })
  const job = { steps: [read(), read('a.pdf')], team: [{ steps: [read('b.jpg')] }] } as unknown as Parameters<typeof scannedIn>[0]
  assert.deepEqual([...scannedIn(job)], ['a.pdf', 'b.jpg'])
})
test('notes of a meeting: what is not said says so, and tasks are made only from what stands there', () => {
  const line = { kind: 'action', what: 'Send the plan', who: ' ', by: 'Friday', words: 'I send the plan by Friday', doubt: null }
  const n = meetingNotes({ lines: [line], changed: [] })
  assert.deepEqual([n?.lines[0]?.who, n?.lines[0]?.by], [null, 'Friday'])
  assert.equal(meetingNotes({ lines: [{ ...line, kind: 'joke' }], changed: [] }), null)
  assert.equal(tasksOf(n!.lines), 'Make tasks of these actions:\n- Send the plan (who: not said, by: Friday)')
})
test('a file is shown as made by the step that read it back, by name, also in a helper', () => {
  const step = (name: string, at: string, faults: string[]) => ({ at, seen: { made: { name, holds: 'x', faults }, words: null, planted: false, meeting: false } })
  const file = (id: string, name: string, at: string, source = 'coworker') => ({ id, name, at, source })
  const job = {
    files: [file('old', 'a.docx', '2026-12-01'), file('new', 'a.docx', '2026-12-03'), file('mine', 'a.docx', '2026-12-04', 'person'), file('other', 'b.docx', '2026-12-04')],
    steps: [step('a.docx', '2026-12-01', ['old fault'])], team: [{ steps: [step('a.docx', '2026-12-03', []), { at: '2026-12-05', seen: null }] }],
  } as unknown as Parameters<typeof madeBy>[0]
  assert.deepEqual([...madeBy(job)].map(([id, m]) => [id, m.faults]).sort(), [['new', []], ['old', ['old fault']]])
})

test('a value is shown as a table only when it is one', () => {
  assert.deepEqual(tableOf('Maker | Price\nSharma | 42,000'), [['Maker', 'Price'], ['Sharma', '42,000']])
  for (const v of ['42,000', 'a | b', 'Maker | Price\nSharma', 'one\ntwo', '']) assert.equal(tableOf(v), null, v)
})
test('money is never shown without the calls whose price nobody entered', () => {
  assert.equal(costOf({ rupees: 12.5, noPrice: 0 }), '₹12.50')
  assert.equal(costOf({ rupees: 12.5, noPrice: 1 }), '₹12.50 and 1 call without a price')
  assert.equal(costOf({ rupees: 0, noPrice: 3 }), '₹0.00 and 3 calls without a price')
})
test('a card that offers a repeating job says on which day', () => {
  const o = (kind: Offer['kind'], body: Record<string, unknown>): Offer => ({ kind, body } as Offer)
  assert.equal(yesWords(o('repeat', { days: [5] })), 'Yes, every Friday')
  assert.equal(yesWords(o('repeat', { days: [7] })), 'Yes, every Sunday')
  assert.equal(yesWords(o('repeat', {})), 'Yes')
  assert.equal(yesWords(o('work', {})), 'Start')
})
test('a reason of the program never stands on a card as a code', () => {
  assert.equal(cardWhy('switched-off'), 'An admin has turned this off.')
  assert.equal(cardWhy('Tried 3 times. The last time: closed-for-you'), 'Tried 3 times. The last time: an admin has closed this for you.')
  assert.equal(cardWhy('Tried 3 times. The last time: no-such-thing'), 'Tried 3 times. The last time: something went wrong.')
  assert.equal(cardWhy('The price is missing: ask the well-known maker'), 'The price is missing: ask the well-known maker')
})
test('a refusal is always a sentence, also one that nobody wrote words for yet', () => {
  assert.equal(explain('some-new-code'), 'That did not work. Nothing was changed.')
  assert.equal(explain('no-such-computer'), 'This computer is no longer joined.')
  assert.equal(explain('values-missing: Client · Date').endsWith(': Client · Date'), true)
  assert.equal(explain('The file is too big.'), 'The file is too big.')
})
test('parts of big work wait for the one above unless they may begin at once', () => {
  const r = (key: number, title: string, after: boolean) => ({ key, title, task: ` do ${title} `, after })
  assert.deepEqual(cardsOf([r(4, 'a', true), r(7, 'b', true), r(9, 'c', false)]).map((c) => [c.title, c.task, c.needs]), [['a', 'do a', []], ['b', 'do b', [1]], ['c', 'do c', []]])
})
test('a reminder: a day without words of its own says what the reminder says', () => {
  const d = (what: string) => ({ key: 0, on: '2027-01-09', time: '09:00', what })
  assert.deepEqual(reminderOf(' Hand it in ', [d(''), d('Ask for the bond')], 3).dates, [{ on: '2027-01-09', time: '09:00', what: 'Hand it in', daysBefore: 3 }, { on: '2027-01-09', time: '09:00', what: 'Ask for the bond', daysBefore: 3 }])
  assert.equal('daysBefore' in reminderOf('x', [d('')], 0).dates[0]!, false)
})
test('a recording: how far it is, and what counts as one', () => {
  assert.equal(howFar({ doneTo: 0, of: 0 }), 'Waiting to be written down')
  assert.equal(howFar({ doneTo: 725, of: 3480 }), '12 of 58 minutes written down')
  assert.deepEqual(['a.MP3', 'b.m4a', 'c.pdf', 'mp3'].map(isSound), [true, true, false, false])
})
test('an own rule is complete only with its place', () => {
  assert.equal(ownRule({ thing: '', kind: '', place: '' }), null)
  assert.equal(ownRule({ thing: 'x', kind: 'folder', place: ' ' }), null)
  assert.deepEqual(ownRule({ thing: 'x', kind: '', place: '' }), { thing: 'x', place: null })
  assert.deepEqual(ownRule({ thing: 'x', kind: 'folder', place: ' D:\\Bids ' }), { thing: 'x', place: { kind: 'folder', id: 'D:\\Bids' } })
})
test('the test of a tool sends what was typed in the kind its form asks for', () => {
  const a = { name: 'find', describe: '', risk: 'R', on: true, schema: { type: 'object', properties: { name: { type: 'string' }, many: { type: 'integer' }, fresh: { type: 'boolean' } } } } as Parameters<typeof detailsOf>[0]
  assert.deepEqual(detailsOf(a, { name: '12', many: ' 5 ', fresh: 'yes', other: 'x' }), { name: '12', many: 5, fresh: true })
  assert.deepEqual(detailsOf(a, { name: ' ', many: 'some' }), { many: 'some' })
})
test('a computer says what stands in the way there, and only while it is on', () => {
  assert.equal(stateOf({ online: true, state: 'locked', kind: 'windows' }), 'the screen is locked')
  assert.equal(stateOf({ online: false, state: 'locked', kind: 'windows' }), 'off or not connected')
  assert.equal(stateOf({ online: false, state: 'open', kind: 'chrome' }), 'not open')
})
test('how a skill went: only what really happened', () => {
  assert.equal(countWords({ used: 0, well: 0, corrected: 0, failed: 0, lastUsed: null }), 'Not used yet')
  assert.equal(countWords({ used: 1, well: 1, corrected: 0, failed: 0, lastUsed: null }), 'Used once · 1 went well')
  assert.match(countWords({ used: 12, well: 9, corrected: 2, failed: 1, lastUsed: '2026-12-01T00:00:00Z' }), /^Used 12 times · 9 went well · 2 corrected · 1 did not finish · last on 1 Dec 2026$/)
  const b = { file: 'a/SKILL.md', name: 'Tender', files: 0, why: null }
  assert.equal(broughtWords({ ...b, state: 'have-it' } as Parameters<typeof broughtWords>[0]), 'Tender: you have this already.')
  assert.equal(broughtWords({ ...b, state: 'refused', why: 'holds-a-secret' } as Parameters<typeof broughtWords>[0]), 'Tender: not taken, because it holds something like a password.')
  assert.match(broughtWords({ ...b, state: 'waits-for-you', files: 2 } as Parameters<typeof broughtWords>[0]), /read it below and accept it\. It came with 2 files/)
})
test('why something that runs by itself stands still: known words, never a code, and never "nothing new" while it is broken', () => {
  assert.equal(whyRepeat(null, 'on'), null)
  assert.equal(whyRepeat('some-new-code', 'on'), null)
  assert.equal(whyRepeat('some-new-code', 'paused'), 'Paused.')
  assert.match(whyRepeat('quiet-hours', 'on')!, /quiet hours/)
  assert.match(whyWatch('nothing-new-yet', 'on', { since: 'Monday', why: 'no-such-site' })!, /could not look since Monday: the site is no longer there/)
  assert.equal(whyWatch('nothing-new-yet', 'on', null), null)
})

test('how a card ended beside the work is one short line for the person, without step numbers or orders to the model', () => {
  const a = { requestKey: 't3c0', summary: 'Send "the plan" to Asha', status: 'done', reason: null as string | null, words: null as string | null, edited: null }
  const line = (o: Partial<typeof a>): string => newsForPerson(asideWords({ ...a, ...o }).text)
  assert.deepEqual([line({}), line({ status: 'rejected', words: 'Not today "x" (step t9c9)' }), line({ status: 'unsure' }), line({ status: 'failed', reason: 'timeout' }), line({ status: 'expired' }), line({ status: 'cancelled', reason: 'replaced' }), line({ status: 'cancelled', reason: 'job-stopped' }), line({ status: 'done', reason: 'done-by-person' })], [
    'Done, with a yes: Send "the plan" to Asha', 'Not done, after a no: Send "the plan" to Asha', 'Please check. Nobody can say whether this happened: Send "the plan" to Asha', 'This did not work: Send "the plan" to Asha',
    'Not done, nobody answered in time: Send "the plan" to Asha', 'The coworker took this question back: Send "the plan" to Asha', 'Not done, the question was closed: Send "the plan" to Asha', 'You did this yourself: Send "the plan" to Asha'])
  assert.equal(newsForPerson('An ordinary line.'), 'An ordinary line.')
})

test('the page asks again whether a browser is open when a website step has ended, not only when one begins', () => {
  const site = (status: string): { tool: string; status: string } => ({ tool: 'site', status })
  const said = [[], [site('running')], [site('done')], [site('done'), site('running')], [site('done'), site('failed')]].map(websiteMoves)
  assert.equal(new Set(said).size, said.length, 'each of these is a new moment to ask')
  assert.equal(websiteMoves([{ tool: 'mail', status: 'done' }]), 0, 'other work has no page to show')
  assert.ok(websiteMoves([{ tool: 'recipe', status: 'done' }]) > 0, 'ready steps open pages by themselves')
})

test('a step that was refused says why when the reason is not a ban', () => {
  for (const why of ['own-browser-first', 'page-stands-still', 'site-resting']) assert.match(stepSays('refused', why), /^Not opened/, why)
  assert.match(stepSays('refused', 'person-did-this'), /^Not asked again/)
  assert.equal(stepSays('refused', 'never'), 'Not allowed')
  assert.equal(stepSays('done', null), '')
})

// The small sums behind the forms of the page: repeating jobs, reminders, blanks, questions with several answers.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { askedLines } from '../../../components/coworkers/asked'
import { openedBy } from '../../../components/coworkers/links'
import { reminderOf } from '../../../components/coworkers/parts'
import { changed, EMPTY, extrasOf, ofExtras, ofRule, often, ruleOf, withChange, type Draft } from '../../../components/coworkers/repeatDraft'
import { whyRepeat } from '../../../components/coworkers/repeatWords'
import { extrasSchema } from '../../../lib/coworkers/standing-set'
import { anyRuleSchema, type Rule } from '../../../lib/coworkers/when'

const NOW = new Date('2027-03-03T05:00:00Z')
const draft = (more: Partial<Draft>): Draft => ({ ...EMPTY, ...more })

test('every kind of time in the form is a rule the server takes, and comes back into the form as it was', () => {
  const rules: Rule[] = [
    { every: 'day', time: '08:30' }, { every: 'week', days: [1, 4], time: '09:00' }, { every: 'week', days: [2], time: '09:00', weeks: 2, from: '2027-03-09' }, { every: 'month', date: 31, time: '10:00' },
    { every: 'month', nth: 2, day: 2, time: '10:00' }, { every: 'month', nth: 'last', day: 'working', time: '17:00' }, { every: 'month', date: 5, months: 3, from: '2027-03-05', time: '10:00' }, { every: 'happening' },
  ]
  for (const rule of rules) {
    assert.ok(anyRuleSchema.safeParse(rule).success, JSON.stringify(rule))
    assert.deepEqual(ruleOf(draft(ofRule(rule))), rule)
  }
})
test('"every 3 months" counts from the first date that comes, also after another day is chosen', () => {
  const d = withChange(draft({ every: 'month', date: 5 }), often(draft({ every: 'month', date: 5 }), 'month-3', NOW), NOW)
  assert.deepEqual([d.each, d.from], [3, '2027-03-05'])
  assert.equal(withChange(d, { date: 20 }, NOW).from, '2027-03-20')
})
test('limits of money and time go with a repeating job, empty means none, and the server takes them', () => {
  const x = extrasOf(draft({ goal: 'x', rupees: '25', minutes: ' ', doneWhen: '  ' }))
  assert.deepEqual([x.mostRupees, x.mostMinutes, x.doneWhen], [25, null, null])
  assert.ok(extrasSchema.safeParse(x).success)
  assert.deepEqual(extrasOf(draft(ofExtras(x))), x)
})
test('a folder goes along only for files of Google Drive', () => {
  const d = draft({ every: 'happening', onlyIf: 'drive-file', folder: ' Tenders ' })
  assert.deepEqual([extrasOf(d).onlyIf, extrasOf(d).folder], ['drive-file', 'Tenders'])
  assert.ok(extrasSchema.safeParse(extrasOf(d)).success)
  // Its number at Google goes along once the person has picked it, and comes back into the form.
  assert.equal(extrasOf(d).folderId, null)
  const picked = extrasOf({ ...d, folderId: 'abc_1' })
  assert.deepEqual([picked.folderId, extrasSchema.safeParse(picked).success, ofExtras(picked).folderId], ['abc_1', true, 'abc_1'])
  assert.equal(extrasOf({ ...d, folder: ' ', folderId: 'abc_1' }).folderId, null, 'no folder, no number')
  const was = { ...d, folderId: 'abc_1' }
  assert.deepEqual(changed({ ...was, folder: 'Bids', folderId: '' }, was), { folder: 'Bids', folderId: null }, 'another name never keeps the old number')
  assert.ok(!('folder' in extrasOf({ ...d, onlyIf: 'event' })) && !('folder' in extrasOf({ ...d, every: 'day' })))
})
test('invitations from outside count only when the person says so, and only for the calendar', () => {
  const d = draft({ every: 'happening', onlyIf: 'event' })
  assert.deepEqual([extrasOf(d).outsideToo, extrasOf({ ...d, outsideToo: true }).outsideToo], [false, true])
  assert.ok(extrasSchema.safeParse(extrasOf(d)).success)
  assert.ok(!('outsideToo' in extrasOf({ ...d, outsideToo: true, onlyIf: 'new-file' })))
  assert.equal(ofExtras({ outsideToo: true }).outsideToo, true)
})
test('a job that runs once has no last day and no count, and quiet hours need both ends', () => {
  const x = extrasOf(draft({ every: 'once', endsOn: '2027-04-01', times: '4', quietFrom: '21:00' }))
  assert.deepEqual([x.endsOn, x.times, x.quiet], [null, null, null])
})
test('a reminder is a deadline only when it was ticked, and a date without words says what the reminder says', () => {
  const day = { key: 1, on: '2027-03-09', time: '17:00', what: ' ' }
  assert.deepEqual(reminderOf(' Tender ', [day], 0), { title: 'Tender', dates: [{ on: '2027-03-09', time: '17:00', what: 'Tender' }] })
  assert.deepEqual(reminderOf('Tender', [day], 2, true).dates[0], { on: '2027-03-09', time: '17:00', what: 'Tender', daysBefore: 2, due: true })
})
test('only a question that says so takes several answers', () => {
  const q = { question: 'Which papers?', choices: ['Plan', 'Bill'] }
  assert.deepEqual(askedLines({ questions: [{ ...q, many: true }, q, { ...q, many: 'yes' }] }).map((x) => x.many), [true, false, false])
})
test('why a repeating job stands still is said in words, never as a code', () => {
  for (const why of ['said-to-end', 'last-one-still-open', 'results-not-read', 'quiet-hours']) assert.match(whyRepeat(why, 'paused') ?? '', / /, why)
  assert.doesNotMatch(whyRepeat('never-heard-of', 'paused') ?? '', /never-heard/)
})
test('a link to a list opens that list, and nothing else in the address leads anywhere', () => {
  assert.deepEqual(openedBy('?register=r1'), { view: 'knows', job: null, tab: 'lists', id: 'r1' })
  assert.deepEqual(openedBy('?week=1'), { view: 'repeats', job: null, tab: 'week' })
  assert.deepEqual([openedBy('?open=__proto__').view, openedBy('?open=toString').view, openedBy('?go=//evil.example').view], [null, null, null])
})

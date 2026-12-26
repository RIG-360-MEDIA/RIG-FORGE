// A reminder as a calendar file, read back the way a calendar reads it: unfold the lines, then take the fields.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { calendarFile } from '../../../lib/coworkers/calendar-file'

const NOW = new Date('2026-12-22T06:00:00Z')
const LINK = 'https://forge.example/dashboard/coworkers?reminders=1'
type R = Parameters<typeof calendarFile>[0]
const day = (over: Partial<R['dates'][number]> = {}): R['dates'][number] => ({ id: 'd1', on: '2026-12-30', time: '15:00', what: 'Bid, final; papers', daysBefore: null, state: 'open', due: true, ...over })
const make = (over: Partial<R> = {}): R => ({ title: 'Metro tender', draft: null, fromOutside: false, dates: [day()], ...over })
const read = (text: string): Array<Record<string, string[]>> => text.replace(/\r\n /g, '').split('BEGIN:VEVENT').slice(1).map((e) => {
  const out: Record<string, string[]> = {}
  for (const l of e.split('\r\n')) { const m = /^([A-Z]+)(?:;[^:]*)?:(.*)$/.exec(l); if (m) (out[m[1]!] ??= []).push(m[2]!) }
  return out
})

test('a deadline ends at its time, in India, and rings hours before', () => {
  const text = calendarFile(make({ dates: [day({ daysBefore: 2 })], draft: 'Dear Sir', fromOutside: true }), NOW, LINK)!
  const [e] = read(text)
  assert.deepEqual([e!.DTSTART, e!.DTEND], [['20261230T090000Z'], ['20261230T093000Z']])
  assert.deepEqual(e!.TRIGGER, ['20261228T093000Z', '20261230T053000Z'])
  assert.equal(e!.SUMMARY![0], 'By 15:00: Bid\\, final\\; papers')
  assert.match(e!.DESCRIPTION![0]!, /^Metro tender\\nA text lies ready in Forge\.\\nThe date comes from a file, website or email|^Metro tender\\nA text lies ready in Forge\.\\nThe date comes from a file\\, website or email/)
  assert.ok(e!.DESCRIPTION![0]!.endsWith(LINK))
  assert.equal(text.includes('Dear Sir'), false, 'the text itself stays in Forge')
  assert.ok(text.endsWith('END:VCALENDAR\r\n') && !/[^\r]\n/.test(text))
})

test('only what is still to come, and the same id after a date was moved', () => {
  const dates = [day({ id: 'gone', on: '2026-12-01' }), day({ id: 'done', state: 'done' }), day({ id: 'out', state: 'dropped' }), day({ id: 'told', state: 'told', due: false })]
  const events = read(calendarFile(make({ dates }), NOW, LINK)!)
  assert.deepEqual(events.map((e) => e.UID![0]), ['told@rig-forge'])
  assert.deepEqual([events[0]!.DTSTART![0], events[0]!.SUMMARY![0]], ['20261230T093000Z', 'Bid\\, final\\; papers'])
  const later = read(calendarFile(make({ dates: [day({ id: 'told', on: '2026-12-31', due: false })] }), new Date(NOW.getTime() + 60_000), LINK)!)
  assert.equal(later[0]!.UID![0], 'told@rig-forge')
  assert.ok(Number(later[0]!.SEQUENCE![0]) > Number(events[0]!.SEQUENCE![0]))
  assert.equal(calendarFile(make({ dates: dates.slice(0, 3) }), NOW, LINK), null)
})

test('Hindi is folded between letters, and no word can start a line of its own', () => {
  const what = `निविदा जमा करने की अन्तिम तिथि `.repeat(6).trim()
  const text = calendarFile(make({ dates: [day({ what: `${what}\r\nBEGIN:VALARM`, due: false })] }), NOW, LINK)!
  for (const l of text.split('\r\n')) assert.ok(Buffer.byteLength(l) <= 75, `${Buffer.byteLength(l)}`)
  assert.equal(read(text)[0]!.SUMMARY![0], `${what} \\nBEGIN:VALARM`)
  assert.equal(text.split('\r\nBEGIN:VALARM\r\n').length, 2)
})

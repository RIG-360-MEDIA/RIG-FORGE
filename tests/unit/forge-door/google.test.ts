// Plan step 52: calendar and mail are read for the one who asks, never in a
// group, and what Google holds is only text.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { calendar, mail, type Google } from '../../../lib/rag/forge-door/facts/q-google'
import type { Viewer } from '../../../lib/rag/forge-door/facts/rights'

const asked: string[] = []
const google = (on = true): Google => ({
  calendarOn: async () => on,
  events: async (userId, range) => { asked.push(`${userId} ${range.timeMin}`); return [{ title: 'Site\nvisit', start: '2026-06-11T10:30:00+05:30', location: null }] },
  mailOn: async () => on,
  messages: async (userId, query) => { asked.push(`${userId} ${query}`); return [{ from: 'A <a@made.up>', subject: null, date: null }] },
})
const viewer = (alone: boolean): Viewer => ({ asker: { id: 'u-1', name: 'Test' }, projects: {}, tasks: {}, tickets: {}, people: {}, payments: false, alone })
const NOW = new Date('2026-06-10T06:00:00Z')

test('a group or an unconnected account is given nothing and Google is not asked', async () => {
  asked.length = 0
  assert.equal((await calendar(viewer(false), {}, NOW, google())).total, 0)
  assert.equal((await mail(viewer(false), { unknown: [] }, google())).total, 0)
  assert.match((await mail(viewer(true), { unknown: [] }, google(false))).title, /not connected/)
  assert.deepEqual(asked, [])
})

test('tomorrow is the India day, and a name narrows only the sender', async () => {
  asked.length = 0
  const events = await calendar(viewer(true), { due: 'tomorrow' }, NOW, google())
  assert.equal(asked[0], 'u-1 2026-06-10T18:30:00.000Z')
  assert.match(events.rows[0]!.text, /Site visit/)
  const letters = await mail(viewer(true), { status: 'UNREAD', unknown: ['asha}{', 'OR'] }, google())
  assert.equal(asked[1], 'u-1 in:inbox is:unread from:asha from:OR')
  assert.match(letters.rows[0]!.text, /\(no subject\)/)
})

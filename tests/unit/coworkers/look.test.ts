// After a lost answer: each tool that reaches outside tells rightly whether the thing happened. The danger is saying
// "it did not" when it did, because then it is sent twice; so every doubt must come out as "unknown".
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { CoworkerDb } from '../../../lib/coworkers/db'
import type { GoogleDoor } from '../../../lib/coworkers/google'
import type { CommandSender } from '../../../lib/coworkers/link'
import { newsText } from '../../../lib/coworkers/look-back'
import type { Plugins } from '../../../lib/coworkers/plugins'
import type { Comment, Post, SocialDoor } from '../../../lib/coworkers/social'
import { NotDoneError, ToolRegistry, type LookContext, type LookedBack, type ToolDef } from '../../../lib/coworkers/tools'
import { googleTools } from '../../../lib/coworkers/tools-google'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { pcTools } from '../../../lib/coworkers/tools-pc'
import { socialTools } from '../../../lib/coworkers/tools-social'

const BEGAN = Date.parse('2027-01-15T10:00:00Z')
const at = (seconds: number): string => new Date(BEGAN + seconds * 1000).toISOString()
const FILE = { id: 'f1', name: 'plan.pdf', type: 'pdf', bytes: Buffer.alloc(1234) }
const db = { tx: async (fn: (q: unknown) => unknown) => fn(async (sql: string, ...p: unknown[]) => (/WITH RECURSIVE/.test(sql) ? [{ id: p[1] }] : p[2] === 'f1' ? [FILE] : [])) } as unknown as CoworkerDb
type Look = (what: string, args: unknown, last?: boolean) => Promise<LookedBack>
function looker(tools: ToolDef[]): Look {
  const reg = new ToolRegistry(tools)
  return async (what, args, last = false) => {
    const d = reg.find(...(what.split('.') as [string, string]))!
    return d.check!(d.args.parse(args) as never, { orgId: 'o', userId: 'u', jobId: 'j', actionId: 'a', signal: new AbortController().signal, startedAt: new Date(BEGAN), last } as LookContext)
  }
}
const is = async (p: Promise<LookedBack>): Promise<string> => (await p).happened

test('email: found only in "Sent", to the same people, with that subject, after we began', async () => {
  let sent: Array<Record<string, unknown>> = []
  const asked: string[] = []
  const look = looker(googleTools({ mail: { search: async (_w: unknown, q: string) => { asked.push(q); return { messages: sent } } } } as unknown as GoogleDoor, db))
  const mail = { to: ['a@x.test', 'b@x.test'], cc: [], subject: 'Plan  for you', text: 'Hello', files: [] }
  const got = { id: 'm', to: 'Asha <A@x.test>, b@x.test', subject: 'Plan for you', date: at(3) }
  const cases: Array<[string, Array<Record<string, unknown>>, 'yes' | 'no']> = [
    ['there', [got], 'yes'], ['nothing', [], 'no'], ['another subject', [{ ...got, subject: 'Plan' }], 'no'], ['one person missing', [{ ...got, to: 'a@x.test' }], 'no'],
    ['a longer address that holds this one', [{ ...got, to: 'aa@x.test, b@x.test.example' }], 'no'], ['the same mail from yesterday', [{ ...got, date: at(-86_400) }], 'no'], ['no date', [{ ...got, date: null }], 'no'],
  ]
  for (const [name, messages, want] of cases) {
    sent = messages
    assert.equal(await is(look('mail.send', mail, true)), want, name)
    assert.equal(await is(look('mail.send', mail)), want === 'yes' ? 'yes' : 'unknown', `${name}, too early to say no`)
  }
  assert.ok(asked.every((q) => /^in:sent /.test(q)))
  // 25 newer ones hide it: a list that was cut off proves nothing.
  sent = Array.from({ length: 25 }, (_, i) => ({ id: `${i}`, to: 'z@x.test', subject: 'Other', date: at(5 + i) }))
  assert.equal(await is(look('mail.send', mail, true)), 'unknown')
  sent = [...sent.slice(0, 24), { id: 'old', to: 'z@x.test', subject: 'Other', date: at(-600) }]
  assert.equal(await is(look('mail.send', mail, true)), 'no', 'the list goes back to before we began')
})

test('calendar and Drive', async () => {
  let events: Array<Record<string, unknown>> = []
  let files: Array<Record<string, unknown>> = []
  let one: unknown = { title: 'Visit', start: at(3600), end: at(7200), guests: [], cancelled: false }
  const look = looker(googleTools({
    calendar: { list: async () => events, get: async () => { if (one instanceof Error) throw one; return one } }, drive: { search: async () => ({ results: files }) },
  } as unknown as GoogleDoor, db))
  const event = { title: 'Visit', start: '2027-01-15T16:30:00+05:30', end: '2027-01-15T17:30:00+05:30', place: '', notes: '', video: false }
  events = [{ title: 'Visit', start: '2027-01-15T11:00:00Z', end: '2027-01-15T12:00:00Z' }]
  assert.equal(await is(look('calendar.add', event)), 'yes', 'the same moment, written another way')
  assert.equal(await is(look('calendar.invite', { ...event, guests: ['a@x.test'] })), 'yes')
  events = [{ title: 'Visit', start: '2027-01-15T11:30:00Z', end: '2027-01-15T12:00:00Z' }]
  assert.deepEqual([await is(look('calendar.add', event)), await is(look('calendar.add', event, true))], ['unknown', 'no'])
  events = Array.from({ length: 100 }, () => ({ title: 'x', start: at(0), end: at(1) }))
  assert.equal(await is(look('calendar.add', event, true)), 'unknown', 'too many to see all')

  const ref = { id: 'e', title: 'Visit', start: at(0) }
  assert.equal(await is(look('calendar.move', { event: ref, start: at(3600), end: at(7200) })), 'yes')
  assert.equal(await is(look('calendar.move', { event: ref, start: at(3600), end: at(9000) }, true)), 'no')
  assert.equal(await is(look('calendar.cancel', { event: ref }, true)), 'no')
  one = { ...(one as object), cancelled: true }
  assert.equal(await is(look('calendar.cancel', { event: ref })), 'yes')
  one = new NotDoneError('not-found')
  assert.equal(await is(look('calendar.cancel', { event: ref })), 'yes')
  one = new NotDoneError('google-not-connected')
  await assert.rejects(look('calendar.cancel', { event: ref }, true), /google-not-connected/, 'not being able to look is not a yes')

  files = [{ name: 'Report', modifiedTime: at(2) }]
  assert.equal(await is(look('drive.folder', { name: 'Report', parent: null })), 'yes')
  files = [{ name: 'Report', modifiedTime: at(-3600) }, { name: 'Report 2', modifiedTime: at(2) }]
  assert.equal(await is(look('drive.doc', { name: 'Report', text: 'x', parent: null }, true)), 'no', 'an older one of that name proves nothing')
})

test('files on the PC: each one is looked for; half done is said as half done', async () => {
  let disk: Record<string, number> = {}
  let more = false
  const asked: Array<[string, boolean]> = []
  const sender = { send: async (_c: unknown, _k: string, what: string, a: { folder: string }, effect: boolean) => {
    asked.push([what, effect])
    const inside = Object.keys(disk).filter((p) => p.slice(0, p.lastIndexOf('\\')) === a.folder.replace(/\\$/, ''))
    return { folders: inside.filter((p) => disk[p] === -1), files: inside.filter((p) => disk[p]! >= 0).map((path) => ({ path, bytes: disk[path], changed: at(0), seen: 's' })), more }
  } } as unknown as CommandSender
  const look = looker(pcTools({ db, sender }))
  const save = { file: 'f1', name: 'plan.pdf', path: 'C:\\Work\\plan.pdf' }
  assert.equal(await is(look('pc.save', save, true)), 'no')
  disk = { 'C:\\Work\\Plan.pdf': 1234 }
  assert.equal(await is(look('pc.save', save)), 'yes', 'Windows does not tell capital letters apart')
  disk = { 'C:\\Work\\plan.pdf': 99 }
  assert.equal(await is(look('pc.save', save, true)), 'no', 'another file stands there')
  disk = {}
  assert.equal(await is(look('pc.save', { ...save, file: 'f9' }, true)), 'unknown', 'our own copy is gone, so there is nothing to compare with')

  const two = { files: [{ from: 'C:\\Work\\a.pdf', to: 'C:\\Old\\a.pdf', seen: 's' }, { from: 'C:\\Work\\b.pdf', to: 'C:\\Old\\b.pdf', seen: 's' }] }
  disk = { 'C:\\Old\\a.pdf': 1, 'C:\\Old\\b.pdf': 1 }
  assert.deepEqual([await is(look('pc.move', two)), await is(look('pc.copy', two))], ['yes', 'yes'])
  disk = { 'C:\\Old\\a.pdf': 1, 'C:\\Work\\b.pdf': 1 }
  assert.equal(await is(look('pc.move', two)), 'unknown', 'it may still be going on')
  assert.deepEqual(await look('pc.move', two, true), { happened: 'part', said: 'Done for 1 of 2. Not done: C:\\Work\\b.pdf' })
  disk = { 'C:\\Old\\a.pdf': 1, 'C:\\Work\\a.pdf': 1, 'C:\\Work\\b.pdf': 1 }
  assert.equal(await is(look('pc.move', two, true)), 'no', 'a file still at its old place was not moved')

  disk = { 'C:\\Work\\New': -1 }
  assert.equal(await is(look('pc.folder', { path: 'C:\\Work\\New' })), 'yes')
  assert.equal(await is(look('pc.folder', { path: 'D:\\New' }, true)), 'no')
  const bin = { files: [{ path: 'C:\\Work\\a.pdf', seen: 's' }] }
  assert.equal(await is(look('pc.bin', bin)), 'yes')
  disk = { 'C:\\Work\\a.pdf': 5 }
  assert.equal(await is(look('pc.bin', bin, true)), 'no')
  disk = {}; more = true
  await assert.rejects(look('pc.bin', bin, true), /too-long/, 'a folder too long to list proves nothing: the file may be further down')
  assert.ok(asked.every(([what, effect]) => what === 'pc.list' && !effect), 'looking changes nothing')
})

test('social media: posts, answers and deleting', async () => {
  let posts: Post[] = []
  let comments: Comment[] = []
  const post = (id: string, text: string, when: string): Post => ({ id, text, at: when, link: null, likes: 0, comments: 0, shares: 0 })
  const look = looker(socialTools({ db, plugins: { usable: async () => [{ id: 's1', name: 'Page', kind: 'social', address: 'facebook' }] } as unknown as Plugins, social: { posts: async () => posts, comments: async () => comments } as unknown as SocialDoor }))
  const account = { id: 's1', name: 'Page' }
  const publish = { account, text: 'New project!', link: null, picture: null }
  posts = [post('1', 'New project!', at(4))]
  assert.equal(await is(look('social.publish', publish)), 'yes')
  posts = [post('1', 'New project!', at(-4000))]
  assert.equal(await is(look('social.publish', publish, true)), 'no', 'the same words last week are another post')
  posts = Array.from({ length: 50 }, (_, i) => post(`${i}`, 'x', at(9)))
  assert.equal(await is(look('social.publish', publish, true)), 'unknown')
  const remove = { account, post: { id: '7', text: 'x' } }
  assert.equal(await is(look('social.delete', { account, post: { id: '9', text: 'x' } }, true)), 'no')
  assert.equal(await is(look('social.delete', { account, post: { id: '99', text: 'x' } }, true)), 'unknown')
  posts = []
  assert.equal(await is(look('social.delete', remove)), 'yes')
  const answer = { account, post: { id: '7', text: 'x' }, comment: { id: 'c', text: 'Nice' }, text: 'Thank you' }
  assert.equal(await is(look('social.reply', answer, true)), 'unknown', 'answers are not always listed')
  comments = [{ id: 'd', by: 'Page', text: 'Thank you', at: at(2) }]
  assert.equal(await is(look('social.reply', answer)), 'yes')
})

test('own things: notes, coworkers, repeating jobs', async () => {
  const have = { notes: [{ id: 'n1' }], mates: [{ name: 'Rita', does: 'Reads', instructions: 'Read' }], schedules: [{ id: 's1', status: 'on', goal: 'Report', when: 'Every day at 9 am' }] }
  const look = looker(ownTools({ db, skills: {}, notes: { list: async () => have.notes }, mates: { list: async () => have.mates }, schedules: { list: async () => have.schedules } } as never))
  assert.equal(await is(look('memory.forget', { note: { id: 'n1', topic: 't' } }, true)), 'no')
  assert.equal(await is(look('memory.forget', { note: { id: 'n2', topic: 't' } })), 'yes')
  const pause = { schedule: { id: 's1', goal: 'Report' } }
  assert.equal(await is(look('schedules.pause', pause, true)), 'no')
  have.schedules[0]!.status = 'off'
  assert.equal(await is(look('schedules.pause', pause)), 'yes')
})

test('what is told is plain and says what to do', () => {
  assert.equal(newsText('t1c0', 'Email to Asha', 'yes'), 'Forge looked again: "Email to Asha" (step t1c0) did happen. Do not do it again.')
  assert.equal(newsText(null, 'Email to Asha', 'no'), 'Forge looked again: "Email to Asha" did not happen.')
  assert.equal(newsText(null, 'Move 2 files', 'part', 'Done for 1 of 2. Not done: b.pdf'), 'Forge looked again: "Move 2 files" happened only in part. Done for 1 of 2. Not done: b.pdf.')
})

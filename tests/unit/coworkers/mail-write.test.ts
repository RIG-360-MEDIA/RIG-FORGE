// Writing email with the real Google library against a pretend Gmail: answers in the same talk, drafts, labels, out of the
// inbox, and after a lost answer the question "did it happen?".
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { baseSubject } from '../../../lib/coworkers/tools-mail-write'
import { header, mailText } from '../../../lib/coworkers/mail-text'
import { bench, type Bench } from '../../coworkers-lab/mail/bench'
import { plainMail, type Kept } from '../../coworkers-lab/mail/gmail'

let b: Bench
before(async () => { b = await bench() })
after(async () => { await b.gmail.stop() })
beforeEach(() => { b.gmail.scopes = ['modify', 'send']; b.gmail.lose = []; b.gmail.fail = []; b.gmail.asked = [] })
const RAVI = 'Ravi Rao <ravi@build.example>'
const mail = { to: ['ravi@build.example'], cc: [] as string[], subject: 'Rates', text: 'Hello Ravi', files: [] as Array<{ id: string; name: string }> }
const PLAN = { id: 'f1', name: 'plan.pdf' }
const newest = (label: string): Kept => b.gmail.mails.filter((m) => m.labelIds.includes(label)).at(-1)!
const sent = (): number => b.gmail.mails.filter((m) => m.labelIds.includes('SENT')).length
/** The request goes through, the answer does not come back. */
const lost = async (path: RegExp, act: () => Promise<unknown>): Promise<void> => { b.gmail.lose.push(path); await assert.rejects(act(), (e: Error) => e.name !== 'NotDoneError', 'nobody can say whether it happened') }

test('what changes the mailbox and what leaves it have the right risk', () => {
  assert.ok(b.has('mailbox.draft') && b.has('mailbox.send'))
  for (const bad of ['mail.delete', 'mailbox.delete', 'mailbox.trash']) assert.equal(b.has(bad), false)
})

test('an answer goes into the same talk with the right lines, and carries its file', async () => {
  const m = b.gmail.put(plainMail({ from: RAVI, subject: 'Slab', text: 'When?', id: '<q1@build.example>', more: ['References: <q0@build.example>'] }), { thread: 'slab' })
  const r = await b.run('mail.send', { ...mail, subject: 'Re: Slab', files: [PLAN], replyTo: { id: m.id, name: 'Slab' } })
  const s = newest('SENT')
  assert.deepEqual([s.threadId, header(s.payload, 'In-Reply-To'), header(s.payload, 'References'), header(s.payload, 'Subject'), header(s.payload, 'To')], ['slab', '<q1@build.example>', '<q0@build.example> <q1@build.example>', 'Re: Slab', 'ravi@build.example'])
  assert.deepEqual(mailText(s.payload, null).files.map((f) => f.name), ['plan.pdf'])
  assert.equal(r.result.id, s.id)
  const n = sent()
  await assert.rejects(b.run('mail.send', { ...mail, subject: 'Something else', replyTo: { id: m.id, name: 'Slab' } }), /another-subject/)
  await assert.rejects(b.run('mail.send', { ...mail, subject: 'Re: Slab', replyTo: { id: m.id, name: 'Fees' } }), /name-does-not-match/)
  await assert.rejects(b.run('mail.send', { ...mail, subject: 'Re: Slab', replyTo: { id: 'gone', name: 'Slab' } }), /not-found/)
  assert.equal(sent(), n, 'nothing went out')
  assert.deepEqual(['Re: RE: Slab  work', 'Fwd: slab work', 'Slab work', 'Re[2]: Slab work', 'उत्तर: Slab work'].map(baseSubject), Array(5).fill('slab work'))
  assert.equal(baseSubject('Rent: May'), 'rent: may')
})

test('an answer works too where only the preview is allowed; drafts and labels are not offered there', async () => {
  const small = await bench({ whole: false })
  try {
    small.gmail.scopes = ['metadata', 'send']
    const m = small.gmail.put(plainMail({ from: RAVI, subject: 'Slab', text: 'When?', id: '<q1@x.example>' }), { thread: 'slab' })
    await small.run('mail.send', { ...mail, subject: 'Re: Slab', replyTo: { id: m.id, name: 'Slab' } })
    assert.deepEqual([small.gmail.mails.at(-1)!.threadId, small.has('mailbox.draft'), small.has('mailbox.label')], ['slab', false, false])
    await assert.rejects(small.door.mail.makeDraft({ orgId: 'o', userId: 'u' }, { ...mail, attachments: [] }), /whole-mail-not-allowed/, 'also not from inside')
  } finally { await small.gmail.stop() }
})

test('a send whose answer got lost is found by our own mark, never by another email that looks the same', async () => {
  const act = (over: object = {}) => b.run('mail.send', { ...mail, subject: 'Lost one' }, over)
  await lost(/POST \/messages\/send/, () => act())
  assert.deepEqual(await b.check('mail.send', { ...mail, subject: 'Lost one' }, { startedAt: new Date(b.gmail.now - 30_000) }), { happened: 'yes' })
  // Another step sent the very same words a moment ago: that is not this one.
  assert.deepEqual(await b.check('mail.send', { ...mail, subject: 'Lost one' }, { actionId: 'a-2', startedAt: new Date(b.gmail.now - 30_000) }), { happened: 'unknown' })
  assert.deepEqual(await b.check('mail.send', { ...mail, subject: 'Lost one' }, { actionId: 'a-2', startedAt: new Date(b.gmail.now - 30_000), last: true }), { happened: 'no' })
  assert.equal(b.gmail.mails.filter((m) => header(m.payload, 'Subject') === 'Lost one').length, 1)
  assert.ok(!header(newest('SENT').payload, 'X-Forge-Mail')!.includes('a-1'), 'the mark gives no number away')
})

test('nothing was sent yet when the look before it fails: that is a clear no', async () => {
  const n = sent()
  b.gmail.fail.push(...Array.from({ length: 9 }, () => ({ path: /GET \/profile/, status: 500 })))
  await assert.rejects(b.run('mail.send', mail), { name: 'NotDoneError', message: 'google-not-answering' })
  b.gmail.fail = [{ path: /POST \/messages\/send/, status: 400 }]
  await assert.rejects(b.run('mail.send', mail), { name: 'NotDoneError' })
  assert.equal(sent(), n)
})

test('a large file goes up the long way and arrives whole', async () => {
  const big = Buffer.concat([Buffer.from('%PDF-1.4 '), Buffer.alloc(4 * 1024 * 1024, 0xe9)])
  await b.door.mail.send({ orgId: 'o', userId: 'u' }, { ...mail, subject: 'Big', attachments: [{ filename: 'big.pdf', mimeType: 'application/pdf', content: big }], reply: { thread: 'slab', messageId: '<q1@build.example>', references: '' } })
  assert.ok(b.gmail.asked.some((a) => a.startsWith('POST upload /messages/send')))
  const part = newest('SENT').payload.parts![1]!
  assert.ok(part.bytes!.equals(big))
  assert.equal(newest('SENT').threadId, 'slab')
})

interface D { id: string; version: string }
test('a draft: made, found, read, changed; what the person put into it by hand stays', async () => {
  const m = b.gmail.put(plainMail({ from: RAVI, subject: 'Offer', text: 'Please send it', id: '<o1@x.example>' }), { thread: 'offer' })
  const n = sent()
  const d = (await b.run('mailbox.draft', { ...mail, draft: null, subject: 'Re: Offer', files: [PLAN], replyTo: { id: m.id, name: 'Offer' } })).result as unknown as D
  const list = (await b.run('mailbox.drafts', { words: null })).result.drafts as Array<D & { subject: string }>
  assert.deepEqual([list[0]!.id, list[0]!.version, list[0]!.subject], [d.id, d.version, 'Re: Offer'])
  assert.equal((await b.run('mail.read', { message: d.version })).result.text, 'Hello Ravi')
  // The person adds a hidden copy and a file in Gmail itself.
  const own = b.gmail.drafts[0]!
  b.gmail.mails = b.gmail.mails.filter((x) => x !== own.mail)
  own.mail = b.gmail.put(own.mail.raw.toString('latin1').replace(/^To: /m, 'Bcc: om@studio.example\r\nTo: ').replace('plan.pdf', 'plan.pdf').replace(/(--forge_\w+)--\r\n$/, '$1\r\nContent-Type: text/csv; name="rates.csv"\r\nContent-Disposition: attachment; filename="rates.csv"\r\n\r\na,1\r\n$1--\r\n'), { labels: ['DRAFT'], thread: 'offer' })
  await assert.rejects(b.run('mailbox.draft', { ...mail, draft: { id: d.id, version: d.version }, subject: 'Re: Offer', text: 'New words' }), /changed-meanwhile/)
  const next = (await b.run('mailbox.draft', { ...mail, draft: { id: d.id, version: own.mail.id }, subject: 'Re: Offer', text: 'New words' })).result as unknown as D & { files: string[]; bcc: string[] }
  assert.deepEqual([next.files, next.bcc, next.id], [['plan.pdf', 'rates.csv'], ['om@studio.example'], d.id])
  const now = b.gmail.drafts[0]!.mail
  assert.deepEqual([header(now.payload, 'Bcc'), header(now.payload, 'In-Reply-To'), now.threadId, mailText(now.payload, null).own], ['om@studio.example', '<o1@x.example>', 'offer', 'New words'])
  assert.equal(mailText(now.payload, null).files.length, 2)
  assert.equal(sent(), n, 'a draft is never sent by itself')
})

test('a draft whose answer got lost: found by its mark, new or changed', async () => {
  const args = { ...mail, draft: null, subject: 'Lost draft' }
  await lost(/POST \/drafts/, () => b.run('mailbox.draft', args, { actionId: 'd-1' }))
  assert.deepEqual(await b.check('mailbox.draft', args, { actionId: 'd-1', startedAt: new Date(b.gmail.now - 30_000) }), { happened: 'yes' })
  assert.deepEqual(await b.check('mailbox.draft', args, { actionId: 'd-9', startedAt: new Date(b.gmail.now - 30_000), last: true }), { happened: 'no' })
  const d = b.gmail.drafts[0]!
  const change = { ...args, draft: { id: d.id, version: d.mail.id }, text: 'x' }
  assert.deepEqual(await b.check('mailbox.draft', change, { actionId: 'd-2' }), { happened: 'unknown' })
  await b.run('mailbox.draft', change, { actionId: 'd-2' })
  assert.deepEqual(await b.check('mailbox.draft', change, { actionId: 'd-2' }), { happened: 'yes' })
})

test('sending a draft: only when the card shows all of it, exactly', async () => {
  const d = (await b.run('mailbox.draft', { ...mail, draft: null, cc: ['om@studio.example'], subject: 'Final offer', text: 'Rs 5 lakh\n\nOn Mon, 11 Jan 2027 at 10:00, Ravi <ravi@build.example> wrote:\n> Our secret budget is 9 lakh', files: [PLAN] })).result as unknown as D
  const text = (await b.run('mail.read', { message: d.version })).result.text as string
  const right = { draft: { id: d.id, version: d.version }, to: mail.to, cc: ['OM@studio.example'], bcc: [], subject: 'Final offer', text, files: ['plan.pdf'] }
  const n = sent()
  for (const [why, over] of [['cc', { cc: [] }], ['to', { to: ['ravi@builds.example'] }], ['bcc', { bcc: ['x@y.example'] }], ['subject', { subject: 'Offer' }], ['text', { text: 'Rs 5 lakh' }], ['files', { files: [] }]] as const) await assert.rejects(b.run('mailbox.send', { ...right, ...over }), new RegExp(`different-in-the-draft: ${why}`), why)
  await assert.rejects(b.run('mailbox.send', { ...right, draft: { id: d.id, version: 'm0' } }), /changed-meanwhile/)
  assert.equal(b.ok('mailbox.send', { ...right, to: [], cc: [] }), false, 'to nobody')
  assert.equal(sent(), n)
  await b.run('mailbox.send', right)
  assert.equal(sent(), n + 1)
  assert.equal(b.gmail.drafts.some((x) => x.id === d.id), false)
})

test('sending a draft, the answer got lost: still there means not sent; gone counts only when it stands in "Sent"', async () => {
  const make = async (subject: string) => { const d = (await b.run('mailbox.draft', { ...mail, draft: null, subject })).result as unknown as D; return { draft: { id: d.id, version: d.version }, to: mail.to, cc: [], bcc: [], subject, text: mail.text, files: [] } }
  const one = await make('Draft one')
  assert.deepEqual([await b.check('mailbox.send', one), await b.check('mailbox.send', one, { last: true })], [{ happened: 'unknown' }, { happened: 'no' }])
  const began = new Date(b.gmail.now - 30_000)
  await lost(/POST \/drafts\/send/, () => b.run('mailbox.send', one))
  // The draft carries the mark of the step that wrote it, not of the one that sent it.
  assert.deepEqual(await b.check('mailbox.send', one, { startedAt: began, actionId: 's-1' }), { happened: 'yes' })
  const two = await make('Draft two')
  b.gmail.drafts = b.gmail.drafts.filter((x) => x.id !== two.draft.id)
  assert.deepEqual(await b.check('mailbox.send', two, { last: true }), { happened: 'unknown' }, 'the person may have thrown it away')
})

const inbox = (subject: string, labels = ['INBOX', 'UNREAD']): { id: string; name: string } => ({ id: b.gmail.put(plainMail({ from: RAVI, subject, text: 'x' }), { labels }).id, name: subject })
const labelsOf = (id: string): string[] => b.gmail.mails.find((m) => m.id === id)!.labelIds
test('labels: put on, taken off, made only when asked; the answer names what really changed', async () => {
  const mails = [inbox('One'), inbox('Two')]
  await assert.rejects(b.run('mailbox.label', { mails, put: ['Tenders'], off: [] }), /no-such-label: Tenders/)
  const r = await b.run('mailbox.label', { mails, put: ['Tenders', 'starred'], off: ['unread'], make: true })
  assert.deepEqual([r.result.already, (r.result.changed as unknown[]).length], [0, 2])
  const own = b.gmail.labels.find((l) => l.name === 'Tenders')!.id
  assert.deepEqual(labelsOf(mails[0]!.id).sort(), ['INBOX', own, 'STARRED'].sort())
  const again = await b.run('mailbox.label', { mails: [...mails, inbox('Three')], put: ['tenders'], off: [] })
  assert.deepEqual([again.result.already, (again.result.changed as Array<{ name: string }>).map((m) => m.name)], [2, ['Three']])
  await b.run('mailbox.label', { mails, put: [], off: ['TENDERS'] })
  assert.ok(!labelsOf(mails[0]!.id).includes(own))
})

test('the bin, spam and other emails than the ones on the card cannot be reached', async () => {
  const m = inbox('Keep me')
  for (const bad of ['Trash', 'SPAM', 'bin', 'inbox', 'category_promotions']) await assert.rejects(b.run('mailbox.label', { mails: [m], put: [bad], off: [], make: true }), /label-not-allowed/, bad)
  await assert.rejects(b.run('mailbox.archive', { mails: [{ id: m.id, name: 'Some newsletter' }] }), /name-does-not-match/)
  await assert.rejects(b.run('mailbox.archive', { mails: [m, { id: 'gone', name: 'x' }] }), /not-found/)
  assert.deepEqual(labelsOf(m.id), ['INBOX', 'UNREAD'])
  assert.ok(b.gmail.asked.every((a) => !/DELETE|\/trash|batchDelete/.test(a)))
  assert.equal(b.ok('mailbox.label', { mails: [m], put: ['A'], off: ['a'] }), false)
  const long = inbox('A very long subject about the drainage of the lower basement floor')
  await b.run('mailbox.archive', { mails: [{ id: long.id, name: 'A very long subject about the drain…' }] })
  assert.ok(!labelsOf(long.id).includes('INBOX'))
})

test('out of the inbox and back; after a lost answer the state says whether it happened', async () => {
  const mails = [inbox('A1'), inbox('A2')]
  await lost(/batchModify/, () => b.run('mailbox.archive', { mails }))
  assert.deepEqual(await b.check('mailbox.archive', { mails }), { happened: 'yes' })
  assert.deepEqual(await b.check('mailbox.archive', { mails, back: true }, { last: true }), { happened: 'no' })
  await b.run('mailbox.archive', { mails: [mails[0]!], back: true })
  assert.deepEqual(await b.check('mailbox.archive', { mails }, { last: true }), { happened: 'part', said: 'Done for 1 of 2. Not done: A1' })
  await b.run('mailbox.label', { mails: [mails[0]!], put: ['starred'], off: [] })
  assert.deepEqual(await b.check('mailbox.label', { mails, put: ['starred'], off: [] }), { happened: 'unknown' })
  assert.deepEqual(await b.check('mailbox.label', { mails, put: ['Not there'], off: [], make: true }, { last: true }), { happened: 'no' })
})

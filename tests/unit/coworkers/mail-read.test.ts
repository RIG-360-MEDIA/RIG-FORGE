// Reading email with the real Google library against a pretend Gmail: whole texts, long ones in parts, whole talks,
// attachments, and what happens where Google allows only the short preview.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import type { AskReader } from '../../../lib/coworkers/reader'
import { bench, type Bench } from '../../coworkers-lab/mail/bench'
import { plainMail } from '../../coworkers-lab/mail/gmail'

let b: Bench
let small: Bench
before(async () => { b = await bench(); small = await bench({ whole: false }); small.gmail.scopes = ['metadata', 'send'] })
after(async () => { await b.gmail.stop(); await small.gmail.stop() })
interface Read { id: string; thread: string; from: string; subject: string; date: string; text: string; characters: number; next: number | null; olderFrom?: number; attachments: Array<{ id: string; name: string; bytes: number }>; links?: unknown[]; notes?: string[]; whole: boolean }
const RAVI = 'Ravi Rao <ravi@build.example>'

test('one email: who, when, the whole text and the older part after it', async () => {
  const m = b.gmail.put(plainMail({ from: RAVI, subject: '=?UTF-8?B?4KSo4KSV4KWN4KS24KS+?= Q-184', text: 'Approved, please go ahead.\n\nOn Mon, 11 Jan 2027 at 10:00, Asha <asha@studio.example> wrote:\n> Is Q-184 fine?' }))
  const o = await b.run('mail.read', { message: m.id })
  const r = o.result as unknown as Read
  assert.deepEqual([r.from, r.subject, r.whole, r.next], [RAVI, 'नक्शा Q-184', true, null])
  assert.match(r.date, /^Friday 15 January 2027, 10:0\d \(Indian time\)$/, 'the time Google got it, not what the email claims')
  assert.match(r.text, /^Approved, please go ahead\.\n\n\[Older emails quoted below this one\]\nOn Mon[^]*Is Q-184 fine\?$/)
  assert.equal(r.text.slice(r.olderFrom).startsWith('[Older'), true)
  assert.deepEqual([o.label, o.outsideText], ['private', true])
  assert.deepEqual(o.cover!.opened, [{ id: m.id, name: 'नक्शा Q-184', kind: 'email', span: { from: 0, to: 26, of: 26 } }])
})

test('a long email comes in parts without a hole, and counts as read only when its own text was', async () => {
  const lines = Array.from({ length: 1200 }, (_, i) => `Line ${i}: item number ${i} costs Rs ${i * 7}.`)
  const m = b.gmail.put(plainMail({ from: RAVI, subject: 'Rates', text: `${lines.join('\n')}\n\nOn Mon, 11 Jan 2027 at 10:00, Asha <asha@studio.example> wrote:\n${Array.from({ length: 900 }, (_, i) => `> old ${i} words words`).join('\n')}` }))
  let from: number | null = 0
  let text = ''
  let parts = 0
  let own = 0
  const spans: Array<{ from: number; to: number; of: number }> = []
  while (from !== null) {
    const o = await b.run('mail.read', { message: m.id, from }, { shown: 9000 })
    const r = o.result as unknown as Read
    assert.ok(JSON.stringify(r).length <= 9000, `${JSON.stringify(r).length} is more than is shown`)
    text += r.text
    if (r.olderFrom) own = r.olderFrom - 2
    spans.push(o.cover!.opened![0]!.span!)
    from = r.next
    parts++
    assert.ok(parts < 30)
  }
  assert.ok(text.startsWith(lines.join('\n')) && text.endsWith('old 899 words words'))
  assert.ok(parts > 5)
  assert.deepEqual([spans[0]!.from, Math.max(...spans.map((s) => s.to)), spans[0]!.of], [0, own, own])
  assert.equal(spans.at(-1)!.to, own, 'reading the older part adds nothing')
})

test('attachments: listed with the email, and counted as not opened', async () => {
  const m = b.gmail.put(['From: Ravi <ravi@build.example>', 'Subject: Plan', 'Content-Type: multipart/mixed; boundary=a', '', '--a', 'Content-Type: text/html', '', '<p>Plan attached. <a href="https://x.example/p">Link</a></p>', '--a', 'Content-Type: application/pdf; name="plan.pdf"', 'Content-Disposition: attachment; filename="plan.pdf"', 'Content-Transfer-Encoding: base64', '', Buffer.from('%PDF-1.4 hello').toString('base64'), '--a--', ''].join('\n'))
  const o = await b.run('mail.read', { message: m.id })
  const r = o.result as unknown as Read
  assert.deepEqual(r.attachments, [{ id: '1', name: 'plan.pdf', bytes: 14 }])
  assert.deepEqual(r.links, [{ text: 'Link', address: 'https://x.example/p' }])
  assert.equal(o.known, undefined, 'a link in an email is not opened just because it stands there')
  assert.deepEqual(o.cover!.listed!.map((x) => [x.id, x.kind]), [[m.id, 'email'], [`${m.id}/1`, 'file']])
  await assert.rejects(b.run('mail.file', { message: m.id, attachment: { id: '1', name: 'other.pdf' } }), /no-such-attachment/)
  await assert.rejects(b.run('mail.file', { message: m.id, attachment: { id: '7', name: 'plan.pdf' } }), /no-such-attachment/)
  await assert.rejects(b.run('mail.file', { message: 'nope', attachment: { id: '1', name: 'plan.pdf' } }), /not-found/)
})

interface Talk { subject: string; emails: number; mails: Array<{ id: string; from: string; date: string; text: string; readOnWith?: string; attachments?: unknown[]; draft?: boolean }>; next: number | null; whole: boolean }
test('a whole talk: oldest first by the time Google got them, each with sender and date, quotes left out', async () => {
  const at = Date.parse('2027-01-12T05:00:00Z')
  const quote = '\n\nOn Tue, 12 Jan 2027 at 10:30, Asha <asha@studio.example> wrote:\n> First words'
  b.gmail.put(plainMail({ from: RAVI, subject: 'Re: Slab', text: `Third${quote}`, date: 'Mon, 1 Jan 2001 00:00:00 +0000' }), { thread: 'talk', at: at + 2 * 3_600_000 })
  b.gmail.put(plainMail({ from: 'Asha <asha@studio.example>', to: 'ravi@build.example', subject: 'Slab', text: 'First words\n\nOn Sun, 10 Jan 2027 at 10:30, Om <om@x.example> wrote:\n> Even older, and in no other email here' }), { thread: 'talk', at, labels: ['SENT'] })
  b.gmail.put(plainMail({ from: RAVI, subject: 'Re: Slab', text: `Second${quote}` }), { thread: 'talk', at: at + 3_600_000 })
  b.gmail.put(plainMail({ from: 'Asha <asha@studio.example>', subject: 'Re: Slab', text: 'Not sent yet' }), { thread: 'talk', at: at + 3 * 3_600_000, labels: ['DRAFT'] })
  const o = await b.run('mail.thread', { thread: 'talk' })
  const r = o.result as unknown as Talk
  assert.deepEqual(r.mails.map((m) => m.text.split('\n')[0]), ['First words', 'Second', 'Third', 'Not sent yet'])
  assert.match(r.mails[0]!.text, /Even older/, 'what stands nowhere else is kept')
  assert.deepEqual(r.mails.map((m) => m.draft ?? false), [false, false, false, true])
  assert.equal(r.mails[2]!.date, 'Tuesday 12 January 2027, 12:30 (Indian time)')
  assert.deepEqual([r.subject, r.emails, r.next, o.cover!.opened!.length], ['Slab', 4, null, 4])
  await assert.rejects(b.run('mail.thread', { thread: 'nope' }), /not-found/)
})

test('a long talk in parts: every email once, and one that is longer than a part says where to read on', async () => {
  for (let i = 0; i < 12; i++) b.gmail.put(plainMail({ from: RAVI, subject: 'Long', text: i === 5 ? 'Very long. '.repeat(3000) : `Email ${i}. ${'words '.repeat(300)}` }), { thread: 'long', at: 1_800_000_000_000 + i * 1000 })
  const seen: Talk['mails'] = []
  let from: number | null = 0
  while (from !== null) {
    const r = (await b.run('mail.thread', { thread: 'long', from }, { shown: 8000 })).result as unknown as Talk
    assert.ok(JSON.stringify(r).length <= 8000, `${JSON.stringify(r).length}`)
    assert.ok(r.mails.length > 0)
    seen.push(...r.mails)
    from = r.next
  }
  assert.equal(new Set(seen.map((m) => m.id)).size, 12)
  assert.equal(seen.length, 12)
  const [, message, at] = /message (\S+), from (\d+)/.exec(seen[5]!.readOnWith!)!
  const rest = (await b.run('mail.read', { message, from: Number(at) })).result as unknown as Read
  assert.ok(rest.text.startsWith('Very') || rest.text.startsWith('long'))
})

test('only the preview is allowed: it says so, talks still work, and nothing asks for more', async () => {
  const m = small.gmail.put(plainMail({ from: RAVI, subject: "Tom's & plan", text: `It's here & ${'long '.repeat(100)}` }), { thread: 'pt' })
  const o = await small.run('mail.read', { message: m.id })
  const r = o.result as unknown as Read
  assert.equal(r.whole, false)
  assert.ok(r.text.startsWith("It's here & long") && r.text.length < 200)
  assert.deepEqual(o.cover!.opened![0]!.span, { from: 0, to: 1000, of: 2000 }, 'counts as read in part')
  assert.equal((await small.door.mail.get({ orgId: 'o', userId: 'u' }, m.id, true)).whole, false, 'even when somebody asks for all of it')
  // Found by the exam: an empty list said "no files", and the coworker sent the client the same email again.
  assert.equal('attachments' in r, false)
  assert.match(JSON.stringify(r), /Whether files are attached cannot be seen here: it does not mean that there are none/)
  const talk = (await small.run('mail.thread', { thread: 'pt' })).result as unknown as Talk
  assert.equal(talk.whole, false)
  assert.match(JSON.stringify(talk), /Whether files are attached cannot be seen here/)
  assert.ok(small.gmail.asked.every((a) => !/format=full|attachments|drafts/.test(a)), small.gmail.asked.join('\n'))
  assert.deepEqual([small.has('mail.file'), b.has('mail.file')], [false, true])
})

test('turned on here, but this person’s Google connection is still the old one: the preview comes, not a fault', async () => {
  const m = b.gmail.put(plainMail({ from: RAVI, subject: 'Hello', text: 'Some words' }))
  b.gmail.scopes = ['metadata', 'send']
  try {
    const r = (await b.run('mail.read', { message: m.id })).result as unknown as Read
    assert.deepEqual([r.whole, r.text], [false, 'Some words'])
    await assert.rejects(b.run('mail.file', { message: m.id, attachment: { id: '1', name: 'x' } }), /google-does-not-allow-this/)
  } finally { b.gmail.scopes = ['modify', 'send'] }
})

test('Google busy, gone or broken: said as it is', async () => {
  const m = b.gmail.put(plainMail({ from: RAVI, subject: 'Hello', text: 'Some words' }))
  // Google's library tries a few times by itself first.
  b.gmail.fail.push(...Array.from({ length: 8 }, () => ({ path: /messages/, status: 403, reason: 'rateLimitExceeded' })))
  await assert.rejects(b.run('mail.read', { message: m.id }), /google-is-busy/)
  b.gmail.fail = []
  await assert.rejects(b.run('mail.read', { message: 'm999' }), /not-found/)
})

test('search: the words go to Google as they are, and a list that was cut off says so', async () => {
  for (let i = 0; i < 27; i++) b.gmail.put(plainMail({ from: 'Tender Desk <no-reply@tenders.example>', subject: `Corrigendum ${i}`, text: 'New date' }))
  const o = await b.run('mail.search', { words: 'from:tenders.example subject:Corrigendum' })
  const r = o.result as { matches: number; more: boolean; messages: Array<Record<string, unknown>> }
  assert.deepEqual([r.matches, r.more, o.cover!.more], [25, true, true])
  assert.equal(r.messages[0]!.subject, 'Corrigendum 26', 'newest first')
  assert.equal('mark' in r.messages[0]!, false)
})

test('questions about emails: read in full where Google gives it, with the names of the attachments; else it says that only previews were read', async () => {
  const asked: string[] = []
  const says = JSON.stringify({ answers: [{ n: 1, answer: '9 February 2027', quote: 'The slab is cast on 9 February 2027' }] })
  const ask: AskReader = async (_c, _k, a) => { asked.push(a.messages[1]!.text); return { ok: true, reply: { text: says, finish: 'stop', tokensIn: 1, tokensOut: 1, toolCalls: [] } } as never }
  const [full, short] = [await bench({ ask }), await bench({ ask, whole: false })]
  try {
    short.gmail.scopes = ['metadata', 'send']
    const long = `Dear Asha,\n${'We checked the drawing once more. '.repeat(30)}\nThe slab is cast on 9 February 2027.`
    const questions = [{ ask: 'When is the slab cast?', kind: 'date' }]
    const m = full.gmail.put(['From: ' + RAVI, 'Subject: Slab', 'Content-Type: multipart/mixed; boundary=a', '', '--a', 'Content-Type: text/plain', '', long, '--a', 'Content-Type: application/pdf; name=Slab-12.pdf', 'Content-Disposition: attachment; filename=Slab-12.pdf', '', '%PDF-1.4', '--a--'].join('\n'))
    const o = await full.run('mail.ask', { messages: [m.id], questions })
    assert.deepEqual((o.result.answers as Array<{ answer: string; message: string }>).map((a) => [a.answer, a.message]), [['9 February 2027', m.id]])
    assert.deepEqual([o.result.notes, o.cover!.opened![0]!.span], [[], undefined])
    assert.ok(asked[0]!.includes('Attachments: Slab-12.pdf') && asked[0]!.includes('From: Ravi Rao'), asked[0])
    // Longer than the reader takes at once: the answer counts, and the email does not count as read to its end.
    const huge = full.gmail.put(plainMail({ from: RAVI, subject: 'Rates', text: `${long}\n${Array.from({ length: 3000 }, (_, i) => `Item ${i} costs Rs ${i * 7}.`).join('\n')}` }))
    assert.deepEqual((await full.run('mail.ask', { messages: [huge.id], questions })).cover!.opened![0]!.span, { from: 0, to: 1000, of: 2000 })
    const p = short.gmail.put(plainMail({ from: RAVI, subject: 'Slab', text: long }))
    const few = await short.run('mail.ask', { messages: [p.id], questions })
    assert.equal((few.result.answers as Array<{ answer: string | null }>)[0]!.answer, null, 'the preview does not say it')
    assert.ok((few.result.notes as string[]).includes('Only the short preview of each email was read.'))
    assert.deepEqual(few.cover!.opened![0]!.span, { from: 0, to: 1000, of: 2000 })
    // Google can take the wider permission back for one person at any time.
    full.gmail.fail = [{ path: new RegExp(`GET /messages/${huge.id}$`), status: 403, reason: 'insufficientPermissions' }]
    assert.ok(((await full.run('mail.ask', { messages: [m.id, huge.id], questions })).result.notes as string[]).includes('Of 1 of the 2 emails only the short preview was read.'))
  } finally { await full.gmail.stop(); await short.gmail.stop() }
})

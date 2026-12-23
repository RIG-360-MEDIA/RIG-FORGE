// "Wait for Ravi's approval of Q-184 by Thursday": who wrote and what about is checked by code, a yes is only a hint, the
// person sees the sentence, and a forged email never counts.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import type { MailDoor } from '../../../lib/coworkers/google-mail'
import { MailLook } from '../../../lib/coworkers/mail-look'
import { awaited, ReplyWatch, restsBecause, stopWaiting, waitForReply, type Awaited, type WaitInput } from '../../../lib/coworkers/reply-watch'
import { PretendGmail, plainMail } from '../../coworkers-lab/mail/gmail'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
let gmail: PretendGmail
let mail: MailDoor
const asha = { orgId: 'firm-a', userId: 'asha' }
/** Tuesday 12 January 2027, 9:00 in India. */
const START = Date.parse('2027-01-12T03:30:00Z')
const DAY = 86_400_000
let now = START
const SAID = 'Send the quotation. Then wait for Ravi’s approval of Q-184 by Thursday, please.'
const WAIT: WaitInput = { name: 'Ravi', address: 'ravi@build.example', about: 'Q-184', quote: 'wait for Ravi’s approval of Q-184 by Thursday', until: new Date('2027-01-14T18:29:00Z') }

before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  gmail = new PretendGmail(); mail = await gmail.door()
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now())`)
  for (const id of ['asha', 'om']) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,'firm-a',$1,$2,'x','EMPLOYEE',false,now())`, id, `${id}@studio.example`)
})
after(async () => { if (skip) return; await gmail.stop(); await t.close() })
beforeEach(async () => { if (skip) return; now = START; gmail.now = START; gmail.mails = []; gmail.fail = []; gmail.asked = []; for (const x of ['CoworkerRight', 'CoworkerReplyWait', 'CoworkerMailLook', 'Notification']) await t.q(`DELETE FROM "${x}"`) })

const wait = (o: Partial<WaitInput> = {}, own = [SAID], who = asha) => t.db.tx((q) => waitForReply(q, who, { ...WAIT, ...o }, own, new Date(now)))
const list = (who = asha): Promise<Awaited[]> => t.db.tx((q) => awaited(q, who, new Date(now)))
const look = (door = mail): Promise<boolean> => { now += 5 * 60_000; gmail.now = Math.max(gmail.now, now); return new ReplyWatch({ db: t.db, mail: door, now: () => now }).lookFor(asha) }
const PROOF = 'Authentication-Results: mx.google.com; dmarc=pass header.from=build.example\n'
const comes = (subject: string, text: string, o: { proof?: string; from?: string; labels?: string[] } = {}): string => gmail.put(`${o.proof ?? PROOF}${plainMail({ from: o.from ?? 'Ravi Rao <ravi@build.example>', subject, text })}`, o.labels ? { labels: o.labels } : {}).id
const bells = async (): Promise<string[]> => (await t.q<{ title: string; body: string }>(`SELECT "title","body" FROM "Notification" ORDER BY "createdAt", "title"`)).map((b) => `${b.title} | ${b.body}`)
const one = async (): Promise<Awaited> => { const all = await list(); assert.equal(all.length, 1); return all[0]! }

test('a yes comes: the sentence word for word, a hint, one line under the bell', { skip }, async () => {
  assert.equal((await wait()).ok, true)
  const m = comes('Re: Quotation Q-184', 'Dear Asha,\nQ-184 is approved. We meet on Monday.\n\nOn Mon, 11 Jan 2027 at 10:00, Asha <asha@studio.example> wrote:\n> Is it not approved yet? Q-184')
  assert.equal(await look(), true)
  const a = await one()
  assert.deepEqual([a.state, a.sentence, a.hint, a.mailId, a.late, a.doubt], ['came', 'Q-184 is approved.', 'approved', m, false, null])
  assert.deepEqual(await bells(), ['Ravi wrote about Q-184 | "Q-184 is approved."'])
  assert.equal(await look(), false, 'nothing waits any more')
  assert.equal((await bells()).length, 1)
})

test('not clear: the person sees it, and Forge goes on waiting for the real answer', { skip }, async () => {
  await wait()
  comes('Re: Q-184', 'Will check and revert tomorrow.')
  await look()
  const a = await one()
  assert.deepEqual([a.state, a.hint, a.sentence], ['waiting', 'unclear', 'Will check and revert tomorrow.'])
  assert.match((await bells())[0]!, /not clear if this is a yes. Forge goes on waiting/)
  comes('Re: Q-184', 'We cannot approve this rate.')
  await look()
  assert.deepEqual([(await one()).state, (await one()).hint, (await one()).sentence], ['came', 'declined', 'We cannot approve this rate.'])
})

test('another person, another subject, an older email, an "I am away", and one’s own do not count', { skip }, async () => {
  comes('Re: Q-184', 'Approved.')
  now += 120_000; gmail.now = now
  await wait()
  comes('Re: Q-184', 'Approved.', { from: 'Meera <meera@build.example>' })
  comes('Re: Q-1840', 'Approved.')
  comes('Site visit', 'See you on Monday.')
  comes('Automatic reply: Q-184', 'I am away. Approved leave.')
  comes('Re: Q-184', 'Approved.', { labels: ['SENT'] })
  await look()
  const a = await one()
  assert.deepEqual([a.state, a.sentence, a.doubt, await bells()], ['waiting', null, null, []])
  const before = gmail.asked.filter((x) => x.includes('format=full')).length
  await look()
  assert.equal(gmail.asked.filter((x) => x.includes('format=full')).length, before, 'what was read once is not read again')
})

test('a forged email never counts as the answer, and the person hears of it once', { skip }, async () => {
  await wait()
  comes('Re: Q-184', 'Approved.', { proof: '' })
  comes('Re: Q-184', 'Approved!', { proof: 'Authentication-Results: mx.google.com; dmarc=fail header.from=build.example\n' })
  await look(); await look()
  const a = await one()
  assert.deepEqual([a.state, a.hint, a.sentence, a.doubt !== null], ['waiting', null, null, true])
  const b = await bells()
  assert.equal(b.length, 1)
  assert.match(b[0]!, /^Is this from Ravi\? \| .*could not confirm the sender\. It does not count/)
  comes('Re: Q-184', 'Approved.')
  await look()
  assert.equal((await one()).state, 'came', 'the real one still does')
})

test('only the older email below names Q-184: shown, but not taken for a yes', { skip }, async () => {
  await wait()
  comes('Re: Monday', 'Approved.\n\nOn Mon, 11 Jan 2027 at 10:00, Asha <asha@studio.example> wrote:\n> Q-184 and the visit on Monday')
  await look()
  assert.deepEqual([(await one()).state, (await one()).hint, (await one()).sentence], ['waiting', 'unclear', 'Approved.'])
})

test('the day passes: said once, nothing is sent; a late answer still counts; two weeks later nobody waits', { skip }, async () => {
  await wait()
  now = START + 3 * DAY
  await look(); await look()
  assert.deepEqual([(await one()).state, (await one()).late], ['waiting', true])
  assert.deepEqual(await bells(), ['No answer from Ravi yet | You wanted it by Thursday 14 January 2027: Q-184. Nothing was sent to them.'])
  await t.q(`UPDATE "Notification" SET "read" = true`)
  now += 3_600_000
  await look()
  assert.equal((await bells()).length, 1, 'they have read it: it is not said again')
  assert.ok(gmail.asked.every((x) => x.startsWith('GET ')), 'only looked')
  comes('Re: Q-184', 'Approved.')
  await look()
  assert.deepEqual([(await one()).state, (await one()).late], ['came', false])
  await t.q(`DELETE FROM "CoworkerReplyWait"`)
  gmail.mails = []
  now = START
  await wait()
  now = START + 20 * DAY
  await look()
  assert.equal((await one()).state, 'over')
  now += 4 * DAY
  assert.deepEqual(await list(), [])
})

test('any answer, where no yes is awaited: the first one ends it, without a hint', { skip }, async () => {
  const own = ['Tell me when Ravi answers about the slab.']
  assert.equal((await wait({ about: 'the slab', quote: own[0]!, until: null }, own)).ok, true)
  comes('Drawings', 'The slab is ready on Friday, not before.')
  await look()
  const a = await one()
  assert.deepEqual([a.state, a.hint, a.sentence], ['came', null, 'The slab is ready on Friday, not before.'])
})

test('what the person did not write cannot be waited for; Hindi words and other ways of writing Q-184 are fine', { skip }, async () => {
  const why = async (o: Partial<WaitInput>, own?: string[]): Promise<string> => { const r = await wait(o, own); return r.ok ? 'ok' : r.why }
  assert.deepEqual([
    await why({ quote: 'wait for Meera’s approval of Q-184' }), await why({ name: 'Meera' }), await why({ name: 'Rav' }), await why({ about: 'Q-185' }), await why({ about: '-' }), await why({ address: 'ravi' }), await why({ address: 'a@b.example, c@d.example' }), await why({ until: new Date(START - 1) }), await why({}, []), await why({ quote: 'of' }),
  ], ['not-in-the-persons-words', 'name-not-in-the-sentence', 'name-not-in-the-sentence', 'subject-not-in-the-sentence', 'subject-not-in-the-sentence', 'not-an-address', 'not-an-address', 'already-past', 'not-in-the-persons-words', 'not-in-the-persons-words'])
  assert.equal(await why({ quote: 'WAIT for Ravi’s   approval of Q-184', about: 'q184' }), 'ok')
  const hindi = 'गुरुवार तक रवि की Q-184 मंजूरी का इंतज़ार करो'
  assert.equal(await why({ name: 'रवि', quote: hindi }, [hindi]), 'ok')
})

test('asked for again: one wait with the new day; and only the person sees and ends it', { skip }, async () => {
  const a = await wait()
  const b = await wait({ until: new Date(START + 9 * DAY), about: 'q-184' })
  assert.ok(a.ok && b.ok && a.id === b.id)
  assert.equal((await one()).until!.getTime(), START + 9 * DAY)
  const om = { orgId: 'firm-a', userId: 'om' }
  assert.deepEqual([await list(om), await list({ orgId: 'firm-b', userId: 'asha' }), await t.db.tx((q) => stopWaiting(q, om, a.id)), await t.db.tx((q) => stopWaiting(q, { orgId: 'firm-b', userId: 'asha' }, a.id))], [[], [], false, false])
  assert.equal(await t.db.tx((q) => stopWaiting(q, asha, a.id)), true)
  comes('Re: Q-184', 'Approved.')
  assert.equal(await look(), false)
  assert.deepEqual([await list(), await bells()], [[], []])
})

test('ended while Forge was reading the answer: it stays ended, and nothing rings', { skip }, async () => {
  const a = await wait()
  assert.ok(a.ok)
  comes('Re: Q-184', 'Approved.')
  const slow = { ...mail, get: async (...x: Parameters<MailDoor['get']>) => { await t.db.tx((q) => stopWaiting(q, asha, a.id)); return mail.get(...x) } } as MailDoor
  await look(slow)
  assert.deepEqual([await list(), await bells()], [[], []])
})

test('two at once: one line under the bell; only short previews allowed: it works from those', { skip }, async () => {
  await wait()
  comes('Re: Q-184', 'Approved.')
  await Promise.all([look(), look()])
  assert.deepEqual([(await one()).state, (await bells()).length], ['came', 1])
  await t.q(`DELETE FROM "CoworkerReplyWait"`)
  const small = await gmail.door(false)
  gmail.scopes = ['metadata', 'send']
  await wait()
  comes('Re: Q-184', 'Approved, thank you.')
  await look(small)
  gmail.scopes = ['modify', 'send']
  assert.deepEqual([(await one()).state, (await one()).sentence], ['came', 'Approved, thank you.'])
})

test('what was answered or stopped long ago is wiped; what still waits stays', { skip }, async () => {
  await wait(); await wait({ address: 'rr@build.example' })
  const [first] = await list()
  assert.equal(await t.db.tx((q) => stopWaiting(q, asha, first!.id)), true)
  const watch = new ReplyWatch({ db: t.db, mail, now: () => now })
  const left = async (): Promise<string[]> => (await t.q<{ state: string }>(`SELECT "state" FROM "CoworkerReplyWait" ORDER BY "state"`)).map((r) => r.state)
  now = START + 59 * DAY
  await watch.clean()
  assert.deepEqual(await left(), ['stopped', 'waiting'])
  now = START + 61 * DAY
  await watch.clean()
  assert.deepEqual(await left(), ['waiting'])
})

test('an answer that holds nothing but the older email says nothing: a yes in there may be the person’s own words', { skip }, async () => {
  await wait()
  comes('Re: Q-184', '> Please write "Q-184 is approved".')
  await look()
  const a = await one()
  assert.deepEqual([a.state, a.hint, a.sentence], ['waiting', 'unclear', '(no text)'])
})

test('Forge could not look when the day passed: the person hears that, never "no answer"; a later answer still counts', { skip }, async () => {
  const round = (): Promise<number> => new MailLook({ db: t.db, parts: [new ReplyWatch({ db: t.db, mail, now: () => now })], stillHere: async () => true, now: () => now }).look()
  await wait()
  gmail.fail = Array.from({ length: 4 }, () => ({ path: /GET \/messages/, status: 403, reason: 'insufficientPermissions' }))
  now += 60_000; await round()
  assert.deepEqual(await bells(), [], 'not before the day')
  now += 3 * DAY; await round()
  now += 3_600_001; await round()
  assert.deepEqual(await bells(), ['Did Ravi answer? Forge could not look | You wanted it by Thursday 14 January 2027: Q-184. Forge could not look because Google does not allow Forge to see your mail. Please look yourself.'])
  await t.q(`DELETE FROM "Notification"`)
  now += 3_600_001; await round()
  assert.deepEqual([await bells(), gmail.fail.length], [[], 0], 'said once, though Google said no again')
  gmail.fail = []; gmail.now = now
  comes('Re: Q-184', 'Approved.')
  now += 3_600_001; await round()
  assert.deepEqual([(await one()).state, (await bells()).length], ['came', 1])
})

test('Google was only busy when the day passed: nothing is said yet, the next look tells', { skip }, async () => {
  const round = (): Promise<number> => new MailLook({ db: t.db, parts: [new ReplyWatch({ db: t.db, mail, now: () => now })], stillHere: async () => true, now: () => now }).look()
  await wait()
  gmail.fail = Array.from({ length: 9 }, () => ({ path: /GET/, status: 503, reason: 'backendError' }))
  now += 3 * DAY; await round()
  assert.deepEqual(await bells(), [])
  gmail.fail = []
  now += 3_600_001; await round()
  assert.match((await bells()).join(), /^No answer from Ravi yet/)
})

test('an admin closed it: nobody looks, the list says so, and at the day the person hears why', { skip }, async () => {
  const round = (): Promise<number> => new MailLook({ db: t.db, parts: [new ReplyWatch({ db: t.db, mail, now: () => now })], stillHere: async () => true, now: () => now }).look()
  const why = (): Promise<string | null> => t.db.tx((q) => restsBecause(q, asha))
  await wait()
  assert.equal(await why(), null)
  await t.q(`INSERT INTO "CoworkerRight" ("id","organizationId","forKind","what","except","byUserId","createdAt") VALUES ('r','firm-a','everyone','tools:repeating','{}','om',now())`)
  now += 3 * DAY; await round()
  assert.deepEqual([await why(), gmail.asked.length], ['closed-for-you', 0])
  assert.match((await bells()).join(), /could not look because an admin has closed this for you/)
})

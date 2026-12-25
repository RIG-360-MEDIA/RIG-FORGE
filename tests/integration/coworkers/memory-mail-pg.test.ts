// Words that came by email are heard, and are never taken for words the person typed in Forge: nothing is remembered from
// them without a yes, and nothing that was forgotten comes back through them.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { say } from '../../../lib/coworkers/chat'
import { MailNotes, setNotes } from '../../../lib/coworkers/mail-notes'
import { learnOnce } from '../../../lib/coworkers/memory-learn'
import { Notes } from '../../../lib/coworkers/notes'
import { bell } from '../../../lib/coworkers/notify'
import { startJob } from '../../../lib/coworkers/start'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { PretendGmail, plainMail } from '../../coworkers-lab/mail/gmail'
import { freshDatabase, keys, skip, type TestDb } from './harness'
import { makeWorld } from './world'

let t: TestDb
let gmail: PretendGmail
const asha = { orgId: 'firm-a', userId: 'asha' }
const START = Date.parse('2027-01-15T03:30:00Z')
const MINUTES = 60_000
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  gmail = new PretendGmail()
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now())`)
  await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ('asha','firm-a','asha','asha@office.example','x','EMPLOYEE',false,now())`)
})
after(async () => { if (skip) return; await gmail.stop(); await t.close() })

test('an answer by email reaches the job, and does not bring back what was forgotten; the same words typed in Forge do', { skip }, async () => {
  const mail = await gmail.door()
  let now = START
  gmail.now = START
  const at = new Date(START - 60 * MINUTES).toISOString()
  await t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","maxSteps","steps","deadlineAt","createdAt","updatedAt") VALUES ('j-1','firm-a','asha','w05','Write the offer for the Lake House','waiting',60,3,$1::timestamptz,$2::timestamptz,$2::timestamptz)`, new Date(START + 9 * 86_400_000).toISOString(), at)
  await t.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","args","hash","risk","summary","status","createdAt","expiresAt") VALUES ('a-1','firm-a','j-1','k','mail','send','{}'::jsonb,repeat('a',64),'S','Send','waiting',$1::timestamptz,$1::timestamptz + interval '9 days')`, at)
  await t.db.tx((q) => bell(q, { id: 'j-1', organizationId: 'firm-a', userId: 'asha', coworkerId: 'w05', goal: 'Write the offer', scheduleId: null, createdAt: new Date(at) }, 'needs-a-yes', new Date(now)))
  await t.db.tx((q) => setNotes(q, asha, 'short', new Date(now)))
  const look = async (): Promise<void> => { now += 11 * MINUTES; gmail.now = now; await new MailNotes({ db: t.db, mail, host: 'forge.example', now: () => now }).lookFor(asha) }
  await look()
  const notes = new Notes({ db: t.db, now: () => now })
  const paint = { scope: 'me' as const, projectId: null, topic: 'Paint', text: 'Never use Zorvex paint' }
  assert.ok((await notes.write(asha, paint)).ok)
  await notes.remove(asha, (await notes.list(asha))[0]!.id)
  now += 1000

  const words = 'Remember to never use Zorvex paint. Take the 125 mm slab.'
  const subject = gmail.mails.find((m) => m.labelIds.includes('SENT'))!.payload.headers.find((h) => h.name === 'Subject')!.value
  gmail.put(plainMail({ from: gmail.own, to: gmail.own, subject: `Re: ${subject}`, text: words }), { labels: ['SENT', 'INBOX'] })
  await look()
  const [m, ...more] = await t.q<{ text: string; parts: unknown }>(`SELECT "text","parts" FROM "CoworkerMessage" WHERE "jobId" = 'j-1' AND "role" = 'person'`)
  assert.ok(m !== undefined && more.length === 0 && m.text.startsWith(words), 'the coworker hears it')
  assert.deepEqual(m.parts, [{ from: 0, to: m.text.length, how: 'pasted' }])
  const again = async (): Promise<string> => { const r = await notes.fromCoworker({ ...asha, jobId: 'j-1' }, { ...paint, source: null }); return r.ok ? 'kept' : r.why }
  assert.equal(await again(), 'was-forgotten')
  assert.ok((await say(t.db, asha, 'j-1', words, new Date(now))).ok)
  assert.equal(await again(), 'kept')
})

test('nothing is learned from the first words of a job that an email started; what the person then types is looked at', { skip }, async () => {
  for (const table of ['CoworkerNote', 'CoworkerForgotten', 'CoworkerPerson', 'CoworkerJob']) await t.q(`DELETE FROM "${table}"`)
  const asked: string[] = []
  const w = await makeWorld(t, async (h) => {
    if (h.coworker !== 'aside') return 'Fine.'
    asked.push(h.brief)
    return JSON.stringify(h.turn === 2 ? [] : [{ topic: 'Letter language', fact: 'Always write letters in Hindi', quote: 'always write my letters in Hindi' }])
  })
  const now = (): number => w.s.clock.ms
  const notes = new Notes({ db: t.db, now })
  const learn = (): Promise<number | null> => learnOnce({ db: t.db, notes, now, lookMs: 5, ask: (who, key, ask, signal) => w.door.ask(issueTicket(who, 'model-door', keys, now()), key, ask, 'coworker', signal) })
  const r = await t.db.tx((q) => startJob(q, asha, { goal: 'Answer it, and always write my letters in Hindi.', coworkerId: 'w01', modelId: 'qwen', projectId: null, by: 'mail' }, new Date(now())))
  assert.ok(r.ok, JSON.stringify(r))
  await t.q(`UPDATE "CoworkerJob" SET "mailStartId" = 'rule-1' WHERE "id" = $1`, r.id)
  await w.drain()
  w.s.clock.ms += 11 * MINUTES
  assert.deepEqual([await learn(), asked.length], [null, 0], 'the model is not even asked')
  assert.ok((await say(t.db, asha, r.id, 'always write my letters in Hindi', new Date(now()))).ok)
  await w.drain()
  w.s.clock.ms += 11 * MINUTES
  assert.equal(await learn(), 1)
  assert.deepEqual((await notes.list(asha)).map((n) => n.topic), ['Letter language'])
  assert.deepEqual(w.faults, [])
})

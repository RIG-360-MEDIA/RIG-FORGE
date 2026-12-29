// The rows found late: nods start no search, how many notes are kept is said, a fact that is over, a no that stays a no,
// rules for one coworker, what the firm never writes, notes that come up while reading, and how drafts end.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { z } from 'zod'

import { say } from '../../../lib/coworkers/chat'
import { Mates } from '../../../lib/coworkers/mates'
import { memoryCare } from '../../../lib/coworkers/memory-care'
import { makeCards, type JobCard } from '../../../lib/coworkers/memory-card'
import { FirmForm, neverIn } from '../../../lib/coworkers/memory-firm'
import { saidNoTo, sayNo } from '../../../lib/coworkers/memory-no'
import { firmDrafts, myDrafts } from '../../../lib/coworkers/memory-trust'
import { askUndo } from '../../../lib/coworkers/undo'
import { usedIn } from '../../../lib/coworkers/memory-used'
import { Notes, type NoteView } from '../../../lib/coworkers/notes'
import { Schedules } from '../../../lib/coworkers/schedules'
import { Skills } from '../../../lib/coworkers/skills'
import { defineAction, type ToolDef } from '../../../lib/coworkers/tools'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script, type WorldOptions } from './world'

let t: TestDb
const P = (orgId: string, userId: string) => ({ orgId, userId })
const [asha, ravi, boss, zoya] = [P('firm-a', 'asha'), P('firm-a', 'ravi'), P('firm-a', 'boss'), P('firm-b', 'zoya')]
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org, role] of [['asha', 'firm-a', 'EMPLOYEE'], ['ravi', 'firm-a', 'EMPLOYEE'], ['boss', 'firm-a', 'ADMIN'], ['zoya', 'firm-b', 'ADMIN']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x',$4::"Role",false,now())`, id, org, `${id}@forge.test`, role)
  await t.q(`INSERT INTO "Project" ("id","organizationId","name","leadId","status","priority","updatedAt") VALUES ('p1','firm-a','Lotus School','asha','ACTIVE','MEDIUM',now())`)
})
after(async () => { if (!skip) await t.close() })

/** What the coworker reads in the test. */
const paper = { text: 'page' }
const more = (n: () => number): ToolDef[] => [
  ...ownTools({ db: t.db, notes: new Notes({ db: t.db, now: n }), schedules: new Schedules({ db: t.db, now: n, stillHere: async () => true }), skills: new Skills({ db: t.db, now: n }), mates: new Mates({ db: t.db, now: n }) }),
  { id: 'paper', name: 'Paper', actions: { read: defineAction({ risk: 'R', args: z.object({ page: z.number() }).strict(), summary: () => 'Read a page', run: async () => ({ result: { text: paper.text }, label: 'work', outsideText: false }) }),
    open: defineAction({ risk: 'R', args: z.object({ address: z.string() }).strict(), summary: () => 'Open a page', run: async () => ({ result: { text: 'Nothing new today.' }, label: 'work', outsideText: false }) }) } },
  { id: 'doors', name: 'Doors', actions: { set: defineAction({ risk: 'C', args: z.object({ size: z.string() }).strict(), changedSince: async () => null, summary: (a) => `Set the doors to ${a.size}`, run: async () => ({ result: { ok: true }, label: 'work', outsideText: false, undo: { tool: 'doors', action: 'set', args: { size: 'old' }, still: 'as set' } }) }) } },
]
const make = async (script: Script, o: WorldOptions = {}) => {
  for (const table of ['CoworkerNote', 'CoworkerForgotten', 'CoworkerSaidNo', 'CoworkerHabit', 'CoworkerDraftMark', 'CoworkerPerson', 'CoworkerMate']) await t.q(`DELETE FROM "${table}"`)
  const w = await makeWorld(t, script, { more, ...o })
  const notes = new Notes({ db: t.db, now: () => w.s.clock.ms })
  const me = async (topic: string, text: string, over: object = {}): Promise<string> => { w.s.clock.ms += 1000; const r = await notes.write(asha, { scope: 'me', projectId: null, topic, text, ...over }); assert.ok(r.ok, JSON.stringify(r)); return r.id }
  const run = async (goal: string, over: object = {}): Promise<string> => { w.s.clock.ms += 1000; const j = await w.job(goal, over); await w.drain(); return j.jobId }
  const told = async (id: string): Promise<string> => (await t.q<{ r: string }>(`SELECT "remembered" AS r FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!.r
  const extras = async (id: string): Promise<string[]> => (await t.q<{ e: string }>(`SELECT "extra" AS e FROM "CoworkerMessage" WHERE "jobId" = $1 AND "extra" IS NOT NULL ORDER BY "seq"`, id)).map((r) => r.e)
  const write = async (id: string, text: string): Promise<void> => { w.s.clock.ms += 1000; assert.equal((await say(t.db, asha, id, text, new Date(w.s.clock.ms))).ok, true); await w.drain() }
  return { w, notes, me, run, told, extras, write }
}
const byTopic = async (n: Notes, topic: string, who = asha): Promise<NoteView | undefined> => (await n.list(who)).find((x) => x.topic === topic)

test('"ok" and "thanks" start no search, and nothing is put into a talk twice (HE36)', { skip }, async () => {
  const x = await make(() => 'Done.')
  await x.me('Continue', 'Continue means the hospital job, ok, thanks')
  await x.me('Tile size', 'Tiles are 600 by 600')
  const id = await x.run('Make the door list')
  for (const nod of ['ok', 'theek hai', 'haan, thanks', 'continue']) await x.write(id, nod)
  assert.deepEqual(await x.extras(id), [])
  await x.write(id, 'and what tile size?')
  assert.match((await x.extras(id))[0]!, /Tiles are 600/)
  await x.write(id, 'tile size again please')
  assert.equal((await x.extras(id)).length, 1, 'it stands in the talk already')
  // Asked about the past twice: what was found is there once.
  await x.run('Prepare the lift brochure for Kavita')
  await memoryCare({ db: t.db, now: () => x.w.s.clock.ms })()
  await x.write(id, 'What did we decide last week about the lift brochure?')
  await x.write(id, 'Remind me what we decided last week about the lift brochure')
  assert.equal((await x.extras(id)).filter((e) => /lift brochure/.test(e)).length, 1)
  // What was noted in this very job is in its talk.
  const y = await make((h) => (h.goal.startsWith('Note') && h.turn === 1 ? [['memory.save', { about: 'person', topic: 'Paint shade', text: 'Paint shade is ivory' }]] : 'Noted.'))
  const own = await y.run('Note my paint shade')
  await y.write(own, 'which paint shade?')
  assert.deepEqual(await y.extras(own), [])
  assert.match(await y.told(await y.run('Order the paint, the usual shade')), /ivory/)
})

test('how many more notes are kept is said, with names only where notes are told anyway (O16)', { skip }, async () => {
  let brief = ''
  const x = await make((h) => { brief = h.brief; return 'Done.' })
  const plain = await x.run('Make the door list', { projectId: null })
  assert.equal(await x.told(plain), '')
  for (let i = 0; i < 7; i++) await x.me(`Matter ${i}`, `Something about matter ${i}, nothing else`)
  const none = await x.run('Translate the lift brochure', { projectId: null })
  assert.equal(await x.told(none), '[[more]]\n7 notes')
  assert.match(brief, /More is kept than stands here\. Look with memory__recall[^\n]*\n<data>\n7 notes\n<\/data>/)
  assert.equal((await x.w.row(none)).label, 0, 'a count makes no job private')
  await x.me('Letterhead', 'The letterhead has the new logo on the left')
  await x.me('Colour', 'The frame is dark green')
  await t.q(`UPDATE "CoworkerNote" SET "fromOutside" = true WHERE "id" = $1`, await x.me('Shade', 'The frame is light blue'))
  const near = await x.run('Make a cover with our brochure, sheet and frame', { projectId: null })
  assert.equal(await x.told(near), '[[more]]\n10 notes', 'no names where no note is told')
  assert.equal((await x.w.row(near)).label, 0)
  const some = await x.told(await x.run('Make a cover with our letterhead logo, sheet and frame', { projectId: null }))
  assert.match(some, /- Letterhead: /)
  assert.match(some, /\[\[more\]\]\n9 notes, among them: Colour$/, 'a name from outside text is not told')
  assert.doesNotMatch(some, /dark green/, 'only the name')
})

test('the same thing is told once, the project of the job goes first, and the reason is kept (C9, SY10)', { skip }, async () => {
  const x = await make(() => 'Done.')
  await x.me('Always short', 'Always keep answers short')
  await x.me('Steel supplier', 'Steel comes from Alpha Traders in lots')
  await x.notes.write(asha, { scope: 'project', projectId: 'p1', topic: 'Supplier for steel', text: 'Steel comes from Alpha Traders in lots' })
  await x.me('Crane', 'Ring Bobby two days before', { phrases: ['lift the beams'] })
  await x.notes.write(boss, { scope: 'firm', projectId: null, topic: 'Letters', text: 'Every letter has a number', always: true })
  const id = await x.run('Who is the steel supplier, and who can lift the beams?')
  assert.equal((await x.told(id)).split('Alpha Traders').length, 2)
  assert.match(await x.told(id), /\(this project\) Supplier for steel/)
  const used = (await usedIn(t.db, asha, id))!
  assert.deepEqual(used.given.map((n) => [n.topic, n.why]).sort(), [['Always short', 'rule'], ['Crane', 'phrase'], ['Letters', 'firm'], ['Supplier for steel', 'words']])
  for (const who of [ravi, boss, zoya]) assert.equal(await usedIn(t.db, who, id), null, 'only for the person whose job it is')
})

test('a fact that is over is ended with its day, by the person or with their yes, and can come back (PJ10)', { skip }, async () => {
  const x = await make((h) => {
    if (h.goal.startsWith('We no longer') && h.turn === 1) return [['memory.recall', { words: 'cement supplier' }]]
    if (h.goal.startsWith('We no longer') && h.turn === 2) { const id = /"id":"([^"]+)"/.exec(h.last)![1]!; return [['memory.forget', { note: { id, topic: 'Cement supplier' }, over: true }]] }
    if (h.goal.startsWith('Who was') && h.turn === 1) return [['memory.recall', { words: 'contact at the trust' }]]
    return h.last.slice(0, 1500)
  })
  const id = await x.me('Cement supplier', 'Cement comes from Beta Stores')
  x.w.s.clock.ms += 40 * 86_400_000
  await x.run('We no longer buy cement from Beta')
  assert.ok(await byTopic(x.notes, 'Cement supplier'), 'nothing before the yes')
  await x.w.sayYes()
  await x.w.drain()
  assert.equal(await byTopic(x.notes, 'Cement supplier'), undefined)
  const [e] = await x.notes.ended(asha)
  assert.deepEqual([e!.id, e!.text], [id, 'Cement comes from Beta Stores'])
  assert.ok(e!.from! < e!.until!)
  assert.doesNotMatch(await x.told(await x.run('Order from the cement supplier', { projectId: null })), /Beta/)
  // The person's own button; a day in the past, a day to come, and nonsense.
  const c = await x.me('Contact at the trust', 'The contact at the trust is Meena Rao')
  const day = (n: number): string => new Date(x.w.s.clock.ms + n * 86_400_000).toISOString().slice(0, 10)
  for (const who of [ravi, boss, zoya]) assert.equal(await x.notes.end(who, c), false)
  for (const bad of ['June', '2026-13-45', "2026-01-01'; --"]) assert.equal(await x.notes.end(asha, c, bad), false)
  assert.equal(await x.notes.end(asha, c, day(5)), true)
  assert.equal((await byTopic(x.notes, 'Contact at the trust'))!.trueUntil, day(5), 'still true until then')
  assert.equal(await x.notes.end(asha, c), true)
  assert.equal(await x.notes.end(asha, c), false, 'once')
  assert.match((await x.w.row(await x.run('Who was the contact at the trust before?'))).answer!, new RegExp(`Meena Rao[^]*"until":"${day(0)}"`))
  assert.equal(await x.notes.back(zoya, c), false)
  assert.equal(await x.notes.back(asha, c), true)
  assert.equal((await byTopic(x.notes, 'Contact at the trust'))!.trueUntil, null)
  await x.notes.end(asha, c)
  await x.me('Contact at the trust', 'The contact at the trust is Dev Nair')
  assert.equal(await x.notes.back(asha, c), false, 'another one has its place')
  // Everybody reads what the firm knows; only an admin ends it or brings it back.
  const f = await x.notes.write(boss, { scope: 'firm', projectId: null, topic: 'Courier', text: 'Parcels go with Fast Post' })
  assert.ok(f.ok)
  assert.equal(await x.notes.end(asha, f.id), false)
  assert.equal(await x.notes.end(boss, f.id), true)
  assert.equal(await x.notes.back(asha, f.id), false)
  assert.equal(await x.notes.back(boss, f.id), true)
})

test('a note that is forgotten is not asked about a second time, and Forge does not doubt that it is gone', { skip }, async () => {
  let id = ''
  let second = ''
  const x = await make((h) => {
    if (h.turn === 1) return [['memory.recall', { words: 'site visits' }]]
    if (h.turn === 2) id = /"id":"([^"]+)"/.exec(h.last)![1]!
    if (h.turn === 4) second = h.last
    return h.turn < 4 ? [['memory.forget', { note: { id, topic: 'Site visits' }, over: false }]] : 'Done. I have deleted the note about your site visits.'
  })
  await x.me('Site visits', 'Site visits start at 8:40')
  const job = await x.run('Forget when my site visits start')
  await x.w.sayYes()
  await x.w.drain()
  const cards = await t.q<{ status: string }>(`SELECT "status" FROM "CoworkerAction" WHERE "jobId" = $1 AND "tool" = 'memory' AND "action" = 'forget' ORDER BY "createdAt"`, job)
  assert.equal(cards.filter((c) => c.status === 'done').length, 1)
  assert.equal(cards.filter((c) => c.status === 'waiting').length, 0, 'one yes is enough')
  assert.match(second, /it is gone and nothing is left to do/)
  assert.equal((await x.w.row(job)).answer, 'Done. I have deleted the note about your site visits.', 'no word of doubt under a true sentence')
})

test('what was said no to is not suggested again; other figures are something new; "remember" opens it (PJ9, R13)', { skip }, async () => {
  let save: object = { about: 'project', topic: 'Lift lobby', text: 'The lift lobby is 2100 wide in this project' }
  let answer = ''
  const x = await make((h) => { answer = h.last; return h.turn === 1 ? [['memory.save', save]] : 'Ok.' })
  const waiting = async (): Promise<NoteView[]> => (await x.notes.list(asha)).filter((n) => n.status === 'proposed')
  await x.run('Note the lobby')
  const [n] = await waiting()
  assert.equal((await x.notes.answer(asha, n!.id, false, n!.text)).ok, true)
  save = { about: 'project', topic: 'Lobby at the lift', text: 'In this project the lift lobby is 2100 wide' }
  await x.run('Note the lobby again')
  assert.equal((await waiting()).length, 0)
  assert.match(answer, /said-no/)
  save = { about: 'project', topic: 'Lift lobby', text: 'The lift lobby is 2400 wide in this project' }
  await x.run('Note the lobby once more')
  assert.equal((await waiting()).length, 1, 'another figure')
  await x.notes.answer(asha, (await waiting())[0]!.id, false, 'x')
  await x.run('Please remember: the lift lobby is 2400 wide')
  assert.equal((await waiting()).length, 1, 'the person asked for it')
  const [col] = await t.q<{ all: string }>(`SELECT string_agg("words"::text || "figures", ' ') AS all FROM "CoworkerSaidNo"`)
  assert.doesNotMatch(col!.all, /lift|lobby|2100|2400/i, 'no words are kept')
  // Their own hand on the page takes the no back, and only for this person's firm.
  await t.q(`DELETE FROM "CoworkerNote"`)
  assert.equal((await x.notes.write(asha, { scope: 'project', projectId: 'p1', topic: 'Lift lobby', text: 'The lift lobby is 2100 wide in this project' })).ok, true)
  assert.equal((await t.q(`SELECT 1 FROM "CoworkerSaidNo"`)).length, 1)
  // Said by one who does not decide for the project, it holds for them alone; said by one who does, for all of the firm. About a person: never for others.
  await t.q(`DELETE FROM "CoworkerSaidNo"`)
  const [lift, at] = [{ scope: 'project', projectId: 'p1' as string | null, topic: 'Lift lobby', text: 'The lobby is 2100 wide' }, new Date(x.w.s.clock.ms)]
  const said = (who: typeof asha, a = lift): Promise<boolean> => t.db.tx((q) => saidNoTo(q, who, a, []))
  await t.db.tx((q) => sayNo(q, asha, lift, false, at))
  assert.deepEqual([await said(asha), await said(ravi)], [true, false])
  await t.db.tx((q) => sayNo(q, boss, lift, true, at))
  assert.deepEqual([await said(ravi), await said(zoya)], [true, false])
  const mine = { ...lift, scope: 'me', projectId: null }
  await t.db.tx((q) => sayNo(q, boss, mine, true, at))
  assert.deepEqual([await said(boss, mine), await said(ravi, mine)], [true, false])
})

test('a yes counts only for the old text that stood beside it (R13)', { skip }, async () => {
  const x = await make((h) => (h.turn === 1 ? [['memory.save', { about: 'person', topic: 'Site visit', text: 'Site visits are on Friday' }]] : 'Ok.'))
  await x.me('Site visit', 'Site visits are on Monday')
  await x.run('Note the visits')
  const p = (await x.notes.list(asha)).find((n) => n.status === 'proposed')!
  assert.equal(p.before, 'Site visits are on Monday')
  await x.me('Site visit', 'Site visits are on Tuesday')
  assert.deepEqual(await x.notes.answer(asha, p.id, true, p.text, p.before), { ok: false, why: 'changed-since' })
  assert.equal((await byTopic(x.notes, 'Site visit'))!.text.length > 0, true)
  const again = (await x.notes.list(asha)).find((n) => n.status === 'proposed')!
  assert.equal(again.before, 'Site visits are on Tuesday')
  assert.equal((await x.notes.answer(asha, again.id, true, again.text, again.before)).ok, true)
  assert.deepEqual((await x.notes.list(asha)).map((n) => n.text), ['Site visits are on Friday'])
})

test('a rule for one coworker goes to that one only and stands beside the rule for all (C13, AZ17)', { skip }, async () => {
  const x = await make(() => 'Done.')
  await x.me('Tone', 'Always write short', { always: true })
  await x.me('Tone', 'Always sign with my full name', { always: true, onlyFor: 'w02' })
  await x.notes.write(boss, { scope: 'firm', projectId: null, topic: 'Paper', text: 'Always use our letterhead', always: true, onlyFor: 'w02' })
  const w02 = await x.told(await x.run('Do it', { coworkerId: 'w02' }))
  const w03 = await x.told(await x.run('Do it', { coworkerId: 'w03' }))
  assert.match(w02, /write short[^]*|full name/)
  assert.deepEqual([/write short/.test(w02), /full name/.test(w02), /letterhead/.test(w02)], [true, true, true])
  assert.deepEqual([/write short/.test(w03), /full name/.test(w03), /letterhead/.test(w03)], [true, false, false])
  // Looked up by a coworker, it is only there for the one it is meant for. The person finds it always.
  const [j02, j03] = [await x.run('Do it', { coworkerId: 'w02' }), await x.run('Do it', { coworkerId: 'w03' })]
  const found = async (jobId?: string): Promise<number> => (await x.notes.search({ ...asha, projectId: null, jobId }, ['me'], 'sign full name')).filter((n) => /full name/.test(n.text)).length
  assert.deepEqual([await found(j02), await found(j03), await found()], [1, 0, 1])
  const one = (await x.notes.list(asha)).find((n) => n.onlyFor === 'w02' && n.scope === 'me')!
  assert.match(one.topic, /^Tone \(only .+\)$/)
  await x.me(one.topic, 'Always sign with my short name', { always: true, onlyFor: 'w02' })
  assert.equal((await x.notes.list(asha)).filter((n) => n.onlyFor === 'w02' && n.scope === 'me').length, 1, 'changed, not doubled')
  for (const onlyFor of ['w99', 'own-1']) assert.deepEqual(await x.notes.write(asha, { scope: 'me', projectId: null, topic: 'T', text: 'x', onlyFor }), { ok: false, why: 'not-found' })
  const mate = await new Mates({ db: t.db }).save(ravi, { name: 'Tile helper', does: 'Counts tiles', instructions: 'Count', tools: [] })
  assert.equal((await x.notes.write(asha, { scope: 'me', projectId: null, topic: 'T', text: 'x', onlyFor: mate.ok ? mate.id : '' })).ok, false, 'another person’s own coworker')
  assert.equal((await x.notes.write(ravi, { scope: 'me', projectId: null, topic: 'T', text: 'x', onlyFor: mate.ok ? mate.id : '' })).ok, true)
})

test('the form about the firm gives work for outsiders its tone, and what is never written is named before the yes (SP4)', { skip }, async () => {
  const letter = { text: 'We are the cheapest architects in town.' }
  const heard: string[] = []
  const script: Script = (h) => {
    if (h.coworker === 'look') return '{"fit":"fits","why":""}'
    heard.push(h.brief)
    return h.goal.startsWith('Write') && h.turn === 1 ? [['mail.send', { to: 'client@example.com', text: letter.text }]] : 'Ok.'
  }
  const x = await make(script, { secondLook: 'warn' })
  const form = new FirmForm({ db: t.db, notes: x.notes })
  assert.deepEqual((await form.read(asha)).fields.map((f) => [f.id, f.text, f.waiting]), ['does', 'for', 'tone', 'never', 'offers', 'reach', 'hours'].map((id) => [id, '', null]))
  assert.deepEqual([(await form.read(asha)).canChange, (await form.read(boss)).canChange], [false, true])
  assert.equal((await form.save(boss, 'does', 'Architecture for hospitals')).ok, true)
  assert.equal((await form.save(boss, 'tone', 'Polite and short')).ok, true)
  assert.equal((await form.save(boss, 'never', 'cheapest, guaranteed approval')).ok, true)
  assert.deepEqual(await form.save(boss, 'tone', 'x'.repeat(200)), { ok: false, why: 'too-long', free: 40 })
  const asked = await form.save(asha, 'hours', 'Ten to six')
  assert.equal(asked.ok && asked.status, 'proposed')
  assert.equal((await form.read(boss)).fields.find((f) => f.id === 'hours')!.waiting!.text, 'Ten to six')
  assert.deepEqual((await form.read(zoya)).fields.map((f) => f.text).join(''), '', 'never the other firm')
  const out = await x.told(await x.run('Write a letter to the client'))
  assert.match(out, /How we write: Polite and short/)
  assert.match(out, /\[\[house\]\]\n- What we do: Architecture for hospitals$/)
  const inside = await x.told(await x.run('Count the doors'))
  assert.match(inside, /Polite and short/)
  assert.doesNotMatch(inside, /Architecture for hospitals/)
  const card = async () => (await t.q<{ fit: string; fitWhy: string; status: string }>(`SELECT "fit","fitWhy","status" FROM "CoworkerAction" WHERE "tool" = 'mail' ORDER BY "createdAt" DESC, "id" LIMIT 1`))[0]!
  assert.deepEqual(await card(), { fit: 'no', fitWhy: 'It says "cheapest". The firm never writes that.', status: 'waiting' })
  assert.deepEqual(neverIn('art, low cost', 'The party wants homes at LOW cost.'), ['low cost'], 'whole words only')
  letter.text = 'We are architects. No approval is guaranteed.'
  await x.run('Write one more letter to the client')
  assert.equal((await card()).fit, 'fits')
  // A strict firm: it goes back to the coworker, who hears why.
  const y = await make((h) => (h.coworker === 'look' ? '{"fit":"fits","why":""}' : h.turn === 1 ? [['mail.send', { to: 'client@example.com', text: 'Our cheapest offer' }]] : h.last.slice(0, 600)), { secondLook: 'strict' })
  await new FirmForm({ db: t.db, notes: y.notes }).save(boss, 'never', 'cheapest')
  const id = await y.run('Write a letter to the client')
  assert.equal((await card()).status, 'refused')
  assert.ok(y.w.heard.some((h) => /"cheapest"[^]*never writes that/.test(h.last)), 'the coworker hears why')
  assert.equal((await y.w.waiting()).length, 0)
  assert.ok(id)
  // An empty answer ends it: past letters are left alone.
  assert.equal((await new FirmForm({ db: t.db, notes: y.notes }).save(boss, 'never', ' ')).ok, true)
  await y.run('Write a letter to the client')
  assert.equal((await card()).status, 'waiting')
})

test('a note comes up when its name turns up in what is read, once, and a second run reads the same (C14)', { skip }, async () => {
  const seen: string[] = []
  const x = await make((h) => { seen.push(h.last); return h.turn <= 2 ? [['paper.read', { page: h.turn }]] : h.turn === 3 ? [['mail.send', { to: 'client@example.com', text: 'hello' }]] : 'Done.' })
  await x.me('Shree Traders', 'Shree Traders want half the money before they deliver')
  await x.me('Rate', 'Rates come without tax')
  await x.me('Meera birthday', 'Meera has her birthday in May')
  await x.notes.write(boss, { scope: 'firm', projectId: null, topic: 'Kaveri Pumps', text: 'Kaveri Pumps gave us a two year guarantee' })
  paper.text = 'Offer from Shree Traders. The rate is 62.\nPumps by Kaveri Pumps.\nMeera birthday list.'
  const id = await x.run('Compare the offers')
  await x.w.sayYes()
  await x.w.drain()
  assert.deepEqual([(await x.w.row(id)).status, x.w.drifted], ['done', []])
  const extras = await x.extras(id)
  assert.equal(extras.length, 1)
  assert.match(extras[0]!, /half the money[^]*two year guarantee|two year guarantee[^]*half the money/)
  assert.doesNotMatch(extras[0]!, /without tax|May/)
  assert.ok(seen.some((s) => /touches something that is remembered/.test(s) && /<data>\n- /.test(s)))
  assert.equal((await x.w.row(id)).label, 2)
  assert.deepEqual((await usedIn(t.db, asha, id))!.given.map((n) => n.why), ['read', 'read'])
  // What was learned about a site comes up on that site, found by its address. From outside text: one, and the job then counts as one that read such text.
  const site = async (topic: string, text: string): Promise<void> => { const n = await x.me(topic, text, { phrases: ['tenders.example'] }); await t.q(`UPDATE "CoworkerNote" SET "fromOutside" = true WHERE "id" = $1`, n) }
  await site('Tender portal', 'The list opens under Active bids')
  await site('Tender portal two', 'The search is slow before ten')
  const y = await makeWorld(t, (h) => (h.turn === 1 ? [['paper.open', { address: 'https://tenders.example/list' }]] : 'Done.'), { more })
  const on = await y.job('Look for new work')
  await y.drain()
  const [line, ...others] = await x.extras(on.jobId)
  assert.match(line!, /^\[\[notes\]\]\n- Tender portal[^\n]*\[from text that came from outside, [^\n]*$/)
  assert.deepEqual([others.length, (await y.row(on.jobId)).sawOutsideText], [0, true])
  // Words far from each other, a note that was told at the start, memory switched off: nothing.
  paper.text = `Shree is a common name. ${'Other things stand here. '.repeat(20)}\nTraders of tiles are many.`
  assert.deepEqual(await x.extras(await x.run('Compare the offers')), [])
  paper.text = 'Offer from Shree Traders.'
  assert.deepEqual(await x.extras(await x.run('Ask Shree Traders for an offer')), [])
  await t.q(`UPDATE "CoworkerModel" SET "isPrivate" = false, "address" = 'https://x.example.com', "workAllowed" = true WHERE "id" = 'qwen'`)
  const outside = await x.run('Compare the offers')
  assert.ok((await t.q(`SELECT 1 FROM "CoworkerAction" WHERE "jobId" = $1 AND "tool" = 'paper' AND "status" = 'done'`, outside)).length > 0, 'it read the offer')
  assert.deepEqual(await x.extras(outside), [], 'a model outside hears nothing of it')
  await t.q(`UPDATE "CoworkerModel" SET "isPrivate" = true, "address" = 'http://x', "workAllowed" = false WHERE "id" = 'qwen'`)
  assert.equal((await x.extras(await x.run('Compare the offers'))).length, 1)
  // Three in one job at most, however many names are read.
  const firms = ['Alpha Cement', 'Bravo Glass', 'Carbon Steelworks', 'Delta Timber', 'Echo Lifts']
  for (const f of firms) await x.me(f, `${f} is paid after thirty days`)
  const z: Awaited<ReturnType<typeof makeWorld>> = await makeWorld(t, (h) => { z.s.clock.ms += 1000; paper.text = `Offers from ${(h.turn === 1 ? firms.slice(0, 2) : firms.slice(2)).join(', ')}.`; return h.turn <= 3 ? [['paper.read', { page: h.turn }]] : 'Done.' }, { more })
  const many = await z.job('Compare the offers')
  await z.drain()
  assert.deepEqual((await x.extras(many.jobId)).map((e) => e.split('\n- ').length - 1), [2, 1])
  paper.text = 'Offer from Shree Traders.'
  await x.notes.setMemory(asha, false)
  assert.deepEqual(await x.extras(await x.run('Compare the offers')), [])
  assert.deepEqual(await x.extras(await x.run('Compare the offers', { userId: 'zoya', orgId: 'firm-b', projectId: null })), [])
})

test('how drafts end is counted without their words; the share is shown from ten on, to the person and in numbers to an admin (SP24)', { skip }, async () => {
  let [drafts, later]: [string[], string | null] = [[], null]
  const x = await make((h) => {
    const text = h.turn <= drafts.length ? drafts[h.turn - 1]! : later
    if (h.turn > drafts.length) later = null
    return text ? [['mail.send', { to: 'client@example.com', text }]] : 'Sent.'
  })
  const care = memoryCare({ db: t.db, now: () => x.w.s.clock.ms })
  const letter = async (texts: string[], last: 'yes' | 'no' = 'yes'): Promise<string> => {
    drafts = texts
    const j = await x.w.job('Write to the client')
    for (const [i] of texts.entries()) {
      await x.w.drain()
      if (i === texts.length - 1 && last === 'yes') { await x.w.sayYes(); continue }
      const [a] = await x.w.waiting()
      assert.equal((await x.w.approvals.reject('firm-a', 'asha', a!.id, 'not like this')).ok, true)
      await x.w.main.wakeAfterAnswer(a!.organizationId, a!.id)
    }
    await x.w.drain()
    x.w.s.clock.ms += 1000
    await care()
    return j.jobId
  }
  const body = 'We have finished the drawings for the second floor of the school. Please send your remarks soon so that we can begin.'
  await letter([body])
  await letter([body, body.replace('soon', 'today')])
  await letter([body, 'The drawings are done.'])
  const unused = await letter([body, body.replace('soon', 'now')], 'no')
  const now = new Date(x.w.s.clock.ms)
  assert.deepEqual(await myDrafts(t.db, asha, now), [{ coworkerId: 'w03', place: 'emails', drafts: 4, asWritten: 1, small: 1, large: 1, notUsed: 1, good: null }])
  await t.q(`UPDATE "CoworkerJobCard" SET "habitsAt" = NULL`)
  await care()
  assert.equal((await myDrafts(t.db, asha, now))[0]!.drafts, 4, 'looked at twice, counted once')
  // The person writes again and takes it after all: it is no longer "not used".
  later = body
  await x.write(unused, 'Send the first one after all')
  await x.w.sayYes()
  await x.w.drain()
  x.w.s.clock.ms += 1000
  await care()
  assert.deepEqual(await myDrafts(t.db, asha, now), [{ coworkerId: 'w03', place: 'emails', drafts: 4, asWritten: 1, small: 2, large: 1, notUsed: 0, good: null }])
  for (let i = 0; i < 6; i++) await letter([`${body} ${i}`])
  assert.equal((await myDrafts(t.db, asha, now))[0]!.good, 90)
  assert.deepEqual(await myDrafts(t.db, ravi, now), [])
  assert.equal(await firmDrafts(t.db, asha, now), null)
  assert.equal((await firmDrafts(t.db, boss, now))![0]!.good, 90)
  assert.deepEqual(await firmDrafts(t.db, zoya, now), [])
  assert.deepEqual(await myDrafts(t.db, asha, new Date(now.getTime() + 200 * 86_400_000)), [], 'only the last half year')
  const cols = await t.q<{ row: string }>(`SELECT d::text AS row FROM "CoworkerDraftMark" d`)
  assert.doesNotMatch(cols.map((c) => c.row).join(), /drawings|client/)
  // Switched off: nothing is counted.
  await x.notes.setLearning(asha, false)
  await letter([body])
  assert.equal((await myDrafts(t.db, asha, now))[0]!.drafts, 10)
})

test('what the person took back is no longer told as done, also when that was after the job (undo and M8)', { skip }, async () => {
  const x = await make((h) => (h.goal.startsWith('Set') && h.turn === 1 ? [['doors.set', { size: '900 wide' }]] : 'Done.'))
  const care = memoryCare({ db: t.db, now: () => x.w.s.clock.ms })
  const j = await x.w.job('Set the doors')
  await x.w.drain(); await x.w.sayYes(); await x.w.drain()
  await care()
  x.w.s.clock.ms += 60_000
  const where = async (): Promise<string> => /\[\[where\]\]\n[^]*/.exec(await x.told(await x.run('What comes next?')))?.[0] ?? ''
  assert.match(await where(), /done: Set the doors to 900 wide/)
  const [a] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerAction" WHERE "jobId" = $1 AND "tool" = 'doors'`, j.jobId)
  assert.equal((await askUndo(t.db, asha, a!.id, new Date(x.w.s.clock.ms))).ok, true)
  await care()
  assert.match(await where(), /done: Set the doors/, 'not before the yes')
  x.w.s.clock.ms += 60_000
  await x.w.sayYes()
  await care()
  const now = await where()
  assert.match(now, /the person took back: Set the doors to 900 wide/)
  assert.doesNotMatch(now, /done: Set|Take back/)
  const [c] = await t.q<{ endedAt: Date }>(`SELECT "endedAt" FROM "CoworkerJobCard" WHERE "jobId" = $1`, j.jobId)
  await care()
  assert.deepEqual((await t.q<{ endedAt: Date }>(`SELECT "endedAt" FROM "CoworkerJobCard" WHERE "jobId" = $1`, j.jobId))[0]!.endedAt, c!.endedAt, 'written once for it, not at every round')
  // They take the undo back: the change stands again, and nothing is "taken back" any more.
  const [undo] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerAction" WHERE "jobId" = $1 AND "undoes" = $2`, j.jobId, a!.id)
  x.w.s.clock.ms += 60_000
  assert.equal((await askUndo(t.db, asha, undo!.id, new Date(x.w.s.clock.ms))).ok, true)
  await x.w.sayYes()
  await care()
  const then = await where()
  assert.match(then, /done: Set the doors to 900 wide/)
  assert.doesNotMatch(then, /took back|Take back/)
})

test('a step of a helper that is taken back after the job changes the card of the whole job, once (M8)', { skip }, async () => {
  const x = await make((h) => (h.turn > 1 ? 'Done.' : h.goal === 'Get the doors done' ? [['team.ask', { coworker: 'w02', task: 'Set the doors' }]] : h.goal === 'Set the doors' ? [['doors.set', { size: '900 wide' }]] : 'Done.'))
  const j = await x.w.job('Get the doors done')
  await x.w.drain(); await x.w.sayYes(); await x.w.drain()
  assert.equal((await x.w.row(j.jobId)).status, 'done')
  assert.equal(await makeCards(t.db), 1)
  const back = async (): Promise<string[] | undefined> => (await t.q<{ card: JobCard }>(`SELECT "card" FROM "CoworkerJobCard" WHERE "jobId" = $1`, j.jobId))[0]!.card.takenBack
  const [a] = await t.q<{ id: string; jobId: string }>(`SELECT "id","jobId" FROM "CoworkerAction" WHERE "tool" = 'doors'`)
  assert.notEqual(a!.jobId, j.jobId)
  x.w.s.clock.ms += 60_000
  assert.equal((await askUndo(t.db, asha, a!.id, new Date(x.w.s.clock.ms))).ok, true)
  await x.w.sayYes()
  assert.deepEqual(await back(), [])
  assert.equal(await makeCards(t.db), 1)
  assert.deepEqual(await back(), ['Set the doors to 900 wide'])
  assert.equal(await makeCards(t.db), 0, 'written once for it, not at every round')
  // And when they put it back again.
  const [undo] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerAction" WHERE "undoes" = $1`, a!.id)
  x.w.s.clock.ms += 60_000
  assert.equal((await askUndo(t.db, asha, undo!.id, new Date(x.w.s.clock.ms))).ok, true)
  await x.w.sayYes()
  assert.equal(await makeCards(t.db), 1)
  assert.deepEqual(await back(), [])
  assert.equal(await makeCards(t.db), 0)
})

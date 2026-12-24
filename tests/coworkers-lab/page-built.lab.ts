// The page as it runs on the real server: built first, then served. The other files let Next compile on the way, and that
// loads some files twice, so what only goes wrong there (or only here) shows itself by comparing the two.
//   node --import tsx --test tests/coworkers-lab/page-built.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, afterEach, before, test } from 'node:test'

import { makeOffer } from '../../lib/coworkers/offers'
import { skip } from '../integration/coworkers/harness'
import { PageApp } from './page-app'

const app = new PageApp(4391, '.next-suite-dev-built')
app.built = true
before(async () => { if (!skip) await app.start() }, { timeout: 1_800_000 })
afterEach(async (ctx) => { if (!skip) await app.afterEach((ctx as unknown as { error?: unknown }).error) })
after(async () => { if (!skip) await app.stop() })

test('built: a job from the page to its answer, and "Make a task" makes one real task in the project that was picked', { skip, timeout: 400_000 }, async () => {
  app.play = () => 'Done.'
  const who = await app.signIn('asha')
  const { page } = who
  await app.call(who, 'post', 'welcome', {})
  await app.begin(page, 'I will send Meera the door list by Friday')
  await page.getByLabel('Conversation').getByText('Done.').waitFor()
  const [job] = await app.t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "userId" = 'asha'`)
  await app.t.db.tx((q) => makeOffer(q, { orgId: 'firm-a', userId: 'asha' }, { kind: 'own-word', source: 's-1', jobId: job!.id, title: 'Send Meera the door list', why: 'You wrote: "I will send Meera the door list by Friday"', body: { what: 'Send Meera the door list', on: '2027-01-08', time: null, due: false } }, new Date()))
  await app.open(page)
  const card = page.getByRole('region', { name: 'Suggestions' }).getByRole('article', { name: /door list/ })
  await card.getByRole('button', { name: 'Make a task' }).click()
  await card.getByLabel('In which project?').selectOption({ label: 'Lake House' })
  await card.getByRole('button', { name: 'Make a task' }).click()
  await card.waitFor({ state: 'detached' })
  assert.deepEqual(await app.t.q(`SELECT "title","projectId","organizationId" AS "org" FROM "Task"`), [{ title: 'Send Meera the door list', projectId: 'lake', org: 'firm-a' }])
})

test('built: a yes sends the email once, a no sends nothing, and the answer comes', { skip, timeout: 400_000 }, async () => {
  const letter = (text: string) => ({ to: ['meera@build.example'], cc: [], subject: 'Slab thickness', text, files: [] })
  app.play = ({ turn }) => (turn < 2 ? { use: [['mail.send', letter(turn === 0 ? 'Please send the slab thickness by Friday.' : 'One more question.')]] } : 'One went out.')
  const { page } = await app.signIn('asha')
  await app.begin(page, 'Ask meera@build.example for the slab thickness', 'Email and calendar')
  const card = page.getByRole('region', { name: 'Needs your OK' })
  await card.getByText('Please send the slab thickness by Friday.').waitFor()
  assert.equal(app.sent.length, 0, 'nothing before the yes')
  await card.getByRole('button', { name: 'Add this device' }).click()
  await card.getByRole('button', { name: 'Send it' }).click()
  await card.getByText('One more question.').waitFor()
  await card.getByRole('button', { name: "Don't", exact: true }).click()
  await page.getByLabel('Conversation').getByText('One went out.').waitFor()
  assert.deepEqual(app.sent.map((s) => (s.args as { text: string }).text), ['Please send the slab thickness by Friday.'])
})

test('built: no text in the whole build lost a backslash on the way', { skip }, () => {
  // A doubled backslash and a letter must not come out as one backslash and the sign that letter stands for.
  const odd: string[] = []
  for (const f of readdirSync('.next-suite-dev-built', { recursive: true, encoding: 'utf8' })) {
    if (!f.endsWith('.js') || f.startsWith('cache')) continue
    for (const m of readFileSync(path.join('.next-suite-dev-built', f), 'utf8').matchAll(/(?<!\\)\\\\\\[bfv](?![\w'"`])/g)) odd.push(`${f}: ${m.input.slice(Math.max(0, m.index - 40), m.index + 40)}`)
  }
  if (process.env.COWORKERS_SHOTS) { mkdirSync(process.env.COWORKERS_SHOTS, { recursive: true }); writeFileSync(path.join(process.env.COWORKERS_SHOTS, 'failed-odd.txt'), odd.join('\n')) }
  assert.deepEqual(odd.slice(0, 5), [])
})

test('built: another company sees nothing of it, and nobody gets in without signing in', { skip }, async () => {
  const [job] = await app.t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "userId" = 'asha'`)
  const zoya = await app.signIn('zoya')
  assert.equal((await app.call(zoya, 'get', `jobs/${job!.id}`)).status, 404)
  assert.equal((await fetch(`${app.origin}/api/coworkers/jobs/${job!.id}`)).status, 401)
  assert.deepEqual(app.problems, [])
})

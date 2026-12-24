// Memory as a person sees it: the real app, a real browser, a real Postgres. The small questions of the week, learning from
// older letters, and a delete that is refused while an admin keeps things.
//   node --import tsx --test tests/coworkers-lab/memory.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { after, afterEach, before, test } from 'node:test'

import { Notes } from '../../lib/coworkers/notes'
import { asha } from '../integration/coworkers/admin-world'
import { skip } from '../integration/coworkers/harness'
import { AdminApp } from './admin-app'

const app = new AdminApp(4396, '.next-suite-dev-memory')
before(async () => { if (!skip) await app.start() }, { timeout: 300_000 })
afterEach(async (ctx) => { if (!skip) await app.afterEach((ctx as unknown as { error?: unknown }).error) })
after(async () => { if (!skip) await app.stop() })

test('the questions of the week, the letters, and a delete an admin holds back', { skip, timeout: 300_000 }, async () => {
  const notes = new Notes({ db: app.w.db })
  const wrong = await notes.write(asha, { scope: 'me', projectId: null, topic: 'Coffee place', text: 'Meets clients at the corner cafe' })
  assert.ok(wrong.ok)
  for (let i = 0; i < 2; i++) await notes.markWrong(asha, wrong.id)
  assert.ok((await notes.write(asha, { scope: 'me', projectId: null, topic: 'Letters', text: 'Sign as A. Rao' })).ok)
  await app.w.q(`INSERT INTO "CoworkerHold" ("id","organizationId","scope","target","why","byUserId","byAdmin","at") VALUES ('h','firm-a','person','asha','Court','boss',true,now())`)
  const { page } = await app.open('asha')
  page.on('dialog', (d) => void d.accept())
  await page.goto(`${app.origin}/dashboard/coworkers`, { timeout: 120_000 })
  await page.getByRole('button', { name: 'One small question about what coworkers remember' }).click()
  await page.getByRole('heading', { name: 'You said two times that this was wrong. Forget it?' }).waitFor()
  await app.shot(page, 'm1-question')
  await page.getByRole('button', { name: 'Forget it' }).click()
  await page.getByText('An admin keeps this for now').first().waitFor()
  assert.equal(await page.getByRole('heading', { name: /Forget it\?/ }).count(), 1, 'the question stays')
  await page.getByRole('listitem').filter({ hasText: 'Sign as A. Rao' }).getByRole('button', { name: 'Delete' }).click()
  await page.getByText('An admin keeps this for now').nth(1).waitFor()
  assert.equal((await notes.list(asha)).length, 2)
  await app.shot(page, 'm2-kept')
  await app.w.q(`UPDATE "CoworkerHold" SET "endedAt" = now()`)
  await page.getByRole('button', { name: 'Forget it' }).click()
  await page.getByRole('heading', { name: /Forget it\?/ }).waitFor({ state: 'detached' })
  await page.getByText('Meets clients at the corner cafe').waitFor({ state: 'detached' })

  await page.getByText('Learn from older letters').click()
  await page.getByLabel('Older letters').setInputFiles([1, 2].map((n) => ({ name: `offer-${n}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`Dear client, offer ${n}. With warm regards`) })))
  await page.getByRole('button', { name: 'Learn from these 2 files' }).waitFor()
  await app.shot(page, 'm3-letters')
  await page.getByRole('button', { name: 'Learn from these 2 files' }).click()
  await page.getByRole('region', { name: 'Conversation' }).waitFor()
  const [job] = await app.w.q<{ id: string; files: number }>(`SELECT j."id", (SELECT count(*)::int FROM "CoworkerFile" f WHERE f."jobId" = j."id") AS files FROM "CoworkerJob" j WHERE j."userId" = 'asha' AND j."goal" LIKE 'Read the files I give you%'`)
  assert.equal(job?.files, 2)
  // The worker's part is played here: it read them and suggests a lesson.
  await app.w.q(`UPDATE "CoworkerJob" SET "status" = 'done', "answer" = 'One lesson.' WHERE "id" = $1`, job!.id)
  await app.w.q(`INSERT INTO "CoworkerNote" ("id","organizationId","scope","userId","topic","text","status","fromOutside","writtenBy","jobId","createdAt","changedAt") VALUES ('l1','firm-a','me','asha','Letter ending','Letters end with warm regards','proposed',true,'coworker',$1,now(),now())`, job!.id)
  await page.goto(`${app.origin}/dashboard/coworkers`)
  await page.getByRole('button', { name: 'What they know' }).click()
  await page.getByText('Learn from older letters').click()
  await page.getByText('1 learned').waitFor()
  await app.shot(page, 'm4-learned')
  await page.getByRole('button', { name: 'Forget all of this' }).click()
  await page.getByRole('status').filter({ hasText: '1 forgotten.' }).waitFor()
  assert.deepEqual((await notes.list(asha)).map((n) => n.topic), ['Letters'])
  assert.deepEqual([app.problems, app.faint], [[], []])
})

// The screens to look after coworkers, each used as a person would: the real app, a real browser with a device key, a real
// Postgres, and the worker's own house-keeping running beside it.
//   node --import tsx --test tests/coworkers-lab/admin.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, test } from 'node:test'

import type { Page } from '@playwright/test'
import JSZip from 'jszip'

import { Alerts } from '../../lib/coworkers/alerts'
import { Keeper } from '../../lib/coworkers/keep-run'
import { Schedules } from '../../lib/coworkers/schedules'
import { NO_EXTRAS } from '../../lib/coworkers/standing-set'
import { asha, boss, must, omar, P, ravi, zoya } from '../integration/coworkers/admin-world'
import { skip } from '../integration/coworkers/harness'
import { AdminApp } from './admin-app'

const app = new AdminApp(4394, '.next-suite-dev-admin')
before(async () => { if (!skip) await app.start() }, { timeout: 1_200_000 })
afterEach(async (ctx) => { if (!skip) await app.afterEach((ctx as unknown as { error?: unknown }).error) })
after(async () => { if (!skip) await app.stop() })
const SECRET = 'kingfisher'
const select = (page: Page, label: string | RegExp, option: string | { label: string }) => page.locator('label', { hasText: typeof label === 'string' ? new RegExp(`^${label}`) : label }).locator('select').or(page.getByLabel(label, { exact: true })).selectOption(option)
const says = (page: Page, words: string | RegExp) => page.getByText(words).first().waitFor()
const statusOf = async (id: string) => (await app.w.q<{ status: string }>(`SELECT "status" FROM "CoworkerJob" WHERE "id" = $1`, id))[0]?.status ?? 'gone'

test('the setup guide: a new admin sees what is missing, does it, and each line turns green by itself', { skip, timeout: 300_000 }, async () => {
  const { page } = await app.open('boss')
  const line = (name: string) => page.getByRole('listitem').filter({ hasText: name })
  await says(page, /things are still missing/)
  await line('The program that does the work').getByLabel('Ready').waitFor()
  assert.equal(await line('Your people').getByLabel('Missing').count(), 1)
  await app.shot(page, '01-setup')
  await line('Your people').getByRole('button', { name: 'Set up my device' }).click()
  await line('Your people').getByLabel('Ready').waitFor()
  // The worker's part of a check is played here: it is asked, and answers well.
  await line('A model').getByRole('button', { name: 'Check it now' }).click()
  await says(page, 'It is being asked a few questions now.')
  assert.equal((await app.w.q(`UPDATE "CoworkerCheck" SET "status" = 'done', "startedAt" = now(), "doneAt" = now(), "result" = '{"ok":true,"why":null}' WHERE "target" = 'qwen' AND "organizationId" = 'firm-a' RETURNING "id"`)).length, 1)
  await line('A model').getByLabel('Ready').waitFor()
  assert.equal(await line('Your letterhead').getByRole('link', { name: 'Fill it in' }).getAttribute('href'), '/dashboard/workspace?tab=proposals')
  await line('Who is told').getByRole('button', { name: 'Choose someone' }).click()
  await select(page, 'Person', { label: 'Ravi' })
  await page.waitForFunction(() => (document.querySelector('select') as HTMLSelectElement).value === 'ravi')
  await app.go(page, 'Set up')
  await line('Who is told').getByLabel('Ready').waitFor()
  await says(page, 'Ravi is told when something is wrong.')
})

test('stopping: one’s own jobs, then everything, then one person; a device lifts it; a colleague sees it and cannot lift it', { skip, timeout: 300_000 }, async () => {
  const [mine, his, hers] = [await app.w.job(boss, 0, { status: 'working' }), await app.w.job(ravi, 0, { status: 'working' }), await app.w.job(zoya, 0, { status: 'working' })]
  const { page } = await app.open('boss', '?part=stop')
  await page.getByRole('button', { name: 'Stop all my jobs' }).click()
  await page.getByRole('button', { name: 'No', exact: true }).click()
  assert.equal(await statusOf(mine), 'working', 'the first press only asks')
  await page.getByRole('button', { name: 'Stop all my jobs' }).click()
  await page.getByRole('button', { name: 'Stop them' }).click()
  await says(page, 'It is stopped. 1 job was ended.')
  assert.deepEqual([await statusOf(mine), await statusOf(his)], ['stopped', 'working'])
  await page.getByRole('button', { name: 'Stop all coworkers' }).click()
  await app.shot(page, '02-stop-asked')
  await page.getByRole('button', { name: 'Stop everything' }).click()
  const now = page.getByRole('list', { name: 'Stopped now' })
  await now.getByText('All coworkers').waitFor()
  assert.deepEqual([await statusOf(his), await statusOf(hers)], ['stopped', 'working'])
  await select(page, 'What', { label: 'The jobs of one person' }); await select(page, 'Which', { label: 'Ravi' })
  await page.getByRole('button', { name: 'Stop it', exact: true }).click(); await page.getByRole('button', { name: 'Stop it now' }).click()
  await now.getByText('The jobs of Ravi').waitFor()
  await app.shot(page, '03-stopped')
  const other = await app.open('asha', '?part=stop')
  await other.page.getByRole('list', { name: 'Stopped now' }).getByText('All coworkers').waitFor()
  assert.equal(await other.page.getByRole('button', { name: /Let it work again|Stop all coworkers/ }).count(), 0)
  assert.equal(await other.page.getByRole('group', { name: 'Which part' }).getByRole('button').count(), 3, 'no admin parts')
  for (const name of ['All coworkers', 'The jobs of Ravi']) {
    await now.getByRole('listitem').filter({ hasText: name }).getByRole('button', { name: 'Let it work again' }).click()
    await now.getByText(name).waitFor({ state: 'detached' })
  }
  assert.equal(await app.w.count('CoworkerSwitch', 'firm-a'), 0)
})

test('keeping: a shorter time first says what goes, a kept job stays, and a talk can be deleted', { skip, timeout: 300_000 }, async () => {
  const [old, kept, fresh] = [await app.w.job(boss, 100, { title: 'The old one' }), await app.w.job(boss, 120, { title: 'For the court' }), await app.w.job(boss, 1, { title: 'The new one' })]
  const { page } = await app.open('boss', `?part=keep&job=${kept}`)
  await page.getByLabel('Why').fill('A court asked for it')
  await page.getByRole('button', { name: 'Keep it', exact: true }).click()
  const list = page.getByRole('list', { name: 'Kept on purpose' })
  await list.getByText('For the court').waitFor()
  await select(page, 'Finished talks', { label: '3 months' })
  const ask = page.getByRole('group', { name: 'What this would delete' })
  await ask.getByText(/does not come back: 1 talk/).waitFor()
  await app.shot(page, '04-keep')
  await ask.getByRole('button', { name: 'Leave it as it was' }).click()
  assert.equal(await app.w.count('CoworkerKeep', 'firm-a'), 0, 'looking changes nothing')
  await select(page, 'Finished talks', { label: '3 months' })
  await ask.getByRole('button', { name: 'Yes, delete it' }).click()
  await says(page, 'From now on it is kept this way.')
  await new Keeper({ db: app.w.db }).firm('firm-a')
  assert.deepEqual([await statusOf(old), await statusOf(kept), await statusOf(fresh)], ['gone', 'done', 'done'])
  await select(page, 'Which job', { label: 'The new one' })
  await page.getByRole('button', { name: 'Delete this talk now' }).click(); await page.getByRole('button', { name: 'Delete it', exact: true }).click()
  await page.waitForFunction(() => ![...document.querySelectorAll('button')].some((b) => /Delete/.test(b.textContent ?? '')))
  assert.equal(await statusOf(fresh), 'gone')
  await list.getByRole('button', { name: 'Let it go' }).click()
  await list.getByText('For the court').waitFor({ state: 'detached' })
  // Everyone may read it, and only an admin changes it.
  const other = await app.open('asha', '?part=keep')
  await says(other.page, 'Pictures of a screen'); await says(other.page, '3 months')
  assert.equal(await other.page.getByLabel('Finished talks').count(), 0)
})

test('a person leaves: the plan first, a repeating job goes to a colleague who says yes, and what is private is deleted', { skip, timeout: 300_000 }, async () => {
  const s = new Schedules({ db: app.w.db })
  must(await s.create(ravi, { kind: 'job', goal: 'Read the tender list', coworkerId: 'w03', modelId: 'qwen', projectId: null, needsComputer: false, rule: { every: 'day', time: '09:00' }, extras: { ...NO_EXTRAS, mode: 'watch', quiet: { from: '20:00', to: '07:00' } } }))
  await app.w.put('CoworkerNote', { organizationId: 'firm-a', userId: 'ravi', scope: 'me', projectId: null, kind: 'fact', status: 'kept', replacesId: null, topic: SECRET, text: SECRET, jobId: null })
  const job = await app.w.job(ravi, 0, { status: 'working', title: SECRET, goal: SECRET })
  const { page } = await app.open('boss', '?part=leave')
  await select(page, 'Who', { label: 'Ravi' })
  const plan = page.getByRole('region', { name: 'What happens when Ravi leaves' })
  await plan.getByText('1 running job ends').waitFor(); await plan.getByText('1 private note').waitFor(); await plan.getByText(/They can still sign in to Forge/).waitFor()
  assert.doesNotMatch(await page.locator('main').innerText(), new RegExp(SECRET), 'the admin does not read private things this way')
  await plan.getByLabel(/^Repeating job with/).selectOption({ label: 'Ask Asha to go on with it' })
  await app.shot(page, '05-person-leaves')
  await plan.getByRole('button', { name: 'Take Ravi out' }).click(); await plan.getByRole('button', { name: 'Yes, now' }).click()
  await says(page, 'Ravi has no coworkers any more.')
  assert.equal(await statusOf(job), 'stopped')
  for (let i = 0; i < 60 && (await app.w.count('CoworkerNote', 'firm-a', `"userId" = 'ravi'`)) > 0; i++) await page.waitForTimeout(500)
  assert.equal(await app.w.count('CoworkerNote', 'firm-a', `"userId" = 'ravi'`), 0)
  const her = await app.open('asha')
  const offer = her.page.getByRole('region', { name: 'Offered to you' })
  await offer.getByText('Read the tender list').waitFor()
  await offer.getByText('It only reads and tells.').waitFor(); await offer.getByText('Not between 20:00 and 07:00.').waitFor()
  assert.equal(await her.page.getByText('The jobs of Ravi').count(), 0, 'that a colleague was stopped is not her business')
  await app.shot(her.page, '06-offer')
  await offer.getByRole('button', { name: 'Yes, it is mine now' }).click()
  await offer.waitFor({ state: 'detached' })
  assert.deepEqual((await s.list(asha)).map((x) => x.goal), ['Read the tender list']); assert.deepEqual((await s.list(ravi)).map((x) => [x.status, x.reason]), [['ended', 'person-left']])
})

test('telling RIG: what stands on the screen is what is sent, and the answer comes back', { skip, timeout: 300_000 }, async () => {
  const id = await app.w.job(asha, 1, { goal: `Write to the ${SECRET}`, title: 'The letter', answer: 'Here it is', status: 'failed' })
  const { page } = await app.open('asha', `?part=help&job=${id}`)
  const box = page.getByRole('region', { name: 'Exactly this is sent' })
  await box.getByText('Did not work').waitFor()
  assert.doesNotMatch(await box.innerText(), new RegExp(SECRET))
  await page.getByLabel('What went wrong, in your words').fill('It stood still for an hour')
  await page.getByLabel('What you asked').check()
  await box.getByText(new RegExp(SECRET)).waitFor()
  await box.getByText('It stood still for an hour').waitFor()
  const seen = await box.innerText()
  assert.equal(await box.evaluate((e) => [e, ...e.querySelectorAll('*')].some((x) => x.scrollHeight > x.clientHeight + 1 && getComputedStyle(x).overflowY === 'auto')), false, 'nothing of it is hidden behind a scroll bar')
  await app.shot(page, '07-problem')
  await page.getByRole('button', { name: 'Send it to RIG' }).click()
  await says(page, 'Sent. RIG answers here')
  const [row] = await app.w.q<{ sent: Record<string, unknown> }>(`SELECT "sent" FROM "CoworkerProblem" WHERE "jobId" = $1`, id)
  for (const k of ['job', 'question', 'words']) assert.ok(seen.includes(String(row!.sent[k])), k)
  assert.equal('answer' in row!.sent || 'talk' in row!.sent, false, 'what was not ticked is not there')

  const rig = await app.open('rigo', '?part=rig')
  await rig.page.getByRole('list', { name: 'Problems people sent' }).getByText('Asha & Sons').click()
  await rig.page.getByLabel('Your answer').fill('It runs again. Please try once more.')
  await rig.page.getByRole('button', { name: 'Answer and close' }).click()
  await says(rig.page, '1 closed')
  await page.reload()
  await page.getByRole('list', { name: 'What you told RIG' }).getByText('It runs again. Please try once more.').waitFor()
})

test('RIG’s view: every firm in numbers, no word of a firm; a look at one job only when its admin allows it', { skip, timeout: 300_000 }, async () => {
  // What Asha sent a moment ago with her own question in it is there for RIG to read. This is about what nobody sent.
  await app.w.q(`DELETE FROM "CoworkerProblem"`)
  const id = await app.w.fill(asha, SECRET, { CoworkerRigAccess: { at: app.w.at(3), until: app.w.at(2), endedAt: null, byUserId: 'boss' }, CoworkerProblem: { status: 'closed', sent: { job: 'x' }, reply: null } })
  await app.w.fill(omar, SECRET, { CoworkerRigAccess: { at: app.w.at(3), until: app.w.at(2), endedAt: null, byUserId: 'zoya' }, CoworkerProblem: { status: 'closed', sent: { job: 'x' }, reply: null } })
  const rig = await app.open('rigo', '?part=rig')
  const firms = rig.page.getByRole('list', { name: 'Every company' })
  await firms.getByText('Asha & Sons').waitFor(); await firms.getByText('Zoya Builders').waitFor()
  await rig.page.getByRole('list', { name: 'Workers' }).getByText('Version 1.4.2 works').waitFor()
  assert.doesNotMatch(await rig.page.content(), new RegExp(SECRET, 'i'))
  assert.equal(await rig.page.getByRole('list', { name: 'Jobs you may look at' }).count(), 0)
  await app.shot(rig.page, '08-all-companies')

  const { page } = await app.open('boss', `?part=help&job=${id}`)
  await page.getByLabel('Why').fill('It stood still')
  await page.getByRole('button', { name: 'Let RIG look' }).click()
  const allowed = page.getByRole('list', { name: 'What RIG may look at' })
  await allowed.getByText(/RIG has not looked/).first().waitFor()
  await app.shot(page, '09-let-rig-look')
  await rig.page.reload()
  const jobs = rig.page.getByRole('list', { name: 'Jobs you may look at' })
  await jobs.getByRole('button', { name: 'Look at it' }).click()
  await jobs.getByText('What was asked stays with the person.').waitFor()
  assert.doesNotMatch(await rig.page.content(), new RegExp(SECRET, 'i'))
  await app.shot(rig.page, '10-rig-looks')
  await page.reload()
  await allowed.getByText(/RIG looked 1 time/).waitFor()
  await allowed.getByRole('button', { name: 'End it now' }).click()
  await allowed.getByRole('button', { name: 'End it now' }).waitFor({ state: 'detached' })
  await rig.page.reload()
  await firms.waitFor()
  assert.equal(await jobs.count(), 0)
  // The admin of a firm has no such page, and asking for it by its address gives the first part instead.
  const no = await app.open('zoya', '?part=rig')
  assert.equal(await no.page.getByRole('button', { name: 'All companies' }).count(), 0)
})

test('alerts: something waits for a yes, the named person hears it once, and the page says when it is over', { skip, timeout: 300_000 }, async () => {
  await app.w.q(`DELETE FROM "CoworkerAlert"`); await app.w.q(`DELETE FROM "Notification"`)
  const jobId = await app.w.job(asha, 1, { status: 'waiting' })
  await app.w.put('CoworkerAction', { id: 'late', organizationId: 'firm-a', jobId, tool: 'mail', action: 'send', risk: 'S', status: 'waiting', hash: 'a'.repeat(64), summary: SECRET, createdAt: app.w.at(0.3), expiresAt: app.w.at(-1), finishedAt: null, seniorUserId: null, approvedBy: null, approvedAt: null, undoes: null, sameAs: null, fit: 'fits' })
  must(await new Alerts({ db: app.w.db }).name(boss, 'meera'))
  await new Alerts({ db: app.w.db }).look()
  assert.deepEqual(await app.w.q(`SELECT "userId","title" FROM "Notification"`), [{ userId: 'meera', title: 'Something waits for a yes' }])
  const { page } = await app.open('boss', '?part=alerts')
  await page.getByRole('list', { name: 'Wrong now' }).getByText(/They wait for Asha/).or(page.getByRole('list', { name: 'Wrong now' }).getByText(/waited for more than 4 hours/)).first().waitFor()
  await says(page, 'Meera was told.')
  assert.doesNotMatch(await page.content(), new RegExp(SECRET))
  await app.shot(page, '11-alerts')
  await app.w.q(`DELETE FROM "CoworkerJob" WHERE "id" = $1`, jobId)
  await new Alerts({ db: app.w.db }).look(); await new Alerts({ db: app.w.db, now: () => Date.now() + 6 * 60_000 }).look()
  await page.reload()
  await says(page, 'Nothing is wrong.'); await says(page, '1 time something was wrong before')
})

test('the company leaves: the files first, then the name typed and the device, and at the end only the confirmation is left', { skip, timeout: 400_000 }, async () => {
  // The rows of the test about RIG's view say that this company was deleted once before. Then its part would stand open already.
  await app.w.q(`DELETE FROM "CoworkerFirmGone"`)
  await app.w.job(zoya, 2, { goal: `The offer for ${SECRET}`, title: 'The offer' })
  const others = await app.w.counts('firm-a')
  const { page } = await app.open('zoya', '?part=leave')
  await page.getByText('The whole company leaves', { exact: true }).click()
  const part = page.getByRole('region', { name: 'The whole company leaves' })
  await part.getByRole('button', { name: 'Stop everything and pack it' }).click()
  await app.shot(page, '12-company-leaves')
  await part.getByRole('button', { name: 'Begin' }).click()
  await part.getByText('1. Take the files').waitFor({ timeout: 120_000 })
  const end = part.getByRole('button', { name: 'Delete everything for good' })
  await part.getByLabel(/^Write the name/).fill('Zoya')
  assert.equal(await end.isDisabled(), true, 'not before the files are taken')
  const files = part.getByRole('list', { name: 'Files to take' }).getByRole('listitem')
  let text = ''
  for (let i = 0; i < (await files.count()); i++) {
    const [d] = await Promise.all([page.waitForEvent('download'), files.nth(i).getByRole('button').click()])
    const zip = await JSZip.loadAsync(readFileSync(await d.path()))
    for (const f of Object.values(zip.files)) if (!f.dir) text += await f.async('text')
    await files.nth(i).getByRole('button', { name: 'Take it again' }).waitFor()
  }
  assert.match(text, new RegExp(`The offer for ${SECRET}`))
  // Something of the test before is kept on purpose or not: here nothing is, so only the name stands in the way.
  await end.click()
  await part.getByText('The name is not written the same way.').waitFor()
  await part.getByLabel(/^Write the name/).fill('Zoya Builders')
  assert.equal(await part.getByText('The name is not written the same way.').count(), 0, 'corrected, so nothing is wrong any more')
  await app.shot(page, '13-company-files')
  await end.click()
  await part.getByText('Everything of Zoya Builders is deleted.').waitFor({ timeout: 180_000 })
  await app.shot(page, '14-company-gone')
  const [d] = await Promise.all([page.waitForEvent('download'), part.getByRole('button', { name: 'Take the confirmation' }).click()])
  const paper = readFileSync(await d.path(), 'utf8')
  assert.match(paper, /^Confirmation of deletion/); assert.match(paper, /Company: Zoya Builders/); assert.doesNotMatch(paper, new RegExp(SECRET))
  const left = Object.entries(await app.w.counts('firm-b')).filter(([, n]) => n > 0).map(([t]) => t).sort()
  assert.deepEqual(left, ['CoworkerFirmGone', 'CoworkerGone', 'CoworkerSwitch'])
  assert.deepEqual(await app.w.counts('firm-a'), others, 'the other company lost nothing')
  assert.ok(P)
})

test('programs: an admin adds one and takes it away, a refused one says why, and the part is not there for anybody else', { skip, timeout: 300_000 }, async () => {
  // The test about everything a firm keeps has filled every table with a line.
  await app.w.q(`DELETE FROM "CoworkerProgram"`)
  const { page } = await app.open('boss', '?part=programs')
  const add = async (name: string, path: string) => { await page.getByLabel('Name', { exact: true }).fill(name); await page.getByLabel('Where it is on the PC').fill(path); await page.getByLabel('Who signed it').fill('Example Software Ltd'); await page.getByRole('button', { name: 'Add', exact: true }).click() }
  await says(page, 'No other programs yet.')
  await add('Console', 'C:\\Program Files\\Tools\\cmd.exe')
  await page.getByRole('alert').first().waitFor()
  assert.equal(await app.w.count('CoworkerProgram', 'firm-a'), 0)
  await add('Plan Maker', 'C:\\Program Files\\Example\\plan.exe')
  const list = page.getByRole('list', { name: 'Programs' })
  await list.getByText('Plan Maker').waitFor()
  await app.shot(page, '15-programs')
  const other = await app.open('asha', '?part=programs')
  // Who asks for it by its address gets the first part that is theirs.
  await says(other.page, 'Stopped now')
  assert.equal(await other.page.getByRole('button', { name: 'Programs', exact: true }).count(), 0)
  assert.equal(await other.page.getByText('Plan Maker').count(), 0)
  await list.getByRole('button', { name: 'Take away' }).click(); await page.getByRole('button', { name: 'Take it away' }).click()
  await list.waitFor({ state: 'detached' })
  assert.equal(await app.w.count('CoworkerProgram', 'firm-a'), 0)
})

test('no word was too faint on any of the pictures, and nothing went wrong in the page or the worker', { skip }, () => {
  assert.deepEqual([...new Set(app.faint)], [])
  assert.deepEqual(app.problems, [])
})

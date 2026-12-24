// The joined program as it really runs, with its own clock and loops: a watched page changes, the program sees it by
// itself, a coworker does the job, and the person gets one message. Only the site and the model are made up.
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { after, before, test } from 'node:test'

import { assemble } from '../../../lib/coworkers/assemble'
import { lookAt } from '../../../lib/coworkers/look-at'
import type { ModelAsk } from '../../../lib/coworkers/model-door'
import { pageOpener } from '../../../lib/coworkers/open-page'
import { Watches, type Watch } from '../../../lib/coworkers/watches'
import { reply } from './crew'
import { freshDatabase, keys, skip, type TestDb } from './harness'
import { html, openSite, type Site } from './site'

let t: TestDb
let site: Site
const asha = { orgId: 'firm-a', userId: 'asha' }
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** Stands in for every outside part this test does not need. */
const nothing = new Proxy(function none(): void {} as object, { get: (): unknown => nothing }) as never
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  site = await openSite()
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now())`)
  await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ('asha','firm-a','Asha','asha@example.com','x','EMPLOYEE',false,now())`)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','q','q','http://x',true,1000000,4000,0,0,'{tools}',true)`)
})
after(async () => { if (!skip) { await site.close(); await t.close() } })

test('a page changes: the running program notices it, starts the job, and tells the person once', { skip, timeout: 90_000 }, async () => {
  const list = (...rows: string[]): string => html('Tenders', rows.map((r) => `<p>${r}</p>`).join(''))
  site.pages.set('/list', list('Tender 14: school hall', 'Tender 15: road repair'))
  const watch: Watch = { what: 'page', address: site.at('/list'), title: 'Tenders', words: [], then: 'job' }
  const eyes = { opener: pageOpener({ fetcher: site.fetcher, calm: true, usable: () => true }), manners: { comeIn: async () => {}, allowed: async () => true }, now: Date.now }
  const { state } = await lookAt(eyes, asha, watch, null, AbortSignal.timeout(5000))
  const made = await new Watches({ db: t.db }).create(asha, { watch, state, task: 'Say in one line what is new.', rule: { every: 'day', time: '10:00' }, coworkerId: 'w01', modelId: 'qwen', projectId: null })
  assert.ok(made.ok, JSON.stringify(made))
  site.pages.set('/list', list('Tender 14: school hall', 'Tender 15: road repair', 'Tender 16: park wall'))
  await t.q(`UPDATE "CoworkerSchedule" SET "nextAt" = now() - interval '1 minute'`)
  const faults: string[] = []
  const crew = assemble({
    db: t.db, orgIds: ['firm-a'], keys, commandKey: generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'), forgeHosts: ['forge.example'], atOnce: 2, modelPlaces: 1,
    call: async (_model, ask) => { const all = (ask as ModelAsk).messages.map((m) => m.text).join('\n'); return ask.tools.length === 0 ? reply('What is new') : /park wall/.test(all) ? reply('There is one new tender: Tender 16, a park wall.') : reply('', [['watch__news', {}]]) },
    search: nothing, fetcher: site.fetcher, forge: nothing, google: nothing, office: { box: 'x', readable: [] }, onError: (part, e) => faults.push(`${part}: ${String(e)}`),
  })
  const running = crew.run()
  const jobs = () => t.q<{ status: string; answer: string | null }>(`SELECT "status","answer" FROM "CoworkerJob" WHERE "scheduleId" = $1`, made.id)
  for (let i = 0; i < 300 && (await jobs())[0]?.status !== 'done'; i++) await wait(200)
  // Some more rounds of the loops: the same change must not be told or done again.
  await wait(2500)
  crew.stop()
  await running
  assert.deepEqual([await jobs(), faults], [[{ status: 'done', answer: 'There is one new tender: Tender 16, a park wall.' }], []])
  const bells = await t.q<{ title: string }>(`SELECT "title" FROM "Notification" WHERE "userId" = 'asha'`)
  assert.equal(bells.length, 1, JSON.stringify(bells))
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerNews"`)).length, 1)
})

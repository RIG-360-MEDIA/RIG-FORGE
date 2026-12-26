// Questions of a person, asked of the whole worker program as it stands in this folder: the real model, the real search
// service, the real web. Only the database is a throwaway one, so a new version can be tried before it goes anywhere.
//   COWORKERS_TEST_DATABASE_URL=… COWORKERS_SEARCH_URL=… node --import tsx tests/coworkers-lab/real-ask.lab.ts <file with the DGX_ lines> <questions.json> <folder for the answers>
import { spawn } from 'node:child_process'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { Desk } from '../../lib/coworkers/desk'
import { freshDatabase } from '../integration/coworkers/harness'
import { setScene, type Scene } from './real-scenes'

const LONGEST = 90 * 60_000
interface Row { id: string; parent: string | null; status: string; reason: string | null; answer: string | null; sec: number }

async function main(): Promise<void> {
  const [keys, questions, out] = [process.argv[2]!, JSON.parse(readFileSync(process.argv[3]!, 'utf8')) as Array<string | Scene>, path.resolve(process.argv[4]!)]
  mkdirSync(out, { recursive: true })
  /** Only the three DGX lines: the other secrets of the file never come into this program. */
  const dgx = Object.fromEntries([...readFileSync(keys, 'utf8').matchAll(/^\s*(DGX_(?:BASE_URL|MODEL|API_KEY))\s*=\s*(.*?)\s*$/gm)].map((m) => [m[1]!, m[2]!.replace(/^(["'])(.*)\1$/, '$2')]))
  /** With QWEN_BASE_URL and QWEN_MODEL set, the model on our own computer is asked instead. */
  const qwen = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('QWEN_')))
  const [modelId, modelKeys] = qwen.QWEN_BASE_URL ? ['qwen-own', qwen] : ['dgx', dgx]
  const wait = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms) })
  const base = await freshDatabase({ withForge: true })
  /** The line to the test database may drop for a while: these are questions only, so they are asked again. */
  const t = { ...base, q: (async (sql: string, ...values: unknown[]) => {
    for (let i = 0; ; i++) try { return await base.q(sql, ...values) } catch (e) { if (i >= 60 || !/P1001|P1017|P2028|reach database/.test(String((e as { code?: string }).code) + String(e))) throw e; await wait(5000) }
  }) as typeof base.q }
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','Sample Architects','a',now())`)
  await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ('asha','firm-a','Asha','asha@forge.test','x','EMPLOYEE'::"Role",false,now())`)
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const { PATH, SystemRoot, TEMP } = process.env
  let over = false
  // The same after a new start, or it takes this for an older copy that was put back and lets every job stand still.
  const kept = { COWORKERS_TICKET_KEY: `k1:${randomBytes(32).toString('base64')}`, COWORKERS_BOOK_DIR: mkdtempSync(path.join(tmpdir(), 'book-')) }
  const start = (): ReturnType<typeof spawn> => spawn(process.execPath, ['--import', 'tsx', 'coworkers/worker/main.ts'], {
    env: {
      PATH, SystemRoot, TEMP, NODE_ENV: 'production', DATABASE_URL: t.url, DIRECT_URL: t.url, JWT_SECRET: 'x'.repeat(40), COWORKERS_ORG_IDS: 'firm-a', COWORKERS_FORGE_HOSTS: 'forge.test', ...modelKeys,
      ...kept, COWORKERS_COMMAND_PRIVATE_KEY: pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
      COWORKERS_SEARCH_URL: process.env.COWORKERS_SEARCH_URL, COWORKERS_AT_ONCE: '6', COWORKERS_MODEL_PLACES: qwen.QWEN_AT_ONCE ?? '4',
    } as NodeJS.ProcessEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  /** Started again when it ends, as the service on the server does. */
  let worker = start()
  const follow = (): void => {
    for (const s of [worker.stdout, worker.stderr]) s?.on('data', (d) => appendFileSync(path.join(out, 'worker.log'), String(d)))
    worker.once('exit', () => { if (over) return; appendFileSync(path.join(out, 'worker.log'), 'started again\n'); setTimeout(() => { if (!over) { worker = start(); follow() } }, 5000) })
  }
  follow()
  try {
    for (let i = 0; i < 60 && (await t.q(`SELECT 1 FROM "CoworkerModel" WHERE "id" = '${modelId}'`)).length === 0; i++) await wait(1000)
    // A worker without its program for documents reads no PDF. Its report would say nothing about how good the work is.
    const says = (): string => { try { return readFileSync(path.join(out, 'worker.log'), 'utf8') } catch { return '' } }
    for (let i = 0; i < 60 && !says().includes('"what":"started"'); i++) await wait(1000)
    if (!says().includes('"documents":true')) throw new Error(`the program for documents does not work here: see ${path.join(out, 'worker.log')}`)
    // One after the other: two questions may need the same paper.
    const who = { orgId: 'firm-a', userId: 'asha' }
    const begun: Array<{ jobId: string } | null> = []
    for (const x of questions) begun.push(typeof x === 'string' ? null : await setScene({ db: t.db, q: t.q, who }, x))
    if (begun.length > 0) console.log('all is in place')
    await Promise.all(questions.map(async (x, i) => {
      const goal = typeof x === 'string' ? x : x.scene === 'deadline' ? 'Drafts before a deadline' : x.goal
      const s = begun[i] ? { ok: true as const, id: begun[i]!.jobId } : await new Desk({ db: t.db }).start({ orgId: 'firm-a', userId: 'asha' }, { goal, coworkerId: 'w01', modelId })
      if (!s.ok) { console.log(i + 1, 'did not start', JSON.stringify(s)); return }
      const from = Date.now()
      const family = `WITH RECURSIVE f AS (SELECT "id" FROM "CoworkerJob" WHERE "id" = $1 UNION SELECT c."id" FROM "CoworkerJob" c JOIN f ON c."parentJobId" = f."id")`
      const rows = (): Promise<Row[]> => t.q<Row>(`${family} SELECT "id", "parentJobId" AS parent, "status", "statusReason" AS reason, "answer", round(extract(epoch FROM "updatedAt" - "createdAt"))::int AS sec FROM "CoworkerJob" WHERE "id" IN (SELECT "id" FROM f) ORDER BY "createdAt"`, s.id)
      let all = await rows()
      const busy = (r: Row): boolean => ['queued', 'working'].includes(r.status) || r.reason === 'waiting-for-helper'
      // Between the last word of a helper and the next step of the one that waits for it, nobody seems to work for a moment.
      let still = 0
      while (busy(all[0]!) && still < 24 && Date.now() - from < LONGEST) {
        await wait(5000)
        all = await rows()
        // A job that works again keeps the reason of its last wait, so only the status says that it stands still.
        still = all.some((r) => busy(r) && r.status !== 'waiting') ? 0 : still + 1
      }
      const steps = await t.q<{ job: string; a: string; s: string; r: string | null; w: string; at: number }>(`${family} SELECT "jobId" AS job, "tool" || '.' || "action" AS a, "status" AS s, "reason" AS r, left("summary", 200) AS w, round(extract(epoch FROM "createdAt" - to_timestamp($2)))::int AS at FROM "CoworkerAction" WHERE "jobId" IN (SELECT "id" FROM f) ORDER BY "createdAt"`, s.id, from / 1000)
      const top = all[0]!
      // The files a coworker made are part of the answer, and the database is gone in a moment.
      const texts = await t.q<{ title: string; draft: string }>(`SELECT "title", "draft" FROM "CoworkerReminder" WHERE "draft" IS NOT NULL`)
      const files = await t.q<{ no: number; name: string; bytes: Uint8Array }>(`${family} SELECT "no", "name", "bytes" FROM "CoworkerFile" WHERE "jobId" IN (SELECT "id" FROM f) AND "source" = 'coworker' ORDER BY "no"`, s.id)
      for (const f of files) writeFileSync(path.join(out, `${i + 1}-f${f.no}-${f.name.replace(/[^\p{L}\p{N} ._-]/gu, '_')}`), Buffer.from(f.bytes))
      console.log(`${i + 1}. ${top.status} ${top.reason ?? ''} in ${Math.round((Date.now() - from) / 1000)} s, ${all.length} jobs, ${steps.length} steps, waiting for a yes: ${steps.filter((x) => x.s === 'waiting').length}`)
      writeFileSync(path.join(out, `${i + 1}.md`), [`# ${goal}`, `${top.status} ${top.reason ?? ''}`, top.answer ?? '(no answer)', ...texts.map((r) => `---\n## Text put with "${r.title}"\n${r.draft}`), ...all.slice(1).flatMap((r) => [`---\n## Part ${r.id.slice(0, 8)}: ${r.status} ${r.reason ?? ''}, ${r.sec} s`, r.answer ?? '(no answer)']), '---\n## Steps', steps.map((x) => `${x.at} s ${x.job.slice(0, 4)} ${x.a} ${x.s}${x.s === 'done' ? '' : ` (${x.r})`}: ${x.w}`).join('\n')].join('\n\n'))
    }))
  } finally {
    over = true
    worker.kill('SIGTERM')
    await wait(3000)
    worker.kill('SIGKILL')
    await t.close()
  }
}

main().then(() => process.exit(0), (e: unknown) => { console.error(e); process.exit(1) })

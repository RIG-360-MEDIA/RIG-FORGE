// The real worker program, started the way a server starts it, with a pretend model machine and search service.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'

import { Desk } from '../../../lib/coworkers/desk'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
let web: Server
const running = new Set<ChildProcess>()
let log = ''
let hold = false
let modelCalls = 0
let env: Record<string, string> = {}

interface Wire { messages: Array<{ role: string; content: string | null }>; tools?: Array<{ function: { name: string } }> }
/** The model: Head works out a sum and searches, asks Projects what is late, then answers. */
function reply(ask: Wire): { text: string } | { call: string; args: unknown } {
  const turn = ask.messages.filter((m) => m.role === 'assistant').length
  const last = ask.messages.filter((m) => !m.content?.startsWith('Keep in mind.')).at(-1)!.content ?? ''
  const find = (end: string) => ask.tools!.find((x) => x.function.name.replace(/[^a-z]/g, '').endsWith(end))!.function.name
  assert.ok(ask.tools!.length <= 15 || turn > 0, `begins with ${ask.tools!.length} tools`)
  if (ask.messages.some((m) => m.content?.includes('CHILD'))) {
    if (turn === 0 && ask.messages[0]!.content!.includes('You work with projects')) return { call: find('taskslist'), args: { project: null, status: null, person: null } }
    if (ask.messages[0]!.content!.includes('You work with projects')) return { text: `Late: ${/Send drawings/.test(last) ? 'Send drawings' : 'nothing'}` }
  }
  if (turn === 0) return { call: find('toolsopen'), args: { group: 'math' } }
  if (turn === 1) return { call: find('mathsum'), args: { sums: ['(45 - 3 - 3) * 28'] } }
  if (turn === 2) return { call: find('websearch'), args: { words: 'fire doors', kind: 'web' } }
  if (turn === 3) return { call: find('teamask'), args: { coworker: 'w06', why: 'same-time', task: 'CHILD: what is late?' } }
  const all = ask.messages.map((m) => m.content).join('\n')
  return { text: `area ${/1092/.test(all) ? 1092 : '?'}, page ${/fire-doors\.example/.test(all) ? 'found' : '?'}, ${/Late: Send drawings/.test(all) ? 'Send drawings is late' : '?'}` }
}

before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  web = createServer((q, s) => {
    let body = ''
    q.on('data', (d) => { body += String(d) }).on('end', () => {
      s.setHeader('content-type', 'application/json')
      if (q.url!.startsWith('/search')) return s.end(JSON.stringify({ results: [{ url: 'https://fire-doors.example/', title: 'Fire doors', content: 'Doors' }] }))
      // What it is asked at the start: how much it reads. This one does not say.
      if (q.method === 'GET') { s.statusCode = 404; return s.end('{}') }
      modelCalls += 1
      if (hold) return
      const r = reply(JSON.parse(body) as Wire)
      const message = 'text' in r ? { content: r.text } : { content: null, tool_calls: [{ id: `c${modelCalls}`, function: { name: r.call, arguments: JSON.stringify(r.args) } }] }
      s.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message }], usage: { prompt_tokens: 10, completion_tokens: 5 } }))
    })
  })
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  env = {
    DATABASE_URL: t.url, DIRECT_URL: t.url, JWT_SECRET: 'x'.repeat(40), COWORKERS_ORG_IDS: 'firm-a', COWORKERS_FORGE_HOSTS: 'forge.test', COWORKERS_TICKET_KEY: `k1:${randomBytes(32).toString('base64')}`,
    COWORKERS_COMMAND_PRIVATE_KEY: pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'), COWORKERS_SEARCH_URL: base, COWORKERS_AT_ONCE: '2',
  }
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now())`)
  await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ('asha','firm-a','asha','a@forge.test','x','EMPLOYEE'::"Role",false,now())`)
  await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ('p-a','firm-a','Lake House','ACTIVE','MEDIUM','asha',now())`)
  await t.q(`INSERT INTO "ProjectMember" ("id","organizationId","userId","projectId") VALUES ('m','firm-a','asha','p-a')`)
  await t.q(`INSERT INTO "Task" ("id","organizationId","title","status","priority","assigneeId","projectId","dueDate","updatedAt") VALUES ('t-1','firm-a','Send drawings','TODO','HIGH','asha','p-a', now() - interval '3 days', now())`)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','Qwen','q',$1,true,60000,4000,0,0,'{tools}',true)`, `${base}/v1`)
})
after(async () => {
  if (skip) return
  for (const p of running) p.kill('SIGKILL')
  web.closeAllConnections()
  web.close()
  await t.close()
})

function start(over: Record<string, string> = {}): ChildProcess {
  const { PATH, SystemRoot, TEMP } = process.env
  const p = spawn(process.execPath, ['--import', 'tsx', 'coworkers/worker/main.ts'], { env: { PATH, SystemRoot, TEMP, NODE_ENV: 'production', ...env, ...over } as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'] })
  running.add(p)
  p.once('exit', () => running.delete(p))
  for (const s of [p.stdout!, p.stderr!]) s.on('data', (d) => { log += String(d) })
  return p
}
const until = async (what: string, ok: () => Promise<boolean> | boolean, ms = 60_000): Promise<void> => {
  for (const end = Date.now() + ms; !(await ok());) {
    if (Date.now() > end) assert.fail(`${what}\n${log}`)
    await new Promise((r) => setTimeout(r, 100))
  }
}
const job = async (id: string) => (await t.q<{ status: string; answer: string | null; runs: number }>(`SELECT "status","answer","runs" FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!
const begin = async (goal: string): Promise<string> => {
  const r = await new Desk({ db: t.db }).start({ orgId: 'firm-a', userId: 'asha' }, { goal, coworkerId: 'w01', modelId: 'qwen' })
  assert.ok(r.ok)
  return r.id
}
const RIGHT = 'area 1092, page found, Send drawings is late'

test('with a setting missing it says which one and stops', { skip, timeout: 60_000 }, async () => {
  const p = start({ COWORKERS_TICKET_KEY: 'k1:short' })
  assert.equal(await new Promise((r) => p.once('exit', r)), 1)
  assert.match(log, /COWORKERS_TICKET_KEY must be/)
})

test('a job goes from the page’s start to the right answer: sum, search, Forge tasks through a second coworker', { skip, timeout: 120_000 }, async () => {
  start()
  const id = await begin('SECRET-GOAL area, doors and what is late')
  await until('job not done', async () => (await job(id)).status === 'done')
  assert.equal((await job(id)).answer, RIGHT)
  assert.match(log, /"what":"started"/)
  assert.doesNotMatch(log, /SECRET-GOAL|"what":"problem"/)
})

test('the worker dies in the middle: another one finishes the job, and nothing is done twice', { skip, timeout: 120_000 }, async () => {
  hold = true
  const from = modelCalls
  const id = await begin('again')
  await until('model not asked', () => modelCalls > from)
  for (const p of running) p.kill('SIGKILL')
  await until('still running', () => running.size === 0)
  hold = false
  // The wait before a lost job may be taken over, passed by hand.
  await t.q(`UPDATE "CoworkerJob" SET "leaseUntil" = now() - interval '1 second' WHERE "id" = $1`, id)
  start()
  await until('job not picked up', async () => (await job(id)).status === 'done', 90_000)
  const j = await job(id)
  assert.equal(j.answer, RIGHT)
  assert.ok(j.runs >= 2)
  const [n] = await t.q<{ n: number }>(`SELECT count(*)::int AS n FROM "CoworkerAction" WHERE "jobId" = $1 AND "tool" = 'math'`, id)
  assert.equal(n!.n, 1)
})

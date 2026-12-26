/**
 * Two days without a stop: two real worker programs, one database, a pretend model and search that also fail now and
 * then, and things that go wrong on purpose. It looks for what a short test cannot see: memory that grows, lines to the
 * database that stay open, jobs that get stuck, repeating jobs that start twice or not at all.
 *
 *   COWORKERS_TEST_DATABASE_URL=… node --import tsx tests/coworkers-lab/two-days.ts <folder for the result> [hours]
 *
 * It says nothing about how well a real model works. Only a database on this computer is accepted (harness.ts).
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { Desk } from '../../lib/coworkers/desk'
import { Schedules } from '../../lib/coworkers/schedules'
import { freshDatabase } from '../integration/coworkers/harness'

const [out, hours] = [process.argv[2], Number(process.argv[3] ?? 48)]
if (!out || !(hours > 0)) throw new Error('two-days.ts <folder> [hours]')
mkdirSync(out, { recursive: true })
const MIN = 60_000
const HOUR = 60 * MIN
const PEOPLE = ['asha', 'ravi', 'meera', 'john']
const began = Date.now()
const end = began + hours * HOUR
/** A short trial goes through the same things, only sooner after each other. */
const pace = Math.min(1, hours / 48)
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const note = (what: string, more: object = {}): void => appendFileSync(path.join(out, 'events.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), what, ...more })}\n`)

interface Wire { messages: Array<{ role: string; content: string | null }>; tools?: Array<{ function: { name: string } }> }
const seen = new Set<string>()
const count = { asked: 0, refused: 0, silent: 0, searched: 0 }
/** A sum, a search, a Word file, the answer. The mark of the job goes through all of it. */
function reply(ask: Wire): { text: string } | { call: string; args: unknown } {
  const all = ask.messages.map((m) => m.content ?? '').join('\n')
  const mark = /MARK-(\d+)/.exec(all)?.[1] ?? '0'
  const did = (words: string): boolean => ask.messages.some((m) => m.role === 'assistant' && JSON.stringify(m).includes(words))
  const paper = ask.messages.findIndex((m) => m.role === 'assistant' && JSON.stringify(m).includes('The sum for'))
  const after = paper < 0 ? [] : ask.messages.slice(paper + 1).filter((m) => m.role === 'tool').map((m) => m.content ?? '')
  // As a real model does it: told that a step was cut off, it does it again, and says so when it never works.
  const made = after.some((t) => t.includes('"holds"') && t.includes(`Note ${mark}.docx`))
  const tries = ask.messages.filter((m) => m.role === 'assistant' && JSON.stringify(m).includes('The sum for')).length
  if (paper >= 0 && !made) { const said = JSON.stringify(ask.messages.slice(paper + 1).map((m) => [m.role, m.content?.slice(0, 700)])); const kind = said.replace(/[\da-f-]{4,}|\d+/g, '#'); if (!seen.has(kind)) { seen.add(kind); note('after the paper', { said }) } }
  const find = (last: string): string | null => ask.tools?.find((x) => x.function.name.replace(/[^a-z]/g, '').endsWith(last))?.function.name ?? null
  for (const [tool, group, args] of [
    ['mathsum', 'math', { sums: [`${mark} * 3 + 7`] }],
    ['websearch', 'web', { words: `fire doors ${mark}`, kind: 'web' }],
    ['docsword', 'docs', { name: `Note ${mark}`, title: `Note ${mark}`, letterhead: null, blocks: [{ kind: 'text', text: `The sum for ${mark} is ${Number(mark) * 3 + 7}.` }] }],
  ] as const) {
    const name = find(tool)
    if (name && (tool === 'docsword' ? !made && tries < 4 : !did(name))) return { call: name, args }
    if (!name && !did(`"group\\":\\"${group}`)) return { call: find('toolsopen')!, args: { group } }
  }
  return { text: `MARK-${mark}: the sum is ${all.includes(String(Number(mark) * 3 + 7)) ? Number(mark) * 3 + 7 : 'lost'}. ${made ? 'The note is ready.' : 'The note could not be made.'}` }
}
const web = createServer((q, s) => {
  let body = ''
  q.on('data', (d) => { body += String(d) }).on('end', () => {
    s.setHeader('content-type', 'application/json')
    if (q.url!.startsWith('/search')) { count.searched += 1; s.end(JSON.stringify({ results: [{ url: 'https://fire-doors.example/', title: 'Fire doors', content: 'Doors' }] })); return }
    if (q.method === 'GET') { s.statusCode = 404; s.end('{}'); return }
    count.asked += 1
    const luck = Math.random()
    if (luck < 0.03) { count.refused += 1; s.statusCode = 503; s.end('{"error":"busy"}'); return }
    if (luck < 0.034) { count.silent += 1; return } // it never answers
    let said: ReturnType<typeof reply>
    try { said = reply(JSON.parse(body) as Wire) } catch (e) { note('the pretend model broke', { kind: (e as Error).message }); s.statusCode = 500; s.end('{}'); return }
    const message = 'text' in said ? { content: said.text } : { content: null, tool_calls: [{ id: `c${count.asked}`, function: { name: said.call, arguments: JSON.stringify(said.args) } }] }
    setTimeout(() => s.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message }], usage: { prompt_tokens: 10, completion_tokens: 5 } })), 200 + Math.random() * 2500)
  })
})

interface Hand { no: number; p: ChildProcess | null; stopped: boolean }
const hands: Hand[] = [1, 2].map((no) => ({ no, p: null, stopped: false }))
/** In kilobytes, from the system itself. */
const memory = (pid: number | undefined): number | null => { try { return Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1] ?? NaN) || null } catch { return null } }

async function main(): Promise<void> {
  const t = await freshDatabase({ withForge: true })
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const { PATH, LD_LIBRARY_PATH } = process.env
  const env = {
    PATH, LD_LIBRARY_PATH, NODE_ENV: 'production', DATABASE_URL: t.url, DIRECT_URL: t.url, JWT_SECRET: 'x'.repeat(40), COWORKERS_ORG_IDS: 'firm-a', COWORKERS_FORGE_HOSTS: 'forge.test',
    COWORKERS_TICKET_KEY: `k1:${randomBytes(32).toString('base64')}`, COWORKERS_COMMAND_PRIVATE_KEY: pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    COWORKERS_SEARCH_URL: base, COWORKERS_AT_ONCE: '3', COWORKERS_BOOK_DIR: mkdtempSync(path.join(tmpdir(), 'book-')),
  }
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now())`)
  for (const p of PEOPLE) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,'firm-a',$1,$1 || '@forge.test','x','EMPLOYEE'::"Role",false,now())`, p)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','pretend','Pretend','q',$1,true,60000,4000,0,0,'{tools}',true)`, `${base}/v1`)

  const start = (h: Hand): void => {
    const p = spawn(process.execPath, ['--import', 'tsx', 'coworkers/worker/main.ts'], { env: env as unknown as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'] })
    h.p = p
    for (const s of [p.stdout!, p.stderr!]) s.on('data', (d) => appendFileSync(path.join(out!, `worker-${h.no}.log`), String(d)))
    p.once('exit', (code, sig) => { if (h.p !== p) return; h.p = null; if (!h.stopped) { note('a worker ended by itself', { no: h.no, code, sig }); setTimeout(() => { if (!h.stopped && !h.p) start(h) }, 5000) } })
  }
  const kill = async (h: Hand, how: NodeJS.Signals, downMs: number): Promise<void> => {
    if (h.stopped) return
    h.stopped = true
    const p = h.p
    note('a worker is stopped on purpose', { no: h.no, how, downMinutes: Math.round(downMs / MIN) })
    if (p) { const gone = new Promise((r) => p.once('exit', r)); p.kill(how); await Promise.race([gone, wait(2 * MIN)]); if (p.exitCode === null && p.signalCode === null) { note('it did not stop in two minutes', { no: h.no }); p.kill('SIGKILL') } }
    await wait(downMs)
    h.stopped = false
    if (Date.now() < end) start(h)
  }
  hands.forEach(start)

  // Repeating jobs: one is due every hour, all round the clock. A short trial has them in the next minutes.
  const book = new Schedules({ db: t.db })
  const clock = (d: Date): string => new Date(d.getTime() + 330 * MIN).toISOString().slice(11, 16)
  const turns = pace === 1 ? Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, '0')}:30`) : Array.from({ length: 6 }, (_, i) => clock(new Date(began + (2 + i) * MIN)))
  for (const [i, time] of turns.entries()) {
    const made = await book.create({ orgId: 'firm-a', userId: PEOPLE[i % PEOPLE.length]! }, { kind: 'job', goal: `MARK-${900_000 + i} repeating`, coworkerId: 'w01', modelId: 'pretend', projectId: null, rule: { every: 'day', time }, needsComputer: false })
    if (!made.ok) throw new Error(`a repeating job was not taken: ${made.why}`)
  }

  let no = 0
  const desk = new Desk({ db: t.db })
  const last = { kill: began, dark: began, lines: began, look: 0 }
  let turn = 0
  note('begins', { hours })
  while (Date.now() < end) {
    const now = Date.now()
    try {
      if (now < end - 10 * MIN * pace) {
        no += 1
        const r = await desk.start({ orgId: 'firm-a', userId: PEOPLE[no % PEOPLE.length]! }, { goal: `MARK-${no} please`, coworkerId: 'w01', modelId: 'pretend' })
        if (!r.ok) note('a job was not taken', { why: r.why })
      }
      if (now - last.kill > 3 * HOUR * pace && now < end - 40 * MIN * pace) { last.kill = now; turn += 1; void kill(hands[turn % 2]!, turn % 4 === 0 ? 'SIGTERM' : 'SIGKILL', 10_000) }
      if (now - last.dark > 9 * HOUR * pace && now < end - 2 * HOUR * pace) { last.dark = now; last.kill = now; for (const h of hands) void kill(h, 'SIGKILL', 80 * MIN * pace) } // longer than an hour: a turn is missed
      if (now - last.lines > 5 * HOUR * pace) { last.lines = now; note('all lines of the workers to the database are cut'); await t.q(`SELECT count(pg_terminate_backend(pid))::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`) }
      if (now - last.look > 5 * MIN * pace) {
        last.look = now
        const [s] = await t.q<Record<string, number>>(`SELECT (SELECT count(*)::int FROM "CoworkerJob") AS jobs, (SELECT count(*)::int FROM "CoworkerJob" WHERE "status" = 'done') AS done, (SELECT count(*)::int FROM "CoworkerJob" WHERE "status" IN ('failed','stopped')) AS failed,
          (SELECT coalesce(max(extract(epoch FROM now() - "createdAt")),0)::int FROM "CoworkerJob" WHERE "status" NOT IN ('done','failed','stopped')) AS oldest, (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS lines, (pg_database_size(current_database())/1048576)::int AS megabytes`)
        appendFileSync(path.join(out!, 'looks.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...s, memory: hands.map((h) => memory(h.p?.pid)), ...count })}\n`)
      }
    } catch (e) { note('the test itself had a fault', { kind: (e as Error).message.slice(0, 200) }) }
    await wait(Math.max(4000, 3 * MIN * pace))
  }
  // What is still open gets a quarter of an hour.
  const open = async (): Promise<number> => (await t.q<{ n: number }>(`SELECT count(*)::int AS n FROM "CoworkerJob" WHERE "status" NOT IN ('done','failed','stopped')`))[0]!.n
  for (const late = Date.now() + 15 * MIN; (await open()) > 0 && Date.now() < late;) await wait(5000)
  const jobs = await t.q<{ id: string; goal: string; status: string; why: string | null; answer: string | null; files: number; scheduleId: string | null }>(`SELECT j."id", j."goal", j."status", j."statusReason" AS why, j."answer", j."scheduleId", (SELECT count(*)::int FROM "CoworkerFile" f WHERE f."jobId" = j."id") AS files FROM "CoworkerJob" j WHERE j."parentJobId" IS NULL`)
  const right = (j: (typeof jobs)[number]): boolean => { const m = Number(/MARK-(\d+)/.exec(j.goal)?.[1]); return j.status === 'done' && !!j.answer?.includes(`the sum is ${m * 3 + 7}. The note is ready.`) }
  const twice = await t.q<{ n: number }>(`SELECT count(*)::int AS n FROM (SELECT 1 FROM "CoworkerJob" WHERE "scheduleId" IS NOT NULL GROUP BY "scheduleId","dueAt" HAVING count(*) FILTER (WHERE "outcome" IS DISTINCT FROM 'tried-again') > 1) x`)
  const turnsDone = await t.q(`SELECT s."goal", s."nextAt", (SELECT count(*)::int FROM "CoworkerJob" j WHERE j."scheduleId" = s."id") AS runs FROM "CoworkerSchedule" s ORDER BY 1`)
  const result = {
    hours, jobs: jobs.length, right: jobs.filter(right).length, open: jobs.filter((j) => !['done', 'failed', 'stopped'].includes(j.status)).length,
    wrong: jobs.filter((j) => !right(j)).map((j) => ({ goal: j.goal, status: j.status, why: j.why, answer: j.answer?.slice(0, 200) })).slice(0, 40),
    notOneFile: jobs.filter((j) => right(j) && j.files !== 1).map((j) => [j.goal, j.files]).slice(0, 40), repeatingTwice: twice[0]!.n, repeating: turnsDone, pretend: count,
  }
  writeFileSync(path.join(out!, 'result.json'), JSON.stringify(result, null, 1))
  note('ended', { jobs: result.jobs, right: result.right })
  for (const h of hands) { h.stopped = true; h.p?.kill('SIGTERM') }
  await wait(5000)
  for (const h of hands) h.p?.kill('SIGKILL')
  web.closeAllConnections()
  web.close()
  await t.close()
}
main().then(() => process.exit(0), (e: unknown) => { note('the test broke', { kind: String((e as Error).stack ?? e).slice(0, 1500) }); for (const h of hands) h.p?.kill('SIGKILL'); process.exit(1) })

// What must stand in the firm's database before a question of real-ask.lab.ts is asked. Everything here is made up, except
// the public paper and the public tool server that the caller names.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import type { CoworkerDb } from '../../lib/coworkers/db'
import { splitDocument } from '../../lib/coworkers/library-split'
import { fingerprint, Plugins } from '../../lib/coworkers/plugins'
import { makeReminder } from '../../lib/coworkers/reminders'
import { Schedules } from '../../lib/coworkers/schedules'

type Who = { orgId: string; userId: string }
/** `text`: a file with the words of a paper, a mark `[page n]` before each page. `tool`: the address of an open tool server. */
export type Scene = { scene: 'deadline' } | { scene: 'paper'; text: string; name: string; goal: string } | { scene: 'tool'; address: string; name: string; goal: string }
export interface World { db: CoworkerDb; q: <T>(sql: string, ...values: unknown[]) => Promise<T[]>; who: Who }

const inDays = (n: number): string => new Date(Date.now() + n * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10)
const wait = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms) })

/** The job that began by itself, or null when there is still a goal to ask. */
export async function setScene(w: World, s: Scene): Promise<{ jobId: string } | null> {
  if (s.scene === 'deadline') return deadline(w)
  if (s.scene === 'paper') await paper(w, s)
  else await tool(w, s)
  return null
}

async function deadline({ db, q, who }: World): Promise<{ jobId: string }> {
  const project = randomUUID()
  await q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","deadline","isActive","updatedAt") VALUES ($1,$2,'Riverside School','ACTIVE','HIGH',$3,$4::timestamptz,true,now())`, project, who.orgId, who.userId, inDays(2))
  await q(`INSERT INTO "ProjectMember" ("id","organizationId","projectId","userId") VALUES ($1,$2,$3,$4)`, randomUUID(), who.orgId, project, who.userId)
  for (const [title, status] of [['Turnover certificate from the accountant', 'DONE'], ['Signed drawings A1 to A6', 'DONE'], ['Earnest money receipt', 'TODO'], ['Two completion certificates of similar work', 'TODO']]) {
    await q(`INSERT INTO "Task" ("id","organizationId","title","status","priority","assigneeId","projectId","dueDate","isActive","updatedAt") VALUES ($1,$2,$3,$4::"TaskStatus",'HIGH',$5,$6,$7::timestamptz,true,now())`, randomUUID(), who.orgId, title, status, who.userId, project, inDays(1))
  }
  const r = await db.tx((x) => makeReminder(x, who, { title: 'Riverside School: hand in the bid', dates: [{ on: inDays(2), time: '15:00', what: 'Hand in the bid for the Riverside School by email to the district office', due: true }] }, new Date()))
  if (!r.ok) throw new Error(r.why)
  const made = await new Schedules({ db }).create(who, { kind: 'deadlines', goal: '', coworkerId: 'w06', modelId: null, projectId: null, rule: { every: 'day', time: '09:00' }, needsComputer: false })
  if (!made.ok) throw new Error(made.why)
  await q(`UPDATE "CoworkerSchedule" SET "nextAt" = now() - interval '1 second' WHERE "id" = $1`, made.id)
  for (let i = 0; i < 60; i++) {
    const [job] = await q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "scheduleId" = $1`, made.id)
    if (job) return { jobId: job.id }
    await wait(5000)
  }
  throw new Error('no job began for the deadline')
}

/** As after "yes, use it", but without its short rules: only the exact pages can answer. */
async function paper({ q, who }: World, s: { text: string; name: string }): Promise<void> {
  if ((await q(`SELECT 1 FROM "CoworkerBook" WHERE "name" = $1`, s.name)).length > 0) return
  const split = splitDocument(readFileSync(s.text, 'utf8'))
  if (typeof split === 'string') throw new Error(split)
  const id = randomUUID()
  await q(`INSERT INTO "CoworkerBook" ("id","organizationId","userId","scope","name","useWhen","fileName","fileId","coworkerId","modelId","at","state","pages") VALUES ($1,$2,$3,'firm',$4,'Questions on fire safety',$5,'none','w01','dgx',now(),'in-use',$6::int)`, id, who.orgId, who.userId, s.name, path.basename(s.text), split.pages)
  for (const [i, p] of split.parts.entries()) {
    await q(`INSERT INTO "CoworkerBookPart" ("bookId","no","chapter","piece","pieces","from","to","text","state","about") VALUES ($1,$2::int,$3,$4::int,$5::int,$6::int,$7::int,$8,'done','')`, id, i + 1, p.chapter, p.piece, p.pieces, p.from, p.to, p.text)
  }
}

/** An admin adds the server, waits until Forge has read its list, and lets coworkers look with all of it. */
async function tool({ db, q, who }: World, s: { address: string; name: string }): Promise<void> {
  const boss = { orgId: who.orgId, userId: 'boss' }
  await q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ('boss',$1,'Boss','boss@forge.test','x','ADMIN'::"Role",false,now()) ON CONFLICT DO NOTHING`, who.orgId)
  const plugins = new Plugins({ db })
  const made = await plugins.add(boss, { kind: 'mcp', name: s.name, address: s.address, secret: null, secretHeader: 'authorization', settings: {}, actions: [] })
  if (!made.ok) throw new Error(made.why)
  for (let i = 0; i < 60; i++) {
    const seen = (await plugins.list(boss)).find((p) => p.id === made.id)?.seen
    if (seen) {
      const r = await plugins.review(boss, made.id, { fingerprint: fingerprint(seen), choices: seen.map((a) => ({ name: a.name, risk: 'R', on: true })) })
      if (!r.ok) throw new Error(r.why)
      return
    }
    await wait(5000)
  }
  throw new Error('the list of the server was never read')
}

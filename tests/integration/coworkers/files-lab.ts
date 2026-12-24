// For tests of file tools: a real Postgres, the real gate and the real document box. No model.
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import path from 'node:path'

import { Desk } from '../../../lib/coworkers/desk'
import { upload } from '../../../lib/coworkers/files'
import { Gate } from '../../../lib/coworkers/gate'
import { Office } from '../../../lib/coworkers/office'
import { mayUse } from '../../../lib/coworkers/people'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { ToolRegistry, type ToolDef } from '../../../lib/coworkers/tools'
import type { CoworkerDb } from '../../../lib/coworkers/db'
import { freshDatabase, keys, oddResult } from './harness'

export const asha = { orgId: 'firm-a', userId: 'asha' }
export const zoya = { orgId: 'firm-b', userId: 'asha' } // the same user id in another firm, on purpose
type Who = typeof asha
const root = process.cwd()
export const realOffice = (): Office => new Office({ box: path.join(root, 'coworkers/office/box.mjs'), readable: ['coworkers/office', 'node_modules', 'lib/fonts'].flatMap((p) => [path.join(root, p, '*'), path.join(realpathSync(path.join(root, p)), '*')]) })

export async function filesLab(tools: (db: CoworkerDb, office: Office) => ToolDef[]) {
  const t = await freshDatabase({ withForge: true })
  const office = realOffice()
  const desk = new Desk({ db: t.db })
  const registry = new ToolRegistry(tools(t.db, office))
  const gate = new Gate({ oddResult, db: t.db, tools: registry, keys, mayUse, stillHere: async () => true })
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','q','q','http://x',true,1000000,4000,0,0,'{tools}',true)`)
  let n = 0
  const put = async (who: Who, name: string, bytes: string | Uint8Array): Promise<string> => {
    const r = await upload(t.db, who, name, Buffer.from(bytes as string))
    assert.ok(r.ok, JSON.stringify(r))
    return r.file.id
  }
  /** A job that is at work with these files. */
  const begin = async (who: Who, files: string[], goal = 'do it'): Promise<string> => {
    const r = await desk.start(who, { goal, coworkerId: 'w05', modelId: 'qwen', files })
    assert.ok(r.ok, JSON.stringify(r))
    await t.q(`UPDATE "CoworkerJob" SET "status" = 'working' WHERE "id" = $1`, r.id)
    return r.id
  }
  const act = (who: Who, jobId: string, what: string, args: unknown, requestKey = `k${n++}`) => {
    const [tool, action] = what.split('.') as [string, string]
    return gate.request({ ticket: issueTicket({ ...who, projectId: null, coworkerId: 'w05', jobId }, 'gate', keys, Date.now()), requestKey, tool, action, args })
  }
  const done = async <R = Record<string, unknown>>(who: Who, jobId: string, what: string, args: unknown, key?: string): Promise<R> => {
    const a = await act(who, jobId, what, args, key)
    assert.equal(a.status, 'done', `${what}: ${JSON.stringify(a)}`)
    return (a as { result: unknown }).result as R
  }
  const failed = async (who: Who, jobId: string, what: string, args: unknown): Promise<string> => {
    const a = await act(who, jobId, what, args)
    assert.notEqual(a.status, 'done', `${what} should not work: ${JSON.stringify(a)}`)
    return JSON.stringify(a)
  }
  /** The bytes of a file of the job, by its number: "f2". */
  const bytesOf = async (jobId: string, no: string): Promise<Buffer> => {
    const [r] = await t.q<{ bytes: Buffer }>(`SELECT "bytes" FROM "CoworkerFile" WHERE "jobId" = $1 AND "no" = $2::int`, jobId, Number(no.slice(1)))
    return Buffer.from(r!.bytes)
  }
  return { t, desk, gate, registry, office, put, begin, act, done, failed, bytesOf }
}
export type FilesLab = Awaited<ReturnType<typeof filesLab>>

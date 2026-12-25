// Everything between a coworker's wish and the pretend Microsoft: the real gate, approvals, tables and sign-in.
import { issueTicket, type TicketSubject } from '../../../lib/coworkers/ticket'
import { Approvals } from '../../../lib/coworkers/approvals'
import { Gate } from '../../../lib/coworkers/gate'
import { Graph } from '../../../lib/coworkers/graph'
import { MicrosoftKeys } from '../../../lib/coworkers/microsoft-keys'
import type { MicrosoftPart } from '../../../lib/coworkers/microsoft-parts'
import { MicrosoftSignIns } from '../../../lib/coworkers/microsoft-signin'
import { type ToolDef, ToolRegistry } from '../../../lib/coworkers/tools'
import { askUndo } from '../../../lib/coworkers/undo'
import { fakeVerify, freshDatabase, keys as ticketKeys, oddResult, type TestDb } from './harness'
import { CLIENT, FORGE, LOCK, PretendMicrosoft } from './microsoft-world'

export interface Row { id: string; status: string; reason: string | null; needsStepUp: boolean; result: unknown; summary: string; proof: string | null; wayBack: { args: unknown } | null; hash: string; risk: string; args: unknown }
export type Name = 'asha' | 'ravi' | 'zoya'
const FIRM: Readonly<Record<Name, string>> = { asha: 'firm-a', ravi: 'firm-a', zoya: 'firm-b' }

export async function microsoftGate() {
  const t: TestDb = await freshDatabase({ withForge: true })
  /** Tuesday 12 January 2027, 9:00 in India. */
  const clock = { ms: Date.parse('2027-01-12T03:30:00Z') }
  const now = (): number => clock.ms
  for (const f of ['firm-a', 'firm-b']) await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ($1,$1,$1,now())`, f)
  for (const [id, role] of [['asha', 'EMPLOYEE'], ['ravi', 'EMPLOYEE'], ['boss', 'ADMIN'], ['zoya', 'ADMIN']] as const) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x',$4::"Role",false,now())`, id, id === 'zoya' ? 'firm-b' : 'firm-a', `${id}@studio.example`, role)
  const ms = new PretendMicrosoft(now)
  const page = new MicrosoftSignIns({ db: t.db, clientId: CLIENT.clientId, hasSecret: true, lockSecret: LOCK, now })
  const keys = new MicrosoftKeys({ db: t.db, fetcher: ms.fetcher, ...CLIENT, lockSecret: LOCK, now, pauseMs: 5 })
  const waited: number[] = []
  const graph = new Graph({ fetcher: ms.fetcher, keys, sleep: async (n) => { waited.push(n) } })
  const approvals = new Approvals({ db: t.db, verifyAssertion: fakeVerify, now })
  let gate: Gate
  let n = 0
  const signIn = async (who: Name, parts: MicrosoftPart[], account = `${who}@studio.example`): Promise<void> => {
    const w = { orgId: FIRM[who], userId: who }
    await page.setFirm({ orgId: w.orgId, userId: who === 'zoya' ? 'zoya' : 'boss' }, true)
    const b = await page.begin(w, parts, FORGE)
    if (!b.ok) throw new Error(b.why)
    await page.cameBack(w, ms.approve(b.address!, account))
    await keys.runOne()
  }
  const row = async (id: string): Promise<Row> => (await t.q<Row>(`SELECT * FROM "CoworkerAction" WHERE "id" = $1`, id))[0]!
  const job = async (who: Name = 'asha', goal = 'Do it with ravi@build.example'): Promise<TicketSubject> => {
    const s = { orgId: FIRM[who], userId: who, projectId: null, coworkerId: 'w08', jobId: `ms-${++n}` } as unknown as TicketSubject
    await t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","maxSteps","createdAt","updatedAt","deadlineAt") VALUES ($1,$2,$3,'w08',$4,'working',60,$5::timestamptz,$5::timestamptz,$6::timestamptz)`, s.jobId, s.orgId, who, goal, new Date(now()).toISOString(), new Date(now() + 9 * 86_400_000).toISOString())
    return s
  }
  /** A wish. Reading comes back done; a change waits for a yes. */
  const wish = async (what: string, args: unknown, s?: TicketSubject): Promise<Row> => {
    const [tool, action] = what.split('.') as [string, string]
    const a = await gate.request({ ticket: issueTicket(s ?? await job(), 'gate', ticketKeys, now()), tool, action, args, requestKey: `k${++n}` })
    if (!a.actionId) throw new Error(JSON.stringify(a))
    return row(a.actionId)
  }
  const yes = async (id: string, who: Name = 'asha'): Promise<Row> => {
    const shown = [{ id, hash: (await row(id)).hash }]
    const step = await approvals.beginStepUp(FIRM[who], who, shown)
    await approvals.approve(FIRM[who], who, shown, { stepUpId: step.stepUpId, assertion: `signed:${who}:${step.challenge}` })
    await gate.executeApproved(FIRM[who], id)
    return row(id)
  }
  return {
    t, ms, page, keys, graph, clock, now, waited, signIn, row, job, wish, yes, approvals,
    get gate() { return gate },
    use(tools: ToolDef[]) { gate = new Gate({ oddResult, db: t.db, tools: new ToolRegistry(tools), keys: ticketKeys, now, stillHere: async () => true }) },
    /** Everything that is kept with the card, as one text. */
    card: async (id: string): Promise<string> => JSON.stringify(await row(id), (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v)),
    /** Asked for and said yes to. */
    did: async (what: string, args: unknown, s?: TicketSubject): Promise<Row> => yes((await wish(what, args, s)).id),
    undo: async (id: string, who: Name = 'asha'): Promise<Row> => { const u = await askUndo(t.db, { orgId: FIRM[who], userId: who }, id, new Date(now() + 60_000)); if (!u.ok) throw new Error(u.why); return row(u.id) },
    /** Looks again at a step nobody is sure of, as the worker does. */
    look: async (id: string): Promise<Row> => { for (let i = 0; i < 4 && (await row(id)).status === 'unsure'; i++) { clock.ms += 700_000; await gate.lookAgain() } return row(id) },
  }
}
export type MicrosoftGate = Awaited<ReturnType<typeof microsoftGate>>

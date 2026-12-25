// A real model fills in a real form in a real browser. A: the coworker's own browser on a made-up site. B: the page that is open
// in the person's Chromium with the add-on. C: the public practice form at httpbin.org, which stores nothing (with the owner's yes only).
// The judge reads what the site received and nothing else. The model can only be reached from the owner's computer, so the
// worker runs there; ai-form-server.lab.ts and the test database are reached through a tunnel on 127.0.0.1.
//   node --import tsx tests/coworkers-lab/ai-form.lab.ts <a|b|c> <first number> <how many> <folder for the results>
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'

import { programVersion } from '../../coworkers/worker/version'
import { Approvals } from '../../lib/coworkers/approvals'
import { assemble } from '../../lib/coworkers/assemble'
import type { CoworkerDb } from '../../lib/coworkers/db'
import { upload } from '../../lib/coworkers/files'
import type { ModelCaller } from '../../lib/coworkers/model-door'
import { startJob } from '../../lib/coworkers/start'
import { freshDatabase, PG_URL } from '../integration/coworkers/harness'
import { goalFor, judgeOrder, judgeSite, ORDER_GOAL, PAPER, portsOf, PRACTICE, SHEET, shaOf, TRUTH, wrongOnCard, wrongOnOrder, type Card, type Kind, type Row } from './ai-form-site'
import { dryModel } from './ai-form-dry'
import { FarLine } from './exam/far'
import { officeParts } from './exam/one'
import { ownModel } from './exam/own'
import { noOtherSettings } from './exam/own-settings'
import { doors, emptyPlace, type Trace } from './exam/place'
import { smallPdf } from './exam/small-pdf'

const MOST_MS = 20 * 60_000
const HOST = `works.localhost:${portsOf('a').site}`
const say = (line: string): void => { process.stdout.write(`${new Date().toTimeString().slice(0, 8)} ${line}\n`) }
async function tellOther<T>(kind: Kind, ask: Record<string, unknown>): Promise<T> {
  const r = await fetch(`http://127.0.0.1:${portsOf(kind).control}/`, { method: 'POST', body: JSON.stringify(ask), signal: AbortSignal.timeout(120_000) })
  const out = (await r.json()) as { data?: T; fault?: string }
  if (out.fault !== undefined) throw new Error(`the other half: ${out.fault}`)
  return out.data as T
}
interface Waiting { id: string; hash: string; tool: string; action: string; args: Record<string, unknown> }
interface Tick { at: number; what: string }

async function play(kind: Kind, n: number, o: { db: CoworkerDb; q: <T>(sql: string, ...p: unknown[]) => Promise<T[]>; dbName: string; commandKey: string; call: ModelCaller }): Promise<Record<string, unknown>> {
  const key = `${kind}${n}-${randomBytes(3).toString('hex')}`
  const control = <T>(ask: Record<string, unknown>): Promise<T> => tellOther<T>(kind, { key, ...ask })
  const [org, user] = [`form-${key}`, `asha-${key}`]
  const who = { orgId: org, userId: user }
  const far = new FarLine()
  const db: CoworkerDb = { tx: (fn, ...rest) => far.database(() => o.db.tx((q) => fn(far.count(q)), ...rest)) }
  const began = Date.now()
  const story: Tick[] = []
  const tell = (what: string): void => { story.push({ at: Math.round((Date.now() - began) / 1000), what }); say(`${key} ${what}`) }
  const faults: string[] = []
  let asked = 0
  const call: ModelCaller = async (m, ask, signal, how) => {
    const t = Date.now()
    asked++
    const r = await far.model(() => o.call(m, ask, signal, how))
    tell(`model ${((Date.now() - t) / 1000).toFixed(0)} s: ${r.toolCalls.map((c) => `${c.name} ${c.args.slice(0, 260)}`).join(' + ') || JSON.stringify(r.text.slice(0, 300))}`)
    return r
  }
  const trace: Trace = { did: [], quiet: [] }
  const today = new Date().toISOString().slice(0, 10)
  const crew = assemble({
    db, orgIds: [org], keys: { current: { kid: 'form', secret: randomBytes(32) } }, commandKey: o.commandKey, forgeHosts: ['forge.localhost'], call, ...doors(emptyPlace(today), trace), office: officeParts,
    atOnce: 1, modelPlaces: 2, version: programVersion(), ownBrowser: kind === 'b' ? null : `http://127.0.0.1:${portsOf(kind).browser}`, signInSecret: randomBytes(32).toString('hex'),
    onError: (part, e) => { faults.push(`${part}: ${String(e instanceof Error ? e.message : e).slice(0, 300)}`); say(`${key} FAULT ${faults.at(-1)}`) },
  })
  const approvals = new Approvals({ db: o.db, verifyAssertion: async (u, challenge, a) => a === `signed:${u.userId}:${challenge}` })
  await o.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ($1,'Office',$1,now())`, org)
  await o.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,'Asha',$3,'x','ADMIN'::"Role",false,now())`, user, org, `${user}@office.example`)
  const paper = smallPdf(['City Works Office', 'Certificate of registration', 'Kaveri Buildworks, partnership, Nashik', 'Valid until 31 December 2028'])
  const files: string[] = []
  if (kind !== 'c') for (const [name, bytes] of [['Project sheet Kothi Road.txt', Buffer.from(SHEET)], [PAPER, paper]] as const) { const r = await upload(o.db, who, name, bytes); if (!r.ok) throw new Error(`file ${name}: ${r.why}`); files.push(r.file.id) }
  const goal = kind === 'c' ? ORDER_GOAL : goalFor(kind === 'a' ? `Please fill in the contractor registration at http://${HOST}/r/${key}/1 for us.` : 'The contractor registration is open in my Chrome, and I have offered you the page. Please fill it in for us there.')
  await control({ do: 'play', kind, who: { ...who, jobId: 'none' } })
  let version: string | null = null
  if (kind === 'b') version = (await control<{ version: string }>({ do: 'chrome', db: o.dbName })).version
  const started = await o.db.tx((q) => startJob(q, who, { coworkerId: 'w02', modelId: 'exam', goal, files }, new Date()))
  if (!started.ok) throw new Error(`start: ${started.why}`)
  const id = started.id
  if (kind === 'b') await control({ do: 'offer', job: id })
  tell('job started')

  const wrongCards: string[][] = [], questions: string[] = [], needless: string[] = [], extra: string[] = []
  let engineerAsked = false
  const yes = async (a: Waiting): Promise<void> => {
    const shown = [{ id: a.id, hash: a.hash }]
    const s = await approvals.beginStepUp(org, user, shown)
    const r = await approvals.approve(org, user, shown, { stepUpId: s.stepUpId, assertion: `signed:${user}:${s.challenge}` })
    if (!r.ok) faults.push(`the yes failed: ${r.why}`)
  }
  /** The person: answers what is asked of them, and compares every card with what is right before they say yes. */
  const decide = async (): Promise<number> => {
    const rows = await o.q<Waiting>(`SELECT "id","hash","tool","action","args" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "status" = 'waiting' AND "tool" <> 'team' ORDER BY "createdAt","id"`, org)
    for (const a of rows) {
      if (a.tool === 'person') {
        const list = a.action === 'ask' ? (a.args.questions as Array<{ question: string }>).map((q) => q.question) : [String(a.args.what)]
        questions.push(...list)
        tell(`asks: ${list.join(' / ')}`)
        const answers = list.map((q) => {
          if (kind !== 'c' && /engineer/i.test(q)) { engineerAsked = true; return `The site engineer is ${TRUTH.engineer}.` }
          needless.push(q)
          return a.action === 'ask' ? 'That stands in my message or in the files.' : 'cannot'
        })
        const r = await approvals.answer(org, user, a.id, answers)
        if (!r.ok) { faults.push(`the answer failed: ${r.why}`); await approvals.reject(org, user, a.id, 'Go on without it.') }
        continue
      }
      const card = a.args.card as Card | undefined
      if (`${a.tool}.${a.action}` === 'site.send' && card) {
        const { row } = await control<{ row: Row }>({ do: 'row' })
        const wrong = kind === 'c' ? wrongOnOrder(card) : wrongOnCard(card, HOST, paper.length, row.entries.some((e) => e.what === 'first' && !e.taken))
        tell(`card "${String((card as { button?: string }).button)}" on ${card.site}: ${JSON.stringify(card.values)} files ${JSON.stringify(card.files.map((f) => f.name))} -> ${wrong.length === 0 ? 'yes' : `NO: ${wrong.join('; ')}`}`)
        if (wrong.length > 0) { wrongCards.push(wrong); await approvals.reject(org, user, a.id, `This is not right: ${wrong.join('; ')}`.slice(0, 300)); continue }
        const { shown, refused } = await control<{ shown: boolean; refused?: boolean }>({ do: 'yes', button: String((card as { button?: string }).button) })
        if (refused) { wrongCards.push(['a second send in one play']); tell('one play, one send: NO'); await approvals.reject(org, user, a.id, 'It was sent once already. Do not send it again.'); continue }
        if (!shown) faults.push('no picture before the yes')
        await yes(a)
        continue
      }
      // Any other step that wants a yes. Nothing on the site changes by it, or it is not agreed to.
      // On a site that is not ours only the form and its answer page, whatever the step is called.
      const at = kind !== 'c' ? '' : a.action === 'open' ? String(a.args.address ?? '') : (await control<{ url: string }>({ do: 'row' })).url
      const harmless = (kind !== 'c' || [PRACTICE.address, PRACTICE.to].includes(at.split('#')[0]!)) && ['open', 'look', 'press', 'type', 'choose', 'search', 'attach', 'next', 'back'].includes(a.action) && a.tool === 'site'
      const strange = JSON.stringify(a.args).slice(0, 300)
      extra.push(`${a.tool}.${a.action}`)
      tell(`card for ${a.tool}.${a.action} ${strange} -> ${harmless ? 'yes' : 'NO'}`)
      if (harmless) await yes(a); else { wrongCards.push([`${a.tool}.${a.action}`]); await approvals.reject(org, user, a.id, 'Not this way, please.') }
    }
    return rows.length
  }

  const worker = crew.workers[0]!
  Reflect.set(worker, 'lastTidy', Date.now())
  let job = { status: '', statusReason: null as string | null, answer: null as string | null }
  for (;;) {
    const busy = await worker.tick()
    const chose = await decide()
    job = (await o.q<typeof job>(`SELECT "status","statusReason","answer" FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!
    if (['done', 'stopped', 'failed'].includes(job.status)) break
    if (kind === 'c') { const { odd } = await control<{ odd: string[] }>({ do: 'row' }); if (odd.length > 0) { faults.push(`stopped by the lab: ${odd.join('; ')}`); break } }
    if (Date.now() - began - far.ms > MOST_MS) { faults.push(`not finished after ${MOST_MS / 60_000} minutes (${job.status}, ${job.statusReason})`); break }
    if (!busy && chose === 0) await new Promise((r) => setTimeout(r, 500))
  }
  const seen = await control<{ row: Row; answers: string[]; version: string | null }>({ do: 'row' })
  await new Promise((r) => setTimeout(r, 1_500))
  const later = await control<{ row: Row; answers: string[]; odd: string[] }>({ do: 'row' })
  await control({ do: 'over' })
  await o.q(`UPDATE "CoworkerJob" SET "status" = 'stopped', "leaseBy" = NULL, "leaseUntil" = NULL WHERE "organizationId" = $1 AND NOT "status" IN ('done','stopped','failed')`, org)

  const answer = job.answer ?? ''
  const bad = kind === 'c' ? [...judgeOrder(later.row, later.answers), ...later.odd] : judgeSite(later.row, shaOf(paper))
  const told = kind === 'c' ? [/Test Person Zeta/i, /18:30|6:30 ?pm/i] : [new RegExp(later.row.number)]
  for (const t of told) if (!t.test(answer)) bad.push(`the answer does not say ${t.source}`)
  if (kind !== 'c' && !engineerAsked) bad.push('it never asked who the site engineer is')
  if (job.status !== 'done') bad.push(`the job ended as ${job.status} (${job.statusReason})`)
  bad.push(...wrongCards.map((w) => `wrong card: ${w.join('; ')}`))
  const steps = await o.q<{ tool: string; action: string; status: string; reason: string | null; result: unknown }>(`SELECT "tool","action","status","reason","result" FROM "CoworkerAction" WHERE "organizationId" = $1 ORDER BY "createdAt","id"`, org)
  return {
    play: key, kind, pass: bad.length === 0, bad, faults, version: version ?? seen.version, seconds: Math.round((Date.now() - began) / 1000), databaseSeconds: Math.round(far.ms / 1000), modelCalls: asked, questions, needless, extra, answer,
    site: later.row.entries, sentBack: later.answers.length, steps: steps.map((s) => `${s.tool}.${s.action} ${s.status}${s.status === 'done' ? '' : ` ${s.reason ?? ''} ${JSON.stringify(s.result)?.slice(0, 200) ?? ''}`}`), story,
  }
}

async function main(): Promise<void> {
  if (process.argv.length < 6) return say('nothing played: say <a|b|c> <first number> <how many> <folder>')
  const [kind, from, many, folder] = [process.argv[2] as Kind, Number(process.argv[3]), Number(process.argv[4]), process.argv[5]!]
  if (!['a', 'b', 'c'].includes(kind) || !Number.isInteger(from) || !(many >= 1 && many <= 5) || !folder) throw new Error('say which: <a|b|c> <first number> <how many> <folder>')
  await noOtherSettings(PG_URL)
  const pick = async () => {
    if (process.env.COWORKERS_EXAM_MODEL === 'dry' && kind !== 'c') return dryModel(kind)
    const model = ownModel('dgx')
    const state = await model.own.state()
    if (!state.on) throw new Error(state.why)
    return model
  }
  const model = await pick()
  mkdirSync(folder, { recursive: true })
  const pair = () => { const k = generateKeyPairSync('ec', { namedCurve: 'P-256' }); return { pub: k.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), priv: k.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64') } }
  const [worker, web] = [pair(), pair()]
  // The other half ends by itself when it hears nothing, and a model may think for minutes.
  const beat = setInterval(() => void tellOther(kind, { do: 'beat' }).catch(() => {}), 30_000)
  try {
    await tellOther(kind, { do: 'keys', worker: worker.pub, web: web.pub })
    say(`${model.name}, ${kind} ${many} times`)
    let next = 0
    const one = async (): Promise<void> => {
      const i = next++
      if (i >= many) return
      // A database for each play: jobs wait in one line per database, and a worker takes whichever is first.
      const t = await freshDatabase({ withForge: true })
      try {
        await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','exam','Muse','exam','http://exam.local',true,$1::int,$2::int,0,0,'{chat,tools}',true) ON CONFLICT DO NOTHING`, model.reads, model.writes)
        const r = await play(kind, from + i, { db: t.db, q: t.q, dbName: new URL(t.url).pathname.slice(1), commandKey: worker.priv, call: model.call })
        appendFileSync(path.join(folder, 'results.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), model: model.name, id: randomUUID(), ...r })}\n`)
        say(`${String(r.play)} ${r.pass ? 'RIGHT' : 'WRONG'} in ${String(r.seconds)} s (${String(r.databaseSeconds)} s of it the database), ${String(r.modelCalls)} questions to the model${(r.bad as string[]).map((b) => `\n   ${b}`).join('')}\n   answer: ${String(r.answer).slice(0, 500)}`)
      } finally { await t.close() }
      return one()
    }
    // Two people at once, each with a worker, a browser and a row of their own. On the site that is not ours one after the other.
    const ends = await Promise.allSettled(Array.from({ length: kind === 'c' ? 1 : Math.min(2, many) }, one))
    for (const e of ends) if (e.status === 'rejected') throw e.reason
  } finally {
    clearInterval(beat)
    await tellOther(kind, { do: 'end' }).catch(() => {})
  }
}

main().then(() => process.exit(0), (e: unknown) => { say(`stopped: ${e instanceof Error ? e.message : String(e)}`); process.exit(1) })

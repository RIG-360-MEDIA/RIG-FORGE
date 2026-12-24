/**
 * Packs a leaving firm's things into zip files, one part at a time, so a crash costs one part at most. A job is a folder
 * with what was asked, the answer, what was done, and every file. The rest are lists that any program can read. What is
 * private to one person, or a key, is not in there, and the read-me says so.
 */
import JSZip from 'jszip'

import type { CoworkerDb, Query } from './db'
import { chainWords } from './job-report'
import { noHidden } from './letters'
import { namesFor } from './mates'
import { firmChain } from './record-cut'
import { OUTCOME_WORDS, outcomeOf, whyWords } from './record-words'
import { here, presentTables, quoted, TABLES, type TableRule } from './tables'
import type { TableRow, Value } from './table-parts'
import type { Tables } from './take-away'

/** What each list holds, in words for the person who opens it. A test keeps this and the list of tables together. */
export const LISTS: Readonly<Record<string, readonly [string, string]>> = {
  CoworkerWord: ['words', 'Words the firm taught the program that writes down speech'], CoworkerModelUse: ['who used which model', 'For whom a model of the list was, and whether it could read work'], CoworkerMoneyAsk: ['asked for more money', 'When someone asked an admin for more money for a job, and the answer'], CoworkerModelChoice: ['usual models', 'Which model the firm uses for what'], CoworkerModelExam: ['tests of models', 'How each model did in its tests'],
  CoworkerModelCall: ['model costs', 'Every time a model was used: when, for which job, how much, what it cost'], CoworkerCaller: ['addresses for other programs', 'Addresses other programs could start jobs with, without their keys'],
  CoworkerSchedule: ['repeating jobs', 'Jobs that started by themselves'], CoworkerNote: ['notes and skills', 'What coworkers knew about projects and the firm, and written ways of working. Private notes are not here'],
  CoworkerPlugin: ['connections', 'Tools and services the firm had added, without their keys'], CoworkerRight: ['what was closed', 'What an admin had closed for people'], CoworkerRule: ['rules for a yes', 'When a senior had to say yes, and what was allowed without asking'],
  CoworkerRegister: ['registers', 'Lists that lived on after a job, with their columns. Private ones are not here'], CoworkerRegisterRow: ['rows of registers', 'What stood in those lists'], CoworkerRegisterChange: ['changes in registers', 'Who changed which row of those lists, and when'],
  CoworkerFirmCheck: ['checks of the firm', 'What finished work was checked for'], CoworkerProgram: ['Windows programs', 'Programs on people’s PCs that coworkers could use'], CoworkerBudget: ['money limits', 'Limits for jobs, people and the firm'], CoworkerModel: ['models', 'Models the firm had added, without their keys'],
  CoworkerProblem: ['problems told to RIG', 'What people sent to RIG about a job'], CoworkerRigAccess: ['times RIG could look', 'When RIG was let into a job, by whom and why'], CoworkerAlertTo: ['who is told', 'Who was told when something was wrong'],
  CoworkerKeep: ['how long things were kept', 'The times the firm chose'], CoworkerHold: ['kept on purpose', 'What was not to be deleted'], CoworkerRecordStart: ['start of the record', 'From where the record is still there'],
  CoworkerRecord: ['record', 'Every line of the record, each chained to the one before'], CoworkerSwitch: ['switches', 'What was turned off'], CoworkerBoard: ['boards', 'Boards of cards'], CoworkerSkill: ['skills', 'Written ways of working'], CoworkerSkillVersion: ['earlier skills', 'Earlier versions of ways of working'],
  CoworkerRegister: ['registers', 'Lists of projects and of the firm that lived on, with their columns. Private ones are not here'], CoworkerRegisterRow: ['rows of registers', 'Every row of those lists, who put it in and who changed it last'], CoworkerRegisterChange: ['changes in registers', 'What each row was before a change'],
}
/** What hangs on a row and has no list of its own. */
const ALSO: Readonly<Record<string, string>> = { CoworkerBoard: `|| jsonb_build_object('cards', (SELECT COALESCE(jsonb_agg(to_jsonb(c) - 'boardId' ORDER BY c."place"), '[]'::jsonb) FROM "CoworkerBoardCard" c WHERE c."boardId" = x."id"))` }
const PART_BYTES = 20 * 1024 * 1024
const ROWS_AT_ONCE = 1000

interface Entry { path: string; data: Buffer | string }
interface Place { stage: 'jobs' | 'lists' | 'read-me' | 'done'; job?: string; file?: string | null; list?: string; row?: string; jobs?: number; files?: number; rows?: number; emptied?: number; /** The last line of the record that is in the files. */ head?: { seq: number; hash: string } }
interface Going { id: string; organizationId: string; place: Place }

export class FirmPacker {
  private readonly now: () => Date
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number; partBytes?: number; rowsAtOnce?: number }) { this.now = () => new Date((cfg.now ?? Date.now)()) }

  /** One part further. */
  async runOne(): Promise<boolean> {
    const [l] = await this.cfg.db.tx((q) => q<Going>(`SELECT "id","organizationId","place" FROM "CoworkerLeaving" WHERE "kind" = 'firm' AND "status" = 'exporting' ORDER BY "askedAt","id" LIMIT 1`))
    if (!l) return false
    const from: Place = { ...l.place, stage: l.place.stage ?? 'jobs' }
    const { entries, place, what } = await this.gather(l.organizationId, from)
    const zip = new JSZip()
    for (const e of entries) zip.file(e.path, e.data, { date: this.now() })
    const bytes = entries.length > 0 ? await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } }) : null
    await this.cfg.db.tx(async (q) => {
      const [open] = await q<{ place: Place }>(`SELECT "place" FROM "CoworkerLeaving" WHERE "id" = $1 AND "status" = 'exporting' FOR UPDATE`, l.id)
      // Called off, or another worker was faster.
      if (!open || JSON.stringify(open.place) !== JSON.stringify(l.place)) return
      if (bytes) await q(
        `INSERT INTO "CoworkerExportPart" ("organizationId","leavingId","no","what","size","sha256","bytes","createdAt") SELECT $1, $2, COALESCE(max("no"), 0) + 1, $3, $4::int, encode(sha256($5::bytea), 'hex'), $5::bytea, $6::timestamptz FROM "CoworkerExportPart" WHERE "organizationId" = $1 AND "leavingId" = $2`,
        l.organizationId, l.id, what, bytes.length, bytes, this.now().toISOString())
      await q(`UPDATE "CoworkerLeaving" SET "place" = $2::jsonb, "status" = $3 WHERE "id" = $1`, l.id, JSON.stringify(place), place.stage === 'done' ? 'ready' : 'exporting')
    })
    return true
  }

  private async gather(orgId: string, from: Place): Promise<{ entries: Entry[]; place: Place; what: string }> {
    const [entries, most]: [Entry[], number] = [[], this.cfg.partBytes ?? PART_BYTES]
    const tables = await this.cfg.db.tx(presentTables)
    const stage = from.stage
    let place = from
    for (let size = 0; size < most && place.stage === stage && stage !== 'done'; ) {
      const step = await this.cfg.db.tx((q) => (stage === 'jobs' ? nextJob(q, orgId, place) : stage === 'lists' ? this.nextList(q, orgId, place, tables) : this.readMe(q, orgId, place, tables)))
      entries.push(...step.entries)
      size += step.entries.reduce((n, e) => n + e.data.length, 0)
      place = step.place
    }
    return { entries: joined(entries), place, what: { jobs: 'Jobs, answers and files', lists: 'Notes, rules, costs and the record', 'read-me': 'Read me first', done: '' }[stage] }
  }

  private async nextList(q: Query, orgId: string, p: Place, tables: Tables): Promise<{ entries: Entry[]; place: Place }> {
    const all = here(tables, (r) => r.files === 'rows')
    const i = p.list === undefined ? 0 : all.findIndex(([n]) => n === p.list)
    const at = all[i]
    if (!at) return { entries: [], place: { ...p, stage: 'read-me', list: undefined, row: undefined } }
    const [name, rule] = at
    // The record still grows a little while it is read, so it is read by its own numbers. The rest stands still.
    const [by, type, zero] = name === 'CoworkerRecord' ? ['x."seq"', 'bigint', '0'] : ['x.ctid', 'tid', '(0,0)']
    const rows = await q<{ at: string; row: Record<string, unknown> }>(`SELECT ${by}::text AS "at", to_jsonb(x) ${without(rule)} ${ALSO[name] ?? ''} AS "row" FROM ${quoted(name)} x WHERE "organizationId" = $1 AND ${rule.only ?? 'true'} AND ${by} > $2::text::${type} ORDER BY ${by} LIMIT ${this.cfg.rowsAtOnce ?? ROWS_AT_ONCE}`, orgId, p.row ?? zero)
    const end = name === 'CoworkerRecord' ? rows.at(-1)?.row : undefined
    const entries = rows.length > 0 ? [{ path: `lists/${LISTS[name]![0]}.jsonl`, data: `${rows.map((r) => JSON.stringify(r.row)).join('\n')}\n` }] : []
    const more: Place = { ...p, rows: (p.rows ?? 0) + rows.length, ...(end ? { head: { seq: Number(end.seq), hash: String(end.hash) } } : {}) }
    if (rows.length > 0) return { entries, place: { ...more, list: name, row: rows.at(-1)!.at } }
    const next = all[i + 1]
    return { entries, place: next ? { ...more, list: next[0], row: undefined } : { ...more, stage: 'read-me', list: undefined, row: undefined } }
  }

  private async readMe(q: Query, orgId: string, p: Place, tables: Tables): Promise<{ entries: Entry[]; place: Place }> {
    const people = await q(`SELECT "id","name","role"::text AS "role" FROM "User" WHERE "organizationId" = $1 ORDER BY "name","id"`, orgId)
    const projects = await q(`SELECT "id","name" FROM "Project" WHERE "organizationId" = $1 ORDER BY "name","id"`, orgId)
    const chain = await firmChain({ tx: (fn) => fn(q) }, orgId)
    const not = new Map<string, number>()
    for (const [, r] of here(tables, (x) => x.files !== 'rows')) { const why = (r.files as { not: string }).not; not.set(why, (not.get(why) ?? 0) + 1) }
    const lists = here(tables, (r) => r.files === 'rows').map(([n]) => `  ${LISTS[n]![0]}.jsonl: ${LISTS[n]![1]}.`)
    const text = [
      'Everything of your company from the coworkers in Forge.', `Packed on ${this.now().toISOString().slice(0, 16).replace('T', ' ')} UTC.`, '',
      'Open all zip files into one folder.', '', `jobs: ${p.jobs ?? 0} jobs, each in its own folder, with ${p.files ?? 0} files. "job.txt" is for reading, "job.json" for a program.`,
      ...((p.emptied ?? 0) > 0 ? [`${p.emptied} files are only named: their time was over and they had been deleted before.`] : []), '', `lists: ${p.rows ?? 0} lines. One line is one thing.`, ...lists, '', 'people.json and projects.json say which number is whom and what.', '', `The record: ${chainWords(chain)}${p.head ? ` The last line in these files is number ${p.head.seq}.` : ''}`, '',
      'Not in here, and deleted with the rest:', ...[...not.keys()].filter((w) => !/stands in the folder|files themselves/.test(w)).map((w) => `  - ${w}`), '', 'Projects, tasks, people and everything else of Forge itself is not part of this and is not deleted by it.', '',
    ].join('\r\n')
    return { entries: [{ path: 'READ ME.txt', data: text }, { path: 'people.json', data: JSON.stringify(people, null, 1) }, { path: 'projects.json', data: JSON.stringify(projects, null, 1) }], place: { ...p, stage: 'done' } }
  }
}

const without = (r: TableRule): string => ((r.hides ?? []).length > 0 ? `- ARRAY[${r.hides!.map((h) => `'${h.replace(/'/g, '')}'`).join(',')}]::text[]` : '')
/** Lines of one list that came in several bites belong into one file. */
const joined = (all: readonly Entry[]): Entry[] => {
  const out = new Map<string, Entry>()
  for (const e of all) { const had = out.get(e.path); out.set(e.path, had && typeof had.data === 'string' && typeof e.data === 'string' ? { path: e.path, data: had.data + e.data } : e) }
  return [...out.values()]
}

/** A name every system can save: no way out of its folder, nothing hidden. */
export const safeName = (s: string): string => [...noHidden(s.normalize('NFC'), ' ').replace(/[\u0000-\u001f<>:"/\\|?*\u007f\u2028\u2029]/g, ' ').replace(/\.{2,}/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, 80).join('').replace(/^\.+/, '').replace(/[. ]+$/, '') || 'without a name'

interface JobDb { id: string; goal: string; title: string | null; answer: string | null; status: string; statusReason: string | null; coworkerId: string; createdAt: Date; updatedAt: Date; person: string | null; project: string | null; stepsGoneAt: Date | null }

/** One job, or one more file of it. */
async function nextJob(q: Query, orgId: string, p: Place): Promise<{ entries: Entry[]; place: Place }> {
  const fresh = p.file === undefined || p.file === null
  const [j] = await q<JobDb>(
    `SELECT j."id", j."goal", j."title", j."answer", j."status", j."statusReason", j."coworkerId", j."createdAt", j."updatedAt", j."stepsGoneAt", (SELECT u."name" FROM "User" u WHERE u."id" = j."userId" AND u."organizationId" = $1) AS "person", (SELECT x."name" FROM "Project" x WHERE x."id" = j."projectId" AND x."organizationId" = $1) AS "project"
     FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."parentJobId" IS NULL AND j."checkId" IS NULL AND j."id" ${fresh ? '>' : '='} $2 ORDER BY j."id" LIMIT 1`, orgId, p.job ?? '')
  if (!j) return { entries: [], place: { ...p, stage: 'lists', job: undefined, file: undefined } }
  const folder = `jobs/${j.createdAt.toISOString().slice(0, 10)} ${safeName(j.title ?? j.goal).slice(0, 60)} ${j.id.slice(0, 8)}`
  const [f] = await q<{ id: string; no: number | null; name: string; source: string; bytes: Uint8Array }>(`SELECT "id","no","name","source","bytes" FROM "CoworkerFile" WHERE "organizationId" = $1 AND "jobId" = $2 AND "id" > $3 AND NOT ("source" = 'computer' AND "type" IN ('png','jpg')) ORDER BY "id" LIMIT 1`, orgId, j.id, fresh ? '' : p.file!)
  const entries: Entry[] = []
  if (fresh) entries.push(...(await jobText(q, orgId, j, folder)), ...(await jobTables(q, orgId, j.id, folder)))
  if (f && f.bytes.length > 0) entries.push({ path: `${folder}/files/${f.no ?? 0} ${safeName(f.name)}`, data: Buffer.from(f.bytes) })
  return { entries, place: { ...p, job: j.id, file: f ? f.id : null, jobs: (p.jobs ?? 0) + (fresh ? 1 : 0), files: (p.files ?? 0) + (f && f.bytes.length > 0 ? 1 : 0), emptied: (p.emptied ?? 0) + (f && f.bytes.length === 0 ? 1 : 0) } }
}

/** Tables a coworker took out of files, as lists that Excel opens. */
async function jobTables(q: Query, orgId: string, jobId: string, folder: string): Promise<Entry[]> {
  const rows = await q<{ no: number; name: string; columns: string[]; rows: TableRow[] }>(`SELECT "no","name","columns","rows" FROM "CoworkerTable" WHERE "organizationId" = $1 AND "jobId" = $2 ORDER BY "no"`, orgId, jobId)
  // Text that begins like a sum is not worked out by Excel when a quote stands before it.
  const cell = (v: Value | undefined): string => `"${(typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v ?? '')).replace(/"/g, '""')}"`
  return rows.map((t) => ({ path: `${folder}/tables/${t.no} ${safeName(t.name)}.csv`, data: `\ufeff${[t.columns, ...t.rows.map((r) => t.columns.map((_, i) => r.cells[i]))].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n` }))
}

async function jobText(q: Query, orgId: string, j: JobDb, folder: string): Promise<Entry[]> {
  const nameOf = await namesFor(q, orgId)
  const steps = await q<{ at: Date; coworkerId: string; summary: string; tool: string; action: string; status: string; reason: string | null; yes: string | null; approvedAt: Date | null }>(
    `WITH RECURSIVE team AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION SELECT c."id" FROM "CoworkerJob" c JOIN team t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)
     SELECT a."createdAt" AS "at", x."coworkerId", a."summary", a."tool", a."action", a."status", a."reason", (SELECT u."name" FROM "User" u WHERE u."id" = a."approvedBy" AND u."organizationId" = $1) AS "yes", a."approvedAt"
     FROM "CoworkerAction" a JOIN "CoworkerJob" x ON x."id" = a."jobId" WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM team) AND a."tool" NOT IN ('memory','plan','results') ORDER BY a."createdAt", a."id" LIMIT 5000`, orgId, j.id)
  const time = (d: Date): string => `${new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 16).replace('T', ' ')}`
  const done = steps.map((s) => ({ when: s.at, coworker: nameOf(s.coworkerId), what: s.summary, kind: `${s.tool}.${s.action}`, outcome: OUTCOME_WORDS[outcomeOf(s.status)], why: whyWords(s.status, s.reason), yesFrom: s.yes, yesAt: s.approvedAt }))
  const text = [
    `Job ${j.id}`, `Person: ${j.person ?? 'Someone who left'}`, `Coworker: ${nameOf(j.coworkerId)}`, `Project: ${j.project ?? '-'}`, `Asked: ${time(j.createdAt)} Indian time`, `Last changed: ${time(j.updatedAt)} Indian time`, `State: ${j.status}`, '',
    'WHAT WAS ASKED', j.goal, '', 'THE ANSWER', j.answer ?? '-', '', 'WHAT WAS DONE', ...(j.stepsGoneAt ? ['The steps were over their time and had been deleted.'] : done.length === 0 ? ['Nothing.'] : done.map((s) => `${time(s.when)}  ${s.coworker}: ${s.what}. ${s.outcome}.${s.yesFrom ? ` Yes from ${s.yesFrom}.` : ''}`)), '',
  ].join('\r\n')
  return [{ path: `${folder}/job.txt`, data: text }, { path: `${folder}/job.json`, data: JSON.stringify({ id: j.id, person: j.person, coworker: nameOf(j.coworkerId), project: j.project, asked: j.createdAt, changed: j.updatedAt, state: j.status, question: j.goal, answer: j.answer, steps: done }, null, 1) }]
}
export const listed = (): string[] => Object.entries(TABLES).filter(([, r]) => r.files === 'rows').map(([n]) => n)

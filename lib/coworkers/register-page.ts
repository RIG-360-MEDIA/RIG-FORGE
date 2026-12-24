/** Registers for the page: what a person sees and changes by hand. The rights and the writing are the same as for a coworker. */
import { randomUUID } from 'node:crypto'
import { utils, write } from 'xlsx'

import type { CoworkerDb, Query } from './db'
import { holdsFast } from './keep'
import type { Person } from './passkeys'
import { matching, sorted, type LiveRow, type Test } from './register-find'
import { deleteRow } from './register-forget'
import { hashOf, type How } from './register-plan'
import { keepOld, putRows, touched, writeOver, type Done } from './register-put'
import { changesOf, namesIn, rowsOf, type Names } from './register-read'
import { sheetOf } from './register-sheet'
import { acceptRegister, deleteRegister, findRegister, makeRegister, registerLink, registersOf, whose, type By, type NewRegister, type Register, type RegisterLine } from './register-store'
import { readCell, shown, type Cell, type Column } from './register-values'
import { isAdmin } from './staff'
import { NoColumn } from './table-work'
import { NotDoneError } from './tools'

export const ROWS_A_PAGE = 50
/** `why` is for the program, `say` for the person. */
export type PageAnswer<X> = { ok: true; value: X } | { ok: false; why: PageWhy; say: string }
export type PageWhy = 'not-possible' | 'changed-meanwhile' | 'needs-senior' | 'not-found' | 'not-allowed' | 'on-hold'
const SAY: Readonly<Record<Exclude<PageWhy, 'not-possible'>, string>> = {
  'changed-meanwhile': 'Somebody changed this row in the meantime. Look at it again.', 'needs-senior': 'In your firm a senior has to agree to changes in shared registers. Ask a coworker to make the change: then it goes to them.',
  'not-found': 'This is not there any more.', 'not-allowed': 'Only who made it, who leads the project or an admin can do this.', 'on-hold': 'It is being kept on purpose and cannot be deleted now.',
}
const no = (why: Exclude<PageWhy, 'not-possible'>): { ok: false; why: PageWhy; say: string } => ({ ok: false, why, say: SAY[why] })

export interface RegisterView { id: string; name: string; whose: string; scope: Register['scope']; projectId: string | null; columns: Column[]; open: number; closed: number; changedAt: Date; waits: boolean; mayDelete: boolean; mayAgree: boolean; link: string }
export interface RowView { id: string; no: number; cells: Cell[]; state: 'open' | 'closed'; ver: number; putInBy: string; putInAt: Date; source: string | null; changedBy: string | null; changedAt: Date | null; changedSource: string | null }
export interface RowStory { at: Date; what: string; by: string; source: string | null; before: Cell[] | null; stateBefore: string }
export interface RowsAsk { state: 'open' | 'closed' | 'all'; words: string; where: readonly Test[]; sort: { column: string; down: boolean } | null; page: number }

const KIND_SAID: Readonly<Record<string, string>> = { added: 'Put in', changed: 'Changed', closed: 'Closed', reopened: 'Opened again', 'put-back': 'Taken back' }
const viewOf = (r: RegisterLine, admin: boolean): RegisterView => ({ id: r.id, name: r.name, whose: whose(r), scope: r.scope, projectId: r.projectId, columns: r.columns, open: r.open, closed: r.closed, changedAt: r.changedAt, waits: r.state === 'asked', mayDelete: r.mayDelete, mayAgree: r.state === 'asked' && admin, link: registerLink(r.id) })
const rowView = (columns: readonly Column[], r: LiveRow, names: Names): RowView => ({
  id: r.id, no: r.no, cells: columns.map((c, k) => shown(c.kind, r.cells[k] ?? null)), state: r.state, ver: r.ver, putInBy: names(r.byUserId, r.byCoworkerId), putInAt: r.createdAt, source: r.source,
  ...(r.ver === 1 ? { changedBy: null, changedAt: null, changedSource: null } : { changedBy: names(r.changedByUserId, r.changedByCoworkerId), changedAt: r.changedAt, changedSource: r.changedSource }),
})

export class RegisterPage {
  private readonly now: () => Date
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = () => new Date((cfg.now ?? Date.now)()) }

  /** What a person did wrong is said to them; anything else is a fault of the program. */
  private async work<X>(go: (q: Query) => Promise<PageAnswer<X>>): Promise<PageAnswer<X>> {
    try { return await this.cfg.db.tx(go) } catch (e) {
      if (e instanceof NoColumn) return { ok: false, why: 'not-possible', say: `There is no column "${e.want.slice(0, 60)}".` }
      if (e instanceof NotDoneError) return { ok: false, why: 'not-possible', say: `${e.message.slice(0, 1).toUpperCase()}${e.message.slice(1)}.` }
      throw e
    }
  }

  list(who: Person): Promise<RegisterView[]> {
    return this.cfg.db.tx(async (q) => { const admin = await isAdmin(q, who); return (await registersOf(q, who)).map((r) => viewOf(r, admin)) })
  }

  open(who: Person, id: string, ask: RowsAsk): Promise<PageAnswer<{ register: RegisterView; rows: RowView[]; found: number; pages: number }>> {
    return this.work(async (q) => {
      const line = (await registersOf(q, who)).find((r) => r.id === id)
      if (!line) return no('not-found')
      const fit = sorted(line.columns, matching(line.columns, holding(line.columns, await rowsOf(q, line, ask.state), ask.words), ask.where), ask.sort)
      const from = Math.max(0, Math.floor(ask.page)) * ROWS_A_PAGE
      const part = fit.slice(from, from + ROWS_A_PAGE)
      const names = await namesIn(q, who.orgId, part.flatMap((r) => [r.byUserId, r.changedByUserId]))
      return { ok: true, value: { register: viewOf(line, await isAdmin(q, who)), rows: part.map((r) => rowView(line.columns, r, names)), found: fit.length, pages: Math.max(1, Math.ceil(fit.length / ROWS_A_PAGE)) } }
    })
  }

  /** What happened to one row, the newest first. */
  story(who: Person, id: string, rowId: string): Promise<PageAnswer<RowStory[]>> {
    return this.work(async (q) => {
      const r = await findRegister(q, who, id)
      const all = await changesOf(q, r, rowId)
      const names = await namesIn(q, who.orgId, all.map((c) => c.byUserId))
      return { ok: true, value: all.map((c) => ({ at: c.at, what: KIND_SAID[c.kind] ?? c.kind, by: names(c.byUserId, c.byCoworkerId), source: c.source, before: c.before && r.columns.map((x, k) => shown(x.kind, c.before![k] ?? null)), stateBefore: c.stateBefore })) }
    })
  }

  make(who: Person, a: NewRegister): Promise<PageAnswer<{ id: string; made: boolean; waits: boolean }>> {
    return this.work(async (q) => { const { register: r, made } = await makeRegister(q, who, a, byHand(who), this.now()); return { ok: true, value: { id: r.id, made, waits: r.state === 'asked' } } })
  }

  /** Rows by hand, one or many. `press`: a number the page makes for each press, so that a second try puts nothing in twice. */
  put(who: Person, id: string, a: { how: How; columns: readonly string[]; rows: ReadonlyArray<readonly Cell[]>; press: string }): Promise<PageAnswer<Done>> {
    return this.work(async (q) => {
      const r = await findRegister(q, who, id, { change: true })
      if (await needsSenior(q, who, r, this.now())) return no('needs-senior')
      return { ok: true, value: await putRows(q, r, { how: a.how, columns: a.columns, rows: a.rows, source: null }, { ...byHand(who), stepId: `page:${who.userId}:${a.press.slice(0, 80)}` }, this.now()) }
    })
  }

  /** One row as it now stands on the page, also with another key. `ver`: which state of the row they were looking at. */
  change(who: Person, id: string, a: { rowId: string; ver: number; cells: readonly Cell[]; state: 'open' | 'closed' }): Promise<PageAnswer<{ ver: number }>> {
    return this.work(async (q) => {
      const r = await findRegister(q, who, id, { change: true })
      if (await needsSenior(q, who, r, this.now())) return no('needs-senior')
      const row = (await rowsOf(q, r, 'all')).find((x) => x.id === a.rowId)
      if (!row) return no('not-found')
      if (row.ver !== a.ver) return no('changed-meanwhile')
      const cells = r.columns.map((c, k): Cell => { const v = readCell(c.kind, a.cells[k] ?? null); if (!v.ok) throw new NotDoneError(`${c.name}: ${v.why}`); return v.value })
      if (r.columns.every((c, k) => !c.key || cells[k] === null)) throw new NotDoneError('the key may not be empty')
      if (a.state === row.state && cells.every((c, k) => c === (row.cells[k] ?? null))) return { ok: true, value: { ver: row.ver } }
      const keyHash = hashOf(r.columns, cells)
      if ((await q(`SELECT 1 AS x FROM "CoworkerRegisterRow" WHERE "organizationId" = $1 AND "registerId" = $2 AND "keyHash" = $3 AND "state" <> 'gone' AND "id" <> $4`, who.orgId, r.id, keyHash, row.id)).length > 0) throw new NotDoneError('another row has this key already')
      const [by, at] = [byHand(who), this.now().toISOString()]
      await writeOver(q, r, [{ id: row.id, cells, state: a.state, source: null, keyHash }], by, at)
      await keepOld(q, r, [{ rowId: row.id, kind: a.state === row.state ? 'changed' : a.state === 'closed' ? 'closed' : 'reopened', before: row.cells, stateBefore: row.state, ver: row.ver + 1, source: null }], by, at)
      await touched(q, r, 0, by, at)
      return { ok: true, value: { ver: row.ver + 1 } }
    })
  }

  /** One row for good, with every older value of it. For who may write there. The page asks "Are you sure?" before it calls this. */
  deleteRow(who: Person, id: string, a: { rowId: string; ver: number }): Promise<PageAnswer<null>> {
    return this.work(async (q) => {
      // A hold that is being set just now counts too.
      await holdsFast(q, who.orgId)
      const r = await findRegister(q, who, id, { change: true })
      if (await needsSenior(q, who, r, this.now())) return no('needs-senior')
      const did = await deleteRow(q, who, r, a, this.now())
      return did === 'done' ? { ok: true, value: null } : no(did)
    })
  }

  /** An admin agrees that the whole firm uses it. */
  agree(who: Person, id: string): Promise<PageAnswer<null>> {
    return this.work(async (q) => ((await acceptRegister(q, who, id, this.now())) ? { ok: true, value: null } : no('not-allowed')))
  }

  /** For good, with every row and its old values. The page asks "Are you sure?" before it calls this. */
  delete(who: Person, id: string): Promise<PageAnswer<null>> {
    return this.work(async (q) => { const did = await deleteRegister(q, who, id, this.now()); return did === 'done' ? { ok: true, value: null } : no(did) })
  }

  download(who: Person, id: string, state: RowsAsk['state'] = 'all'): Promise<PageAnswer<{ name: string; bytes: Buffer }>> {
    return this.work(async (q) => {
      const r = await findRegister(q, who, id)
      const s = sheetOf(r.name, r.columns, r.columns.map((_, k) => k), await rowsOf(q, r, state))
      // Words are written as words: what begins with "=" never becomes a formula.
      const sheet = utils.aoa_to_sheet(s.rows.map((row) => row.map((v) => (v === null ? null : typeof v === 'object' ? { t: 'n', v: v.number, z: v.style } : typeof v === 'number' ? { t: 'n', v } : { t: 's', v }))))
      const book = utils.book_new()
      utils.book_append_sheet(book, sheet, s.name)
      return { ok: true, value: { name: `${s.name}.xlsx`, bytes: write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer } }
    })
  }
}

const byHand = (who: Person): By => ({ userId: who.userId, coworkerId: null, jobId: null, stepId: `page:${randomUUID()}` })
/** Rows in which every word stands somewhere. */
function holding(columns: readonly Column[], rows: readonly LiveRow[], words: string): LiveRow[] {
  const want = words.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 10)
  return want.length === 0 ? [...rows] : rows.filter((r) => { const all = columns.map((c, k) => String(shown(c.kind, r.cells[k] ?? null) ?? '')).join(' ').normalize('NFKC').toLowerCase(); return want.every((w) => all.includes(w)) })
}
/** Where a senior must agree to what a coworker writes into a shared register, writing it by hand is no way round that. */
async function needsSenior(q: Query, who: Person, r: Register, now: Date): Promise<boolean> {
  if (r.scope === 'me') return false
  return (await q(
    `SELECT 1 AS x FROM "CoworkerRule" WHERE "organizationId" = $1 AND "kind" = 'senior' AND "tool" = 'registers' AND "action" = 'putshared' AND ("userId" IS NULL OR "userId" = $2) AND "seniorUserId" IS DISTINCT FROM $2
       AND "revokedAt" IS NULL AND ("expiresAt" IS NULL OR "expiresAt" > $3::timestamptz) LIMIT 1`, who.orgId, who.userId, now.toISOString())).length > 0
}

/** Before the person says yes to rows of a register: what stands on the card, and whether it is still true when the yes comes. */
import { sha256Hex } from './canonical'
import type { CoworkerDb, Query } from './db'
import { labelRank } from './labels'
import type { Person } from './passkeys'
import { asksToChange, careOf, onlyOwn, type Care } from './register-care'
import type { Plan, PutAsk, Update } from './register-plan'
import { changesNothing, wouldPut } from './register-put'
import { findRegister, isWithProject, registerLink, type Register } from './register-store'
import { keyWords, shown, type Cell, type Column } from './register-values'
import { NoColumn } from './table-work'
import { NotDoneError, type BeforeContext, type CardNote, type Noted } from './tools'

/** So many changed rows stand on the card one by one. */
const ROWS_ON_CARD = 25
const LETTERS_A_ROW = 1500
export const SHORT = 160
export const cut = (v: Cell): Cell => (typeof v === 'string' && v.length > SHORT ? `${v.slice(0, SHORT)}…` : v)

/** A wrong name of a column is told with the right ones, so the next try fits. */
export async function named<X>(work: () => Promise<X>): Promise<X> {
  try { return await work() } catch (e) {
    if (e instanceof NoColumn) throw new NotDoneError(`no such column: "${e.want.slice(0, 60)}". There are: ${e.there.join(', ').slice(0, 600)}`)
    throw e
  }
}

export type AskedPut = PutAsk & { register: string }

/** The register a yes is asked for. A job that runs by itself writes for its person alone, so there it can only be their own. */
export async function registerToAsk(q: Query, who: Person, ref: string, care: Care, change = false): Promise<Register> {
  const r = await findRegister(q, who, ref, { change, ...(onlyOwn(care) ? { first: 'me' as const } : {}) })
  if (onlyOwn(care) && r.scope !== 'me') throw new NotDoneError('this job may not write into a register that others read too. Nothing was done. Say in your report what should be put in')
  return r
}

/**
 * How the rows stood when the card was made: which register, which rows with which number of changes, and which keys were
 * free. Adding alone writes over nothing, so there only the register counts.
 */
export const standOf = (r: Pick<Register, 'id'>, a: Pick<PutAsk, 'how'>, p: Plan): string =>
  sha256Hex(JSON.stringify([r.id, ...(a.how === 'add' ? [] : [...p.updates.map((u) => `${u.row.id}:${u.row.ver}`), ...p.fresh.map((f) => `free:${f.keyHash}`)].sort())]))

const TURNED: Readonly<Record<Update['kind'], string>> = { changed: '', closed: 'is closed', reopened: 'is opened again' }
/** One changed row: its key, each value that changes with the old one before it, and whether it is closed. */
export function changeLine(columns: readonly Column[], u: Update): string {
  const values = columns.flatMap((c, k) => {
    const [old, next] = [u.row.cells[k] ?? null, u.cells[k] ?? null]
    if (old === next) return []
    const [was, is] = [cut(shown(c.kind, old)) ?? '', cut(shown(c.kind, next)) ?? '']
    return [was === is ? `${c.name}: changed after its first ${SHORT} letters` : `${c.name}: "${was}" becomes "${is}"`]
  })
  const all = [...(TURNED[u.kind] ? [TURNED[u.kind]] : []), ...values]
  let n = 0
  for (let size = 0; n < all.length && (n === 0 || size + all[n]!.length <= LETTERS_A_ROW); n++) size += all[n]!.length
  return `${keyWords(columns, u.cells)}: ${all.slice(0, n).join('; ')}${n < all.length ? `; and ${all.length - n} more values of this row` : ''}`
}
function changeNotes(r: Register, updates: readonly Update[]): CardNote[] {
  const more = updates.length - ROWS_ON_CARD
  return [
    ...updates.slice(0, ROWS_ON_CARD).map((u): CardNote => ({ kind: 'info', text: changeLine(r.columns, u) })),
    ...(more > 0 ? [{ kind: 'info' as const, text: `And ${more} more ${more === 1 ? 'row changes' : 'rows change'}. See how they stand now in the register: ${registerLink(r.id)}` }] : []),
  ]
}

/** What the person should know before they say yes to rows that others read too, or to a change that a text may have asked for. */
export async function beforePut(db: CoworkerDb, a: AskedPut, c: BeforeContext): Promise<Noted> {
  try {
    return await named(() => db.tx(async (q): Promise<Noted> => {
      const care = await careOf(q, c.orgId, c.jobId)
      const r = await registerToAsk(q, c, a.register, care)
      const p = await wouldPut(q, r, a)
      const wrong = p.notTaken.slice(0, 5).map((x) => `row ${x.row}: ${x.why}`).join('; ')
      if (changesNothing(p)) return { stop: p.notTaken.length > 0 ? `nothing would be put in. ${wrong}` : p.notThere.length > 0 ? `these are not in the register: ${p.notThere.slice(0, 10).join('; ')}` : 'all of this stands in the register already, so there is nothing to do', notes: [] }
      const led = asksToChange(care) && p.updates.length > 0
      // Their own list needs no yes, unless something is changed there that a text from outside may have asked for.
      if (r.scope === 'me' && !led) return { stop: 'this register is the person’s own, and nothing here needs a yes. Use registers__put for it', notes: [] }
      const readers = r.scope === 'firm' ? 'Everybody in the firm' : `Everybody with the project ${r.projectName ?? ''}`.trim()
      const notes: CardNote[] = [
        // A coworker may name the list by its id, and nobody can check an id.
        ...(a.register === r.name ? [] : [{ kind: 'info' as const, text: `It is the list "${r.name}".` }]),
        // A warning is asked about every time, whatever was allowed before.
        ...(led ? [{ kind: 'warn' as const, text: care.outside ? 'This job has read text from outside before it asked for this. Look at each change: did you want it?' : 'This job only looks by itself. Look at each change: did you want it?' }] : []),
        ...(r.scope === 'me' ? [] : [care.label >= labelRank('private') ? { kind: 'warn' as const, text: `${readers} will read these rows, and this job has private things before it. Look whether they may stand there.` } : { kind: 'info' as const, text: `${readers} will read these rows.` }]),
        { kind: 'info', text: `New: ${p.fresh.length}. Changed or closed: ${p.updates.length}. There already: ${p.same}.${p.notTaken.length > 0 ? ` Left out: ${p.notTaken.length} (${wrong}).` : ''}` },
        ...changeNotes(r, p.updates),
      ]
      return { notes }
    }))
  } catch (e) {
    if (e instanceof NotDoneError) return { stop: e.message, notes: [] }
    throw e
  }
}

const NAMES_SHOWN = 12
/** A register others will read: which project it is, and who that is today. */
export async function beforeShare(db: CoworkerDb, a: { for: 'project' | 'firm'; project: string | null }, c: BeforeContext): Promise<Noted> {
  if (a.for === 'firm') return { notes: [{ kind: 'info', text: 'Everybody in the firm can read it. An admin agrees first, unless you are one.' }] }
  const id = a.project ?? c.projectId
  if (id === null) return { stop: 'this job belongs to no project. Say which one, by its id', notes: [] }
  return db.tx(async (q): Promise<Noted> => {
    if (!(await isWithProject(q, c, id))) return { stop: 'no such project, or you are not with it', notes: [] }
    const [p] = await q<{ name: string; people: string[] }>(
      `SELECT p."name", ARRAY(SELECT COALESCE(NULLIF(u."name", ''), 'Somebody without a name') || CASE WHEN u."id" = p."leadId" THEN ' (leads it)' ELSE '' END FROM "User" u WHERE u."organizationId" = $1 AND u."isActive"
         AND (u."id" = p."leadId" OR EXISTS (SELECT 1 FROM "ProjectMember" m WHERE m."projectId" = p."id" AND m."userId" = u."id")) ORDER BY u."id" = p."leadId" DESC, u."name", u."id") AS "people" FROM "Project" p WHERE p."organizationId" = $1 AND p."id" = $2`, c.orgId, id)
    const people = p!.people.length > NAMES_SHOWN ? `${p!.people.slice(0, NAMES_SHOWN).join(', ')} and ${p!.people.length - NAMES_SHOWN} more` : p!.people.join(', ')
    return { notes: [{ kind: 'info', text: `It is for the project "${p!.name}". These people can read it: ${people ? `${people}, and the admins` : 'the admins'}. Who joins the project later can read it too.` }] }
  })
}

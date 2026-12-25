/**
 * One small form about the firm (SP4): what it does, for whom, how it writes and what it never writes. Each answer is an
 * ordinary note of the firm with a fixed name. The way of writing goes to every job; the rest only to work that goes to
 * outsiders. What the firm never writes is also looked for by code in everything that would leave.
 */
import type { CoworkerDb, Query } from './db'
import { outgoingText } from './figures'
import { ruleLine } from './memory-near'
import { wordsOf } from './memory-sound'
import type { NoteDb, NoteResult, Notes } from './notes'
import type { Person } from './passkeys'

export type FirmField = 'does' | 'for' | 'tone' | 'never' | 'offers' | 'reach' | 'hours'
interface Field { id: FirmField; topic: string; ask: string; hint: string; letters: number; always: boolean }
export const FIRM_FORM: readonly Field[] = [
  { id: 'does', topic: 'What we do', ask: 'What does the firm do?', hint: 'Architecture and tender work for hospitals and schools', letters: 300, always: false },
  { id: 'for', topic: 'Who we work for', ask: 'Who are your clients?', hint: 'State departments, private trusts, builders', letters: 300, always: false },
  { id: 'tone', topic: 'How we write', ask: 'How should letters sound?', hint: 'Polite and short. No big words.', letters: 160, always: true },
  { id: 'never', topic: 'We never write', ask: 'Words that must never leave the firm, with commas between', hint: 'cheapest, guaranteed approval', letters: 160, always: true },
  { id: 'offers', topic: 'What every offer says', ask: 'What stands in every offer?', hint: 'Valid for 30 days. GST on its own line.', letters: 400, always: false },
  { id: 'reach', topic: 'How to reach us', ask: 'Web page, office phone and address', hint: '', letters: 300, always: false },
  { id: 'hours', topic: 'Office hours', ask: 'Office hours and days off', hint: 'Monday to Saturday, 10 to 6', letters: 200, always: false },
]
const byTopic = (topic: string): Field | undefined => FIRM_FORM.find((f) => f.topic.toLowerCase() === topic.toLowerCase())
/** Those that only go with work for outsiders. */
export const HOUSE_TOPICS = FIRM_FORM.filter((f) => !f.always).map((f) => f.topic.toLowerCase())

export interface FirmAnswer extends Omit<Field, 'topic'> { /** Id of the note, when there is one. */ noteId: string | null; text: string; /** Waits for an admin. */ waiting: { id: string; text: string } | null }
export type FirmSaved = NoteResult | { ok: false; why: 'too-long'; free: number }

export class FirmForm {
  constructor(private readonly cfg: { db: CoworkerDb; notes: Notes }) {}

  async read(who: Person): Promise<{ fields: FirmAnswer[]; canChange: boolean }> {
    const all = (await this.cfg.notes.list(who)).filter((n) => n.scope === 'firm')
    const fields = FIRM_FORM.map(({ topic, ...f }): FirmAnswer => {
      const mine = all.filter((n) => n.topic.toLowerCase() === topic.toLowerCase())
      const [now, waits] = [mine.find((n) => n.status === 'kept'), mine.find((n) => n.status === 'proposed')]
      return { ...f, noteId: now?.id ?? null, text: now?.text ?? '', waiting: waits ? { id: waits.id, text: waits.text } : null }
    })
    return { fields, canChange: await this.cfg.notes.isAdmin(who) }
  }

  /** An admin's answer counts from the next job on; anybody else's is a suggestion. An empty answer ends it. */
  async save(who: Person, id: FirmField, text: string): Promise<FirmSaved> {
    const f = FIRM_FORM.find((x) => x.id === id)
    if (!f) return { ok: false, why: 'not-found' }
    const said = text.trim()
    if (said.length > f.letters) return { ok: false, why: 'too-long', free: said.length - f.letters }
    const [admin, now] = [await this.cfg.notes.isAdmin(who), (await this.read(who)).fields.find((x) => x.id === id)!]
    const note = { scope: 'firm' as const, projectId: null, topic: f.topic, text: said }
    if (!admin) return said === '' ? { ok: false, why: 'not-allowed' } : this.cfg.notes.suggest(who, note)
    if (said !== '') return this.cfg.notes.write(who, { ...note, always: f.always })
    return now.noteId && (await this.cfg.notes.end(who, now.noteId)) ? { ok: true, id: now.noteId, status: 'kept' } : { ok: false, why: 'not-found' }
  }
}

/** What work for outsiders is told about the firm. */
export const houseLines = (notes: readonly NoteDb[]): NoteDb[] => notes.filter((n) => n.scope === 'firm' && !n.always && !n.fromOutside && HOUSE_TOPICS.includes(n.topic.toLowerCase())).sort((a, b) => HOUSE_TOPICS.indexOf(a.topic.toLowerCase()) - HOUSE_TOPICS.indexOf(b.topic.toLowerCase()))
export const houseText = (notes: readonly NoteDb[]): string => notes.map((n) => ruleLine({ topic: n.topic, text: n.text.slice(0, byTopic(n.topic)?.letters ?? 300) })).join('\n')

/** Words of the list that stand in a text, whole words only, big or small letters alike. */
export function neverIn(list: string, text: string): string[] {
  const flat = ` ${wordsOf(text).join(' ')} `
  return [...new Set(list.split(/[,;\n।]+/).map((p) => p.replace(/^[\s"'“”‘’.-]+|[\s"'“”‘’.]+$/g, '')).filter((p) => p.length >= 2 && wordsOf(p).length > 0))].slice(0, 30).filter((p) => flat.includes(` ${wordsOf(p).join(' ')} `))
}

/** For the check before a yes card: what in this action the firm never writes. */
export async function neverSaid(q: Query, orgId: string, args: unknown): Promise<string[]> {
  const [n] = await q<{ text: string }>(`SELECT "text" FROM "CoworkerNote" WHERE "organizationId" = $1 AND "scope" = 'firm' AND "kind" = 'fact' AND "status" = 'kept' AND "always" AND NOT "fromOutside" AND lower("topic") = lower($2)`, orgId, FIRM_FORM.find((f) => f.id === 'never')!.topic)
  return n ? neverIn(n.text, outgoingText(args)) : []
}

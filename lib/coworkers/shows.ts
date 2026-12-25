/** The small preview beside a question: a picture, or a few lines of a file of this same job. */
import type { Query } from './db'
import type { FileView } from './files'
import type { Person } from './passkeys'
import { isRecord, shortName } from './words'

const MOST_LINES = 8
const LONG_LINE = 200
export interface Preview { /** What the question calls it, such as `f3:12-14`. */ show: string; file: FileView; from: number | null; lines: string[] | null }

const PLACE = /^([\w-]{2,64})(?::(\d{1,6})(?:-(\d{1,6}))?)?$/

/** Everything the questions of one card want to show. */
export function wanted(args: unknown): string[] {
  const questions = isRecord(args) && Array.isArray(args.questions) ? args.questions.filter(isRecord) : []
  const all = questions.flatMap((q) => [q.show, ...(Array.isArray(q.choices) ? q.choices.filter(isRecord).map((c) => c.show) : [])])
  return [...new Set(all.filter((s): s is string => typeof s === 'string' && PLACE.test(s)))]
}

/** `files`: those of this job, and of no other. What is not among them is left out, so a question can never show someone else's file. */
export async function previews(q: Query, who: Person, args: unknown, files: readonly FileView[]): Promise<Preview[]> {
  const out: Preview[] = []
  for (const show of wanted(args)) {
    const [, id = '', from, to] = PLACE.exec(show)!
    const file = files.find((f) => !f.gone && (f.id === id || shortName(f) === id))
    if (!file) continue
    const first = from ? Math.max(1, Number(from)) : null
    out.push({ show, file, from: first, lines: first === null ? null : await linesOf(q, who, file.id, first, to ? Number(to) : first) })
  }
  return out
}

/** Only from words that were already taken out of the file: the web app never opens one. */
async function linesOf(q: Query, who: Person, id: string, from: number, to: number): Promise<string[] | null> {
  const [f] = await q<{ text: string | null }>(`SELECT "text" FROM "CoworkerFile" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3`, who.orgId, who.userId, id)
  const got = (f?.text ?? '').split('\n').slice(from - 1, Math.min(Math.max(from, to), from + MOST_LINES - 1)).map((l) => (l.length > LONG_LINE ? `${l.slice(0, LONG_LINE)}…` : l))
  return got.some((l) => l.trim() !== '') ? got : null
}

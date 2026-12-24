/**
 * What belongs in the talk but is not stored as a message: what a coworker wrote beside a tool call, and the questions
 * the person answered on a card. Read from what is stored, so nothing is kept twice and an engine run changes nothing.
 */
import type { Query } from './db'
import type { MessageView } from './desk'
import { tidyReply } from './repair'
import { FINISH, isRecord, toModelName } from './words'

/** What Forge tells the coworker about a change that was taken back or put back, in words for the person who did it. */
/** How a card ended that the work went on beside (card-aside.ts writes these lines for the coworker). */
const ASIDE_ENDS: ReadonlyArray<[RegExp, string]> = [
  [/^About X: the person did this themselves/, 'You did this yourself'], [/^The person said yes to X, and it is done/, 'Done, with a yes'],
  [/^The person said yes to X, but Forge cannot tell/, 'Please check. Nobody can say whether this happened'], [/^The person said yes to X, but it did not work/, 'This did not work'],
  [/^The person said no to X/, 'Not done, after a no'], [/^The card for X is gone/, 'The coworker took this question back'], [/^Nobody answered the card for X/, 'Not done, nobody answered in time'], [/^The card for X was closed/, 'Not done, the question was closed'],
]
function asideEnd(text: string): string | null {
  const m = /^(?:About|The person said (?:yes|no) to|The card for|Nobody answered the card for) ("([^]*?)" \(step t\d+c\d+\))/.exec(text)
  const said = m && ASIDE_ENDS.find(([r]) => r.test(text.replace(m[1]!, () => 'X')))
  return said ? `${said[1]}: ${m[2]}` : null
}
export const newsForPerson = (text: string): string => asideEnd(text) ?? text.replace(/^The person took this back: ([^]*?)(?: \(step [^()]*\))?\. It counts as not done\.[^]*$/, 'You took this back: $1')
  .replace(/^The person put this back(?: as it was after your step)?: ([^]*?)(?: \(step [^()]*\))?\. It counts as done again\.[^]*$/, 'You put this back: $1')

const MOST = 300
interface Beside { requestKey: string; text: string; names: string[] | null; at: Date }
/** Only says what comes next, with no figure and no question in it. Such lines stand with the steps, so the talk stays short. */
const isAside = (t: string): boolean => t.length <= 140 && !/[\d?\u0966-\u096F\n]/.test(t)
const plain = (t: string): string => t.replace(/\s+/g, ' ').trim().toLowerCase()

/** Words written beside a tool call. Without this the person never sees them, and the last answer may say "see above". */
export async function besideCalls(q: Query, orgId: string, jobId: string): Promise<MessageView[]> {
  // Only the coworker's own steps (`t4`, or `t4b` when it was asked once more), never the second look or a note to itself.
  const rows = await q<Beside>(
    `SELECT "requestKey", "answer"->>'text' AS "text", ARRAY(SELECT c->>'name' FROM jsonb_array_elements("answer"->'toolCalls') c) AS "names", "finishedAt" AS "at"
     FROM "CoworkerModelCall" WHERE "organizationId" = $1 AND "jobId" = $2 AND "status" = 'done' AND "requestKey" ~ '^t[0-9]+b?$' AND "finishedAt" IS NOT NULL
       AND jsonb_typeof("answer"->'toolCalls') = 'array' AND jsonb_array_length("answer"->'toolCalls') > 0 AND "answer"->>'text' <> '' ORDER BY "createdAt" DESC, substring("requestKey" FROM '[0-9]+')::int DESC, "requestKey" DESC LIMIT ${MOST}`, orgId, jobId)
  const again = new Set(rows.filter((r) => r.requestKey.endsWith('b')).map((r) => r.requestKey.slice(0, -1)))
  return rows.reverse().filter((r) => !again.has(r.requestKey) && !r.names?.includes(toModelName(FINISH))).flatMap((r): MessageView[] => {
    const text = tidyReply({ text: r.text, toolCalls: [], finish: 'stop', tokensIn: 0, tokensOut: 0 }, r.names ?? [], []).text.trim()
    return text === '' ? [] : [{ id: `beside:${r.requestKey}`, role: 'coworker', text, at: r.at, read: true, beside: isAside(text), by: null, canTakeBack: false }]
  })
}

/** Said again as the answer: then it is shown once, as the answer. */
export const withoutTwice = (beside: readonly MessageView[], said: readonly MessageView[]): MessageView[] => {
  const answers = said.filter((m) => m.role === 'coworker').map((m) => plain(m.text))
  return beside.filter((b, i) => { const t = plain(b.text); return !answers.some((a) => a.includes(t)) && !beside.some((x, j) => j < i && plain(x.text) === t) })
}

interface AskedDb { id: string; action: string; args: unknown; result: unknown; at: Date; answeredAt: Date | null; coworkerId: string; helper: boolean }

/** Each question with the answer the person gave. `rows` are the finished ones only. */
export function answered(rows: readonly AskedDb[], nameOf: (id: string) => string): MessageView[] {
  return rows.flatMap((r) => {
    const args = isRecord(r.args) ? r.args : {}
    const result = isRecord(r.result) ? r.result : {}
    const questions = (Array.isArray(args.questions) ? args.questions : []).filter(isRecord).map((x) => String(x.question ?? ''))
    const text = r.action === 'help' ? String(args.what ?? '') : numbered(questions)
    const by = r.helper ? { id: r.coworkerId, name: nameOf(r.coworkerId) } : null
    const given = r.action === 'help' ? helpWords(result) : numbered((Array.isArray(result.answers) ? result.answers : []).filter(isRecord).map((a) => String(a.answer ?? '')))
    const asked: MessageView = { id: `asked:${r.id}`, role: 'coworker', text, at: r.at, read: true, beside: false, by, canTakeBack: false }
    return given === '' ? [asked] : [asked, { id: `answer:${r.id}`, role: 'person', text: given, at: r.answeredAt ?? r.at, read: true, beside: false, by: null, canTakeBack: false }]
  })
}
/** What was found stands above the question it leads to: it is stored a moment after the card, though it was written before it. */
export function inOrder(said: readonly MessageView[], asked: readonly MessageView[], questions: ReadonlyArray<{ createdAt: Date; finishedAt: Date | null }>): MessageView[] {
  const waits = questions.map((q) => ({ from: q.createdAt.getTime(), to: (q.finishedAt ?? q.createdAt).getTime() }))
  const when = (m: MessageView): number => { const t = m.at.getTime(); return (m.role === 'coworker' && waits.find((w) => w.from <= t && t < w.to)?.from) || t }
  return [...said.map((m) => ({ m, t: when(m) })), ...asked.map((m) => ({ m, t: m.at.getTime() }))].sort((a, b) => a.t - b.t).map(({ m, t }) => ({ ...m, at: new Date(t) }))
}
const numbered = (lines: readonly string[]): string => (lines.length < 2 ? lines[0] ?? '' : lines.map((l, i) => `${i + 1}. ${l}`).join('\n'))
const helpWords = (r: Record<string, unknown>): string => (typeof r.done !== 'boolean' ? '' : [r.done ? 'Done.' : 'I cannot do this now.', typeof r.words === 'string' ? r.words : ''].filter(Boolean).join(' '))

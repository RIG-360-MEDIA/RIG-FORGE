/**
 * Small pure parts of what the page shows: which steps are worth seeing, the plan, and one line that says what happens
 * now or why nothing moves. All of it is worked out from stored rows each time, so it can never go stale.
 */
import { noHidden } from './letters'
import { planAfter, type Plan } from './plan'
import { cutText } from './record'
import { isRecord } from './words'

export type CardKind = 'yes' | 'question' | 'help' | 'plan'
export const kindOf = (a: { tool: string; action: string }): CardKind => (a.tool === 'person' ? (a.action === 'help' ? 'help' : 'question') : a.tool === 'plan' ? 'plan' : 'yes')

/** How coworkers keep their own work in order. The page shows it in other ways, or not at all. */
const INSIDE: readonly string[] = ['plan', 'results', 'team']
/** A question that was answered stands in the talk; one that nobody answered stays a step. */
export const worthSeeing = (s: { tool: string; status: string }): boolean => !INSIDE.includes(s.tool) && !(s.tool === 'person' && (s.status === 'done' || s.status === 'waiting'))

/** The plan as it stands now. `rows` are its finished steps, oldest first. */
export const planOf = (rows: ReadonlyArray<{ action: string; args: unknown }>): Plan | null => rows.reduce<Plan | null>((p, r) => planAfter(p, r.action, r.args), null)

const short = (v: unknown, max = 60): string => {
  const t = typeof v === 'string' ? noHidden(v, ' ').replace(/\s+/g, ' ').trim() : ''
  return t.length > max ? `${cutText(t, max - 1).trim()}…` : t
}
export const hostOf = (address: unknown): string => { try { return new URL(String(address)).hostname.replace(/^www\./, '') } catch { return '' } }

/** First the exact action, then the tool. The words in quotes come from the step itself. */
const DOING: Record<string, string> = {
  'web.search': 'Searching the web', 'files.read': 'Reading a file', 'files.list': 'Looking at the files of this job', 'docs.compare': 'Comparing two files', 'mail.search': 'Looking through your email', 'mail.send': 'Sending the email', 'forms.submit': 'Sending the form', 'calendar.free': 'Finding a free time',
  pictures: 'Looking at a picture', web: 'Reading a page', apps: 'Using a program on your PC', page: 'Reading a page', forms: 'Working on the form', files: 'Going through files', docs: 'Making a document', pdf: 'Working on a PDF', pc: 'Going through your folders', team: 'Working with the team',
  mail: 'Working on the email', calendar: 'Looking at the calendar', contacts: 'Looking up a contact', drive: 'Looking in Drive', onedrive: 'Looking in OneDrive', autodesk: 'Looking in Autodesk', 'autodesk.download': 'Bringing in a file from Autodesk', 'autodesk.comment': 'Writing a comment at Autodesk', projects: 'Looking at projects', tasks: 'Looking at tasks', people: 'Looking at the team', tickets: 'Looking at tickets', chats: 'Looking at messages', bylaws: 'Reading the bylaws',
  proposals: 'Working on the proposal', payments: 'Looking at payments', math: 'Working it out', memory: 'Looking at what it remembers', knowledge: 'Looking at what the company knows', skills: 'Looking at the skills', schedules: 'Working on a repeating job', social: 'Working on social media', added: 'Using an added tool', plan: 'Making a plan', results: 'Reading that again', site: 'Working on a website', recipes: 'Doing the ready steps for a website', remarks: 'Going through the comments', 'files.unpack': 'Opening a ZIP file', 'files.scan': 'Reading a scan', 'docs.change': 'Changing the document', 'docs.fill': 'Filling in the form', tables: 'Working on a table', registers: 'Looking in the register', 'registers.put': 'Writing into the register',
}
const IN_PROJECT: readonly string[] = ['projects', 'tasks', 'tickets']

/** What a running step does, in words this program owns. No model is asked, so it is there at once. */
export function doingNow(a: { tool: string; action: string; args: unknown }, more: { project?: string | null; fileName?: (id: string) => string | null } = {}): string {
  const args = isRecord(a.args) ? a.args : {}
  const base = DOING[`${a.tool}.${a.action}`] ?? DOING[a.tool] ?? 'Working'
  const host = hostOf(args.address ?? args.url)
  if (host && ['web', 'page', 'forms'].includes(a.tool)) return a.tool === 'forms' ? `Working on the form on ${host}` : `Reading ${host}`
  const file = typeof args.file === 'string' ? short(more.fileName?.(args.file)) : ''
  if (file) return a.tool === 'pictures' ? `Looking at ${file}` : `Reading ${file}`
  if (more.project && IN_PROJECT.includes(a.tool)) return `Looking in project ${short(more.project)}`
  const words = short(args.words ?? args.question)
  if (words && ['web', 'mail', 'pc', 'drive', 'onedrive', 'contacts', 'bylaws', 'memory', 'knowledge'].includes(a.tool)) return `${base} for “${words}”`
  const name = short(args.name)
  return name && ['docs', 'pdf'].includes(a.tool) ? `Making ${name}` : base
}

/** Time in which something really happened. Helpers work side by side, so the same minute counts once. */
export function busyMs(spans: ReadonlyArray<{ from: Date; to: Date }>): number {
  let total = 0
  let until = 0
  for (const s of [...spans].sort((a, b) => a.from.getTime() - b.from.getTime())) {
    total += Math.max(0, s.to.getTime() - Math.max(until, s.from.getTime()))
    until = Math.max(until, s.to.getTime())
  }
  return total
}

/** `at`: when it goes on by itself. `since`: how long this has been going on. The page puts both in the person's own time. */
export interface Still { kind: 'you' | 'other' | 'away' | 'later' | 'helper' | 'line' | 'thinking' | 'doing'; text: string; at: Date | null; since: Date | null; coworkerId: string }
export interface StillFacts {
  job: { status: string; statusReason: string | null; notBefore: Date | null; updatedAt: Date; coworkerId: string }
  /** What waits for this person, and for someone else. */
  mine: readonly CardKind[]
  other: string | null
  helpers: readonly string[]
  running: { text: string; since: Date | null; coworkerId: string } | null
  thinking: { since: Date; others: number } | null
  /** Jobs that are taken before this one. */
  before: number
  now: Date
}
const FOR_YOU: Record<CardKind, string> = { yes: 'Waiting for your OK', question: 'Waiting for your answer', help: 'Waiting for you', plan: 'Waiting for you to agree to the plan' }
const list = (names: readonly string[]): string => (names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** One line, the first that fits. Null when the job has ended. */
export function stillOf(f: StillFacts): Still | null {
  const { job } = f
  if (!['queued', 'planning', 'working', 'waiting', 'paused'].includes(job.status)) return null
  const say = (kind: Still['kind'], text: string, more: Partial<Still> = {}): Still => ({ kind, text, at: null, since: null, coworkerId: job.coworkerId, ...more })
  if (f.mine[0]) return say('you', FOR_YOU[f.mine[0]])
  if (f.running) return say('doing', f.running.text, { since: f.running.since, coworkerId: f.running.coworkerId })
  if (job.status === 'queued' && job.statusReason === 'waiting-for-model') return say('away', 'The model is away, trying again', { at: job.notBefore })
  if (job.status === 'waiting' && job.statusReason === 'being-checked') return say('doing', 'Written. Somebody else is reading it once more', { since: job.updatedAt })
  if (job.status === 'waiting' && f.other) return say('other', `Waiting for ${f.other} to say yes`)
  if (job.status === 'waiting' && f.helpers.length > 0) return say('helper', `Waiting for ${list(f.helpers)}`)
  if (job.status === 'queued' && job.notBefore && job.notBefore > f.now) return say('later', 'Goes on', { at: job.notBefore })
  if (job.status === 'queued') return say('line', f.before > 0 ? `Waiting for its turn, ${f.before} before it` : 'Starting', { since: job.updatedAt })
  if (f.thinking) return say('thinking', f.thinking.others > 0 ? `Thinking. The model also has ${f.thinking.others} ${f.thinking.others === 1 ? 'other' : 'others'} to answer` : 'Thinking', { since: f.thinking.since })
  return say('thinking', 'Thinking')
}

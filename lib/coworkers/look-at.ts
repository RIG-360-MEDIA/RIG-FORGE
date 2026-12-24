/** One look at a watched page, folder or mailbox: what is new since the last look that worked. Nothing is stored here. */
import type { Opened, PageOpener } from './open-page'
import { wasSeen } from './page-kind'
import { after, copyOf, farOff, newsIn, newsLine, noiseBetween, type PageState } from './page-watch'
import type { Person } from './passkeys'
import type { SiteManners } from './site-manners'
import { NotDoneError } from './tools'
import type { News, Watch } from './watches'
import { indiaDate } from './when'

export interface Look { state: unknown; found: { news: News; line: string } | null; /** The page's own title. */ title?: string }
/** The page looks quite different now. After some looks that say the same, this becomes what is watched. */
export class LooksDifferent extends NotDoneError { constructor(readonly state: unknown) { super('page-looks-different') } }

export interface LookedFile { path: string; bytes: number; seen: string }
export interface MailHead { id: string; from: string; subject: string; date: string }
export interface Eyes {
  opener: PageOpener
  manners: Pick<SiteManners, 'comeIn' | 'allowed'>
  folder?: (who: Person, folder: string, signal: AbortSignal, computer?: string) => Promise<{ files: LookedFile[]; more: boolean }>
  /** The computer a job works on. A watch made there keeps to it. */
  computer?: (who: Person & { jobId: string }) => Promise<string>
  mail?: (who: Person, from: string) => Promise<MailHead[]>
  now: () => number
}

const nothing = (w: Watch, where: string, title: string): News => ({ what: w.what, where, title, added: [], gone: [], links: [], files: [], mails: [] })

export function lookAt(e: Eyes, who: Person, w: Watch, state: unknown, signal: AbortSignal): Promise<Look> {
  return w.what === 'page' ? atPage(e, w, state as PageState | null, signal) : w.what === 'folder' ? inFolder(e, who, w, state as FolderState | null, signal) : inMail(e, who, w, state as MailState | null)
}

async function atPage(e: Eyes, w: Extract<Watch, { what: 'page' }>, state: PageState | null, signal: AbortSignal): Promise<Look> {
  const open = async (): Promise<Opened> => {
    await e.manners.comeIn(w.address, signal)
    const p = await e.opener(w.address, signal)
    if (new URL(p.address).origin !== new URL(w.address).origin && !(await e.manners.allowed(p.address, signal))) throw new NotDoneError('site-does-not-allow-it')
    if (!wasSeen(p.kind)) throw new NotDoneError(`page-says-${p.kind}`)
    return p
  }
  const today = indiaDate(e.now())
  const p = await open()
  const c = copyOf(p, today)
  if (c.lines.length === 0) throw new NotDoneError('page-is-empty')
  const title = p.title.slice(0, 200)
  if (!state) return { state: after(null, c), found: null, title }
  if (!newsIn(state, c, w.words) && !farOff(state, c)) return { state: after(state, c), found: null, title }
  // It differs. A second look, a little later, shows what changes by itself: adverts, counters, a page that half loaded.
  const again = copyOf(await open(), today)
  if (farOff(state, again)) throw new LooksDifferent(after(null, again, state.noise))
  const noise = noiseBetween(c, again)
  const n = newsIn(state, again, w.words, noise)
  return { state: after(state, again, noise), title, found: n && { news: { ...nothing(w, p.address, title), added: n.added, gone: n.gone, links: n.links.filter((l) => l.address.length <= 1000) }, line: newsLine(n) } }
}

interface FolderState { files: string[] }
const [MOST_FILES, SHOWN] = [5000, 50]
/** Half-written files, and the hidden ones Office makes while a file is open. */
const UNFINISHED = /(?:^|\\)(?:~\$|\.)[^\\]*$|\.(?:tmp|temp|part|partial|crdownload|download)$/i
const nameOfFile = (p: string): string => p.slice(p.lastIndexOf('\\') + 1)

async function inFolder(e: Eyes, who: Person, w: Extract<Watch, { what: 'folder' }>, state: FolderState | null, signal: AbortSignal): Promise<Look> {
  if (!e.folder) throw new NotDoneError('computer-not-connected')
  const r = await e.folder(who, w.folder, signal, w.computer)
  // With only a part of the list in hand, "nothing new" would be a guess.
  if (r.more || r.files.length > MOST_FILES) throw new NotDoneError('folder-too-full')
  const here = r.files.filter((f) => !UNFINISHED.test(f.path))
  const known = new Set((state?.files ?? []).map((f) => f.toLowerCase()))
  const fresh = state ? here.filter((f) => !known.has(f.path.toLowerCase())) : []
  if (fresh.length === 0) return { state: { files: here.map((f) => f.path) }, found: null }
  // Still growing: it is left for the next look.
  const later = new Map((await e.folder(who, w.folder, signal, w.computer)).files.map((f) => [f.path, f.seen]))
  const ready = fresh.filter((f) => later.get(f.path) === f.seen)
  const waiting = new Set(fresh.filter((f) => !ready.includes(f)).map((f) => f.path))
  const next: FolderState = { files: here.map((f) => f.path).filter((f) => !waiting.has(f)) }
  if (ready.length === 0) return { state: next, found: null }
  const names = ready.slice(0, 3).map((f) => nameOfFile(f.path)).join(', ')
  return { state: next, found: { news: { ...nothing(w, w.folder, nameOfFile(w.folder)), files: ready.slice(0, SHOWN).map(({ path, bytes }) => ({ path, bytes })) }, line: `${ready.length === 1 ? 'New file' : `${ready.length} new files`}: ${names}${ready.length > 3 ? ' …' : ''}` } }
}

interface MailState { ids: string[]; from: number }
const [MOST_IDS, DAY] = [500, 86_400_000]
/** The real address in a "From" line: what stands in the last < >, never the name before it. */
export function addressIn(from: string): string {
  const m = /<([^<>]*)>\s*$/.exec(from)
  return (m ? m[1]! : from).trim().toLowerCase()
}
async function inMail(e: Eyes, who: Person, w: Extract<Watch, { what: 'mail' }>, state: MailState | null): Promise<Look> {
  if (!e.mail) throw new NotDoneError('google-mail-not-connected')
  // Google also finds names that only look alike, so the address is compared here.
  const mails = (await e.mail(who, w.from)).filter((m) => addressIn(m.from) === w.from.toLowerCase())
  const known = new Set(state?.ids ?? [])
  // An old one can move up in the list when newer ones are deleted. That is no new mail.
  const fresh = state ? mails.filter((m) => !known.has(m.id) && !(Date.parse(m.date) < state.from - 2 * DAY)) : []
  const next: MailState = { ids: [...new Set([...mails.map((m) => m.id), ...known])].slice(0, MOST_IDS), from: state?.from ?? e.now() }
  if (fresh.length === 0) return { state: next, found: null }
  const heads = fresh.slice(0, SHOWN).map((m) => ({ id: m.id.slice(0, 200), from: m.from.slice(0, 300), subject: m.subject.slice(0, 300), date: m.date.slice(0, 60) }))
  return { state: next, found: { news: { ...nothing(w, w.from, w.from), mails: heads }, line: `${fresh.length === 1 ? 'New email' : `${fresh.length} new emails`}: "${heads[0]!.subject.slice(0, 120)}"` } }
}

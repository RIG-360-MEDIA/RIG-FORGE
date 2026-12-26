/**
 * When a page does not let us in or its site is down, one service that keeps old pages may have a copy (setting
 * COWORKERS_COPIES_URL; without it there are no copies). A copy is always called a copy, with its date: in its title, in a
 * note, and so in the list of sources too. Never for what is behind a sign-in, never where the site says no to programs
 * or to copies, and never for an address that holds a key of its own.
 */
import { NotDoneError, type ToolContext } from './tools'
import { holdsSecret } from './notes'
import { LoginWanted, pageOpener, type Fetcher, type Opened, type PageOpener, type PdfReader } from './open-page'
import { wasSeen } from './page-kind'
import { mayRead, readRules } from './robots'
import { dayInWords } from './when'
import { whyNot } from './why-not'

/** A page that is gone (404) was taken away by its site: no copy of that. */
const AFTER: readonly string[] = ['page-refused-us', 'page-broken', 'page-not-reached', 'page-too-slow']
/** Ourselves, and the two names by which sites speak to programs that keep copies. */
const NAMES = ['rig-forge-coworker', 'ia_archiver', 'archive.org_bot']
const KEY_IN_ADDRESS = /[?&#;](?:[\w-]*(?:token|secret|passw|signature|session|auth)[\w-]*|key|api[-_]?key|sig|code|otp|sid|jwt)=/i
const RULES_FOR_MS = 60 * 60_000
const MOST_SITES = 200

export type Copies = (address: string, signal: AbortSignal, who?: ToolContext) => Promise<Opened | null>

const sameSite = (host: string): string => host.toLowerCase().replace(/^www\./, '')
/** `https://copies.example/web/20260303101500id_/https://a.example/x`: when, and of what. null: not such an address. */
export function readCopyAddress(base: string, address: string): { at: Date; of: string } | null {
  const root = new URL(base)
  const u = new URL(address)
  const m = u.origin === root.origin ? /^\/web\/(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:id_)?\/(https?:\/{1,2}.+)$/i.exec(`${u.pathname}${u.search}`) : null
  if (!m) return null
  const of = m[7]!.replace(/^(https?:)\/{1,2}/i, '$1//')
  const at = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])))
  return URL.canParse(of) && !Number.isNaN(at.getTime()) ? { at, of } : null
}

export function copiesFrom(o: { base: string; fetcher: Fetcher; readPdf?: PdfReader; usable: (address: string) => boolean; now?: () => number }): Copies {
  const now = o.now ?? Date.now
  const sites = new Map<string, { at: number; rules: string | null }>()
  const root = o.base.replace(/\/+$/, '')
  const keptRules = async (site: string, signal: AbortSignal): Promise<string | null> => {
    const r = await o.fetcher(`${root}/web/2id_/${site}/robots.txt`, { signal, maxBytes: 512 * 1024, headers: { accept: 'text/plain' } }).catch(() => null)
    const from = r && r.status >= 200 && r.status < 300 ? readCopyAddress(root, r.url) : null
    return from && sameSite(new URL(from.of).host) === sameSite(new URL(site).host) && new URL(from.of).pathname === '/robots.txt' ? r!.body.toString('utf8') : null
  }
  /** null: the site did not say. Then it is taken as a no. */
  const rulesOf = async (site: string, signal: AbortSignal): Promise<string | null> => {
    const kept = sites.get(site)
    if (kept && now() - kept.at < RULES_FOR_MS) return kept.rules
    const r = await o.fetcher(`${site}/robots.txt`, { signal, maxBytes: 512 * 1024, headers: { accept: 'text/plain' } }).catch(() => null)
    // A site that is down cannot say its rules. Then the rules it had last count, if the service kept them.
    const rules = !r || r.status >= 500 ? await keptRules(site, signal) : r.status >= 200 && r.status < 300 ? r.body.toString('utf8') : r.status === 404 || r.status === 410 ? '' : null
    if (sites.size >= MOST_SITES) sites.delete(sites.keys().next().value!)
    sites.set(site, { at: now(), rules })
    return rules
  }
  return async (address, signal, who) => {
    if (KEY_IN_ADDRESS.test(address) || holdsSecret(address)) return null
    const site = new URL(address)
    const rules = await rulesOf(site.origin, signal)
    if (rules === null || !NAMES.every((n) => mayRead(readRules(rules, n), address))) return null
    let from: { at: Date; of: string } | null = null
    const opener = pageOpener({
      fetcher: o.fetcher, readPdf: o.readPdf, usable: o.usable,
      // The service may send us on to a copy of another page. Only this site counts.
      copyOf: (final) => { from = readCopyAddress(o.base, final); return from && sameSite(new URL(from.of).host) === sameSite(site.host) && o.usable(from.of) ? from.of : null },
    })
    // "2" is the newest there is; "id_" is the page as it was, without anything the service adds.
    const page = await opener(`${root}/web/2id_/${address}`, signal, who)
    const got = from as { at: Date; of: string } | null
    if (!got || !wasSeen(page.kind) || page.text.trim() === '') return null
    const day = dayInWords(got.at)
    return { ...page, title: `Copy of ${day}: ${page.title || site.host}`, notes: [`This is not the page as it is now. It is a copy of ${day}, kept by ${new URL(o.base).host}. Say "copy of ${day}" wherever you use it, and that it may be out of date.`, ...page.notes] }
  }
}

/** The day of the copy, when what a job keeps under this title is one. */
export const copyDay = (title: string): string | null => /^Copy of (\d{1,2} [A-Z][a-z]+ \d{4}): /.exec(title)?.[1] ?? null

/** Opens the page. When it does not let us in, a copy if there is one; else the reason why the page itself did not open. */
export function withCopies(open: PageOpener, copies: Copies | null): PageOpener {
  if (!copies) return open
  return async (address, signal, who) => {
    try { return await open(address, signal, who) } catch (e) {
      if (!(e instanceof NotDoneError) || e instanceof LoginWanted || !AFTER.includes(e.message) || signal.aborted) throw e
      // Whatever goes wrong with the copy, the coworker hears about the page it asked for.
      const copy = await copies(address, signal, who).catch(() => null)
      if (!copy) throw e
      return { ...copy, notes: [`The page itself did not open: ${whyNot(e.message)}.`, ...copy.notes] }
    }
  }
}

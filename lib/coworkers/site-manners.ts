/** How Forge behaves at a site it visits by itself, day after day: asks first what is allowed, and leaves time between two visits. */
import type { CoworkerDb } from './db'
import type { Fetcher } from './open-page'
import { OutboundError } from './outbound'
import { MOST_RULES, mayRead, readRules } from './robots'
import { NotDoneError } from './tools'

const GAP_MS = 10_000
/** A site may ask for a longer wait. More than this would keep a look open too long. */
const LONGEST_GAP_MS = 4 * 60_000
const WAIT_AT_MOST_MS = 60_000
const RULES_FOR_MS = 24 * 3_600_000
const KEEP_MS = 7 * 86_400_000

/** Many watches on one site: this one has to come back later. Nothing is wrong. */
export class ComeBack extends Error { constructor(readonly at: Date) { super('come-back') } }

export interface MannersConfig { db: CoworkerDb; fetcher: Fetcher; now?: () => number; gapMs?: number; wait?: (ms: number, signal: AbortSignal) => Promise<void> }
export class SiteManners {
  private readonly now: () => number
  /** Two looks at one site at the same moment ask for its rules once. */
  private readonly asking = new Map<string, Promise<string>>()
  constructor(private readonly cfg: MannersConfig) { this.now = cfg.now ?? Date.now }

  /** Returns when it is our turn at this site, or throws when it may not be read or cannot be read now. */
  async comeIn(address: string, signal: AbortSignal): Promise<void> {
    const rules = readRules(await this.rulesOf(address, signal))
    if (!mayRead(rules, address)) throw new NotDoneError('site-does-not-allow-it')
    await this.turn(address, Math.min(LONGEST_GAP_MS, Math.max(this.cfg.gapMs ?? GAP_MS, rules.delay * 1000)), signal)
  }
  /** The page sent us on to another one: is that one allowed as well? */
  async allowed(address: string, signal: AbortSignal): Promise<boolean> { return mayRead(readRules(await this.rulesOf(address, signal)), address) }

  /** All workers share one line for each site. */
  private async turn(address: string, gap: number, signal: AbortSignal): Promise<void> {
    const [site, now] = [new URL(address).origin, this.now()]
    const at = await this.cfg.db.tx(async (q) => {
      await q(`INSERT INTO "CoworkerSite" ("site","nextAt","usedAt") VALUES ($1,$2::timestamptz,$2::timestamptz) ON CONFLICT DO NOTHING`, site, new Date(now).toISOString())
      const [row] = await q<{ nextAt: Date }>(`SELECT "nextAt" FROM "CoworkerSite" WHERE "site" = $1 FOR UPDATE`, site)
      const mine = Math.max(now, row!.nextAt.getTime())
      if (mine - now > Math.max(WAIT_AT_MOST_MS, gap)) throw new ComeBack(new Date(mine))
      await q(`UPDATE "CoworkerSite" SET "nextAt" = $2::timestamptz, "usedAt" = $3::timestamptz WHERE "site" = $1`, site, new Date(mine + gap).toISOString(), new Date(now).toISOString())
      return mine
    })
    if (at > now) await (this.cfg.wait ?? pause)(at - now, signal)
  }

  private rulesOf(address: string, signal: AbortSignal): Promise<string> {
    const site = new URL(address).origin
    const going = this.asking.get(site)
    if (going) return going
    const mine = this.findRules(site, signal).finally(() => this.asking.delete(site))
    this.asking.set(site, mine)
    return mine
  }
  private async findRules(site: string, signal: AbortSignal): Promise<string> {
    const now = new Date(this.now())
    const [kept] = await this.cfg.db.tx((q) => q<{ rules: string | null; rulesAt: Date | null }>(`SELECT "rules","rulesAt" FROM "CoworkerSite" WHERE "site" = $1`, site))
    if (kept?.rules != null && kept.rulesAt && now.getTime() - kept.rulesAt.getTime() < RULES_FOR_MS) return kept.rules
    const rules = await this.askRules(`${site}/robots.txt`, signal)
    // Our turn at the site comes after this small question as well.
    await this.cfg.db.tx((q) => q(
      `INSERT INTO "CoworkerSite" ("site","rules","rulesAt","nextAt","usedAt") VALUES ($1,$2,$3::timestamptz,$3::timestamptz,$3::timestamptz) ON CONFLICT ("site") DO UPDATE SET "rules" = $2, "rulesAt" = $3::timestamptz, "usedAt" = $3::timestamptz`,
      site, rules, now.toISOString()))
    return rules
  }
  /** No such file means everything is allowed. A site in trouble means: not now. */
  private async askRules(address: string, signal: AbortSignal): Promise<string> {
    try {
      const r = await this.cfg.fetcher(address, { signal, maxBytes: 512 * 1024, headers: { accept: 'text/plain' } })
      if (r.status >= 200 && r.status < 300) return r.body.toString('utf8').replace(/\0/g, '').slice(0, MOST_RULES)
      if (r.status >= 400 && r.status < 500 && r.status !== 429) return ''
    } catch (e) {
      if (!(e instanceof OutboundError)) throw e
      if (e.why === 'inside-address') throw new NotDoneError('inside-address')
      if (e.why === 'not-found') throw new NotDoneError('no-such-site')
    }
    throw new NotDoneError('page-not-reached')
  }

  async clean(): Promise<void> {
    await this.cfg.db.tx((q) => q(`DELETE FROM "CoworkerSite" WHERE "usedAt" < $1::timestamptz`, new Date(this.now() - KEEP_MS).toISOString()))
  }
}

const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((done, fail) => {
  const stop = (): void => { clearTimeout(timer); fail(new NotDoneError('page-too-slow')) }
  const timer = setTimeout(() => { signal.removeEventListener('abort', stop); done() }, ms)
  if (signal.aborted) stop()
  else signal.addEventListener('abort', stop, { once: true })
})

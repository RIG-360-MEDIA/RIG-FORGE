/**
 * What the lab itself holds against a play on a site that is not ours: one form, one yes, one send, and no other page.
 * It stands beside our own rules and replaces none of them, so a fault in them cannot send twice or wander off.
 */
import type { BrowserContext, Frame, Request } from '@playwright/test'

/** Where Forge's own rules turn a send to that has no yes yet: a name that exists nowhere, answered inside the browser. Nothing has left. */
const HELD = 'https://forge-stopped.invalid/'
const plain = (address: string): string => address.split('#')[0]!
const isPage = (r: Request): boolean => {
  if (!r.isNavigationRequest() || !/^https?:/.test(r.url())) return false
  let frame: Frame
  // A tab that is only just opening has no frame yet: that is a page too.
  try { frame = r.frame() } catch { return true }
  return frame.parentFrame() === null
}

export class OneForm {
  readonly answers: string[] = []
  readonly odd: string[] = []
  /** Sends that Forge's rules held back before they left the browser. */
  held = 0
  private readonly seen = new WeakSet<BrowserContext>()
  private given = false
  private shut = false

  /** `pages`: the only addresses that may be opened. `to`: where the form is sent. */
  constructor(private readonly o: { pages: readonly string[]; to: string }) {}

  allows(address: string): boolean { return this.o.pages.includes(plain(address)) }
  /** One yes in a play. A second one is refused, whatever the card says. */
  yes(): boolean { const first = !this.given; this.given = true; return first && !this.shut }

  /** `stop` closes the browser: it is called at the first page that is not on the list. */
  watch(ctx: BrowserContext, stop: () => Promise<void>): void {
    if (this.seen.has(ctx)) return
    this.seen.add(ctx)
    ctx.on('request', (r) => {
      if (this.shut || !isPage(r) || this.allows(r.url())) return
      if (plain(r.url()) === HELD) { this.held++; return }
      this.shut = true
      this.odd.push(`another page was asked for: ${r.method()} ${r.url()}`.slice(0, 300))
      void stop().catch(() => {})
    })
    ctx.on('response', (r) => {
      if (r.request().method() === 'GET' || plain(r.url()) === HELD || (r.status() === 307 && plain(r.headers().location ?? '') === HELD)) return
      const at = `${r.request().method()} ${r.url()} ${r.status()}`.slice(0, 300)
      if (r.status() !== 200 || plain(r.url()) !== this.o.to) { this.odd.push(at); return }
      // From here on nothing more leaves for this play. Before the first answer our own rules hold the send, and must be the only ones to.
      void ctx.route('**/*', async (route) => {
        if (route.request().method() === 'GET') return route.fallback()
        this.odd.push(`a second send was stopped: ${route.request().method()} ${route.request().url()}`.slice(0, 300))
        return route.abort()
      }).catch(() => {})
      void r.text().then((t) => { this.answers.push(t) }, () => { this.odd.push(`${at}: its text could not be read`) })
    })
  }
}

/**
 * Sign-ins of the person, as the browser holds them: cookies and what the site keeps in the page's own store. They come in
 * for one job's person and go out only when that person has just signed in and wants it kept. Never written to disk here.
 */
import type { BrowserContext } from '@playwright/test'
import { z } from 'zod'

const MOST = 200
const cookie = z.object({ name: z.string().max(500), value: z.string().max(8_000), domain: z.string().max(300), path: z.string().max(1_000), expires: z.number(), httpOnly: z.boolean(), secure: z.boolean(), sameSite: z.enum(['Strict', 'Lax', 'None']) })
export const signInShape = z.strictObject({ site: z.string().max(300), origin: z.string().max(400), cookies: z.array(cookie).max(MOST), store: z.record(z.string().max(500), z.string().max(100_000)) })
export type SignIn = z.infer<typeof signInShape>

const belongs = (domain: string, host: string): boolean => { const d = domain.replace(/^\./, '').toLowerCase(); return host === d || host.endsWith(`.${d}`) }

/** Only what this one site gets: nothing of any other site the person passed. */
export async function takeSignIn(ctx: BrowserContext, address: string): Promise<SignIn | null> {
  const u = URL.canParse(address) ? new URL(address) : null
  if (!u || !/^https?:$/.test(u.protocol)) return null
  const cookies = (await ctx.cookies([u.href])).filter((c) => belongs(c.domain, u.hostname)).slice(0, MOST).map((c) => cookie.parse(c))
  const page = ctx.pages().find((p) => { try { return new URL(p.url()).origin === u.origin } catch { return false } })
  const store = (await page?.evaluate('Object.fromEntries(Object.entries(localStorage).slice(0, 100).filter(([k, v]) => k.length <= 500 && v.length <= 100000))').catch(() => null)) as Record<string, string> | null
  if (cookies.length === 0 && Object.keys(store ?? {}).length === 0) return null
  return { site: u.hostname.toLowerCase(), origin: u.origin, cookies, store: store ?? {} }
}

/** Puts a kept sign-in back. A cookie for any other site than the one it was kept for is left out. */
export async function putSignIn(ctx: BrowserContext, s: SignIn): Promise<void> {
  const now = Date.now() / 1000
  const good = s.cookies.filter((c) => belongs(c.domain, s.site) && (c.expires === -1 || c.expires > now))
  if (good.length > 0) await ctx.addCookies(good)
  const items = Object.entries(s.store)
  // The page's own store can only be filled on that very site, before its first script.
  if (items.length > 0) await ctx.addInitScript(({ origin, all }) => { if (location.origin === origin) for (const [k, v] of all) if (localStorage.getItem(k) === null) localStorage.setItem(k, v) }, { origin: s.origin, all: items })
}

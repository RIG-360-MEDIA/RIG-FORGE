import { expect, type BrowserContext, type Page } from '@playwright/test'

import { as } from './api'
import { BASE_URL } from './env'
import type { Org, Persona } from './fixtures'

/** Put a fixture persona's session cookie into a browser context. */
export async function signIn(context: BrowserContext, org: Org, who: Persona): Promise<void> {
  const s = await as(org, who)
  const value = s.cookie.match(/forge-token=([^;]+)/)![1]
  const u = new URL(BASE_URL)
  await context.addCookies([{ name: 'forge-token', value, domain: u.hostname, path: '/', httpOnly: true, sameSite: 'Lax', secure: false }])
}

/** Collects page errors, console errors and 5xx responses while a page is used. */
export function watch(page: Page) {
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    const t = m.text()
    // Browser noise that is not the app's fault.
    if (/favicon|Failed to load resource: the server responded with a status of (401|403|404|503)|Download the React DevTools|net::ERR_ABORTED|service worker/i.test(t)) return
    problems.push(`console: ${t.slice(0, 200)}`)
  })
  page.on('response', (r) => {
    if (r.status() < 500 || !r.url().startsWith(BASE_URL)) return
    // The sandbox server has no file storage, so screenshots and chat media answer 503.
    if (r.status() === 503 && /\/api\/(issues|chat)\/media\//.test(r.url())) return
    problems.push(`HTTP ${r.status()} ${r.url().replace(BASE_URL, '')}`)
  })
  return problems
}

/** Wait until the page has settled (network quiet, spinners gone). */
export async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 45_000 }).catch(() => undefined)
  await page.waitForTimeout(800)
}

export async function expectNoCrash(page: Page): Promise<void> {
  const body = (await page.locator('body').innerText()).slice(0, 4000)
  expect(body, 'error boundary or crash text on the page').not.toMatch(/Application error|Unhandled Runtime Error|Something went wrong|Internal Server Error/i)
}

export async function horizontalOverflow(page: Page): Promise<{ scrollWidth: number; width: number; culprits: string[] }> {
  return page.evaluate(() => {
    const width = window.innerWidth
    const culprits: string[] = []
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      const r = (el as HTMLElement).getBoundingClientRect()
      if (r.width > 0 && r.right > width + 1 && getComputedStyle(el as HTMLElement).position !== 'fixed') {
        // Skip elements inside a horizontal scroller, which is allowed to be wider.
        let p = (el as HTMLElement).parentElement
        let scrolled = false
        while (p) {
          const ox = getComputedStyle(p).overflowX
          if (ox === 'auto' || ox === 'scroll' || ox === 'hidden') { scrolled = true; break }
          p = p.parentElement
        }
        if (!scrolled) culprits.push(`${el.tagName.toLowerCase()}${(el as HTMLElement).className && typeof (el as HTMLElement).className === 'string' ? '.' + (el as HTMLElement).className.split(' ').slice(0, 2).join('.') : ''} right=${Math.round(r.right)}`)
      }
    }
    return { scrollWidth: document.documentElement.scrollWidth, width, culprits: culprits.slice(0, 5) }
  })
}

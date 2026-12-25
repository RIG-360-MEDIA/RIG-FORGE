/** The page's way to the coworkers' own browser. Off unless this installation names one, so the page shows no picture. */
import type { NextRequest, NextResponse } from 'next/server'
import type { z } from 'zod'

import { BrowserDoor, BrowserDoorError } from './browser-door'
import { SiteSignIns } from './browser-signins'
import { BrowserView, type Viewer } from './browser-view'
import { refused, route, type Coworkers } from './web'

const place = (): { url: string; privateKey: string } | null => {
  const [url, privateKey] = [process.env.COWORKERS_BROWSER_URL ?? '', process.env.COWORKERS_BROWSER_WEB_KEY ?? '']
  return /^https?:\/\/[^/@]+\/?$/.test(url) && privateKey !== '' ? { url, privateKey } : null
}
export const signInsOf = (c: Pick<Coworkers, 'db'>): SiteSignIns => new SiteSignIns({ db: c.db, secret: process.env.FIELD_ENCRYPTION_KEY ?? '' })

/** Not this person's job and no such job look the same. `bytesUpTo`: the body is a file, not JSON. */
export function browserRoute<B>(schema: z.ZodType<B> | undefined, work: (v: BrowserView, who: Viewer, body: B, request: NextRequest) => Promise<unknown | null>, bytesUpTo = 0): ReturnType<typeof route<B>> {
  return route<B>(async (c, body, _params, request): Promise<NextResponse | unknown> => {
    const p = place()
    try {
      return (await work(new BrowserView({ db: c.db, door: p && new BrowserDoor('web', p), signIns: signInsOf(c) }), { orgId: c.who.orgId, userId: c.who.userId }, body, request)) ?? refused('not-found', 404)
    } catch (e) {
      if (e instanceof BrowserDoorError) return refused(e.why, e.why === 'no-own-browser' ? 404 : 409)
      throw e
    }
  }, schema, bytesUpTo)
}

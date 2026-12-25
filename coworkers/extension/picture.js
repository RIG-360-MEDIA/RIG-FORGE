/** A picture of the page for the coworker, what stands at a place of it, and a press exactly there. */
import * as guard from './guard.js'
import { shotOf } from './wheel.js'

const stop = (why) => Object.assign(new Error(why), { notDone: true })
/** Where the window stands on the page, and how big it is. When it moved, a place on the picture means something else. */
const SPOT = '[scrollX, scrollY, innerWidth, innerHeight].map(Math.round).join(" ")'
const PLACED = 900_500

export async function seeOf(tab, item) {
  const [main] = await guard.framesOf(tab)
  if (item) {
    await guard.lookIn(tab, item.frame, `globalThis.forge.items.get(${Number(item.n)})?.scrollIntoView({ block: 'center', behavior: 'instant' })`)
    await new Promise((r) => setTimeout(r, 400))
  }
  const spot = await guard.lookIn(tab, main, SPOT)
  const picture = await shotOf(tab)
  if ((await guard.lookIn(tab, main, SPOT)) !== spot) throw stop('page-moved')
  return { picture, spot }
}

/** What stands there: the number of the thing, when it has one. Places count from 0 to 1000 each way. */
export async function standsAt(tab, items, spot, x, y) {
  const [main] = await guard.framesOf(tab)
  const got = await guard.lookIn(tab, main, `(() => { if (${SPOT} !== ${JSON.stringify(String(spot))}) return 'moved';
    const px = ${Number(x)} / 1000 * innerWidth, py = ${Number(y)} / 1000 * innerHeight; let e = document.elementFromPoint(px, py); while (e?.shadowRoot) { const i = e.shadowRoot.elementFromPoint(px, py); if (!i || i === e) break; e = i }
    if (!e) return null; const f = globalThis.forge; f.items.set(${PLACED}, e); f.names.set(${PLACED}, '');
    let n = null; for (const [k, v] of f.items) if (k < ${PLACED} && (v === e || v.contains(e))) n = k; return { n, x: px, y: py, frame: /^I?FRAME$/.test(e.tagName) } })()`)
  if (got === 'moved') throw stop('page-moved')
  if (!got) throw stop('nothing-stands-there')
  // Inside a part of the page from elsewhere we cannot tell what stands there.
  if (got.frame) throw stop('nothing-stands-there')
  const i = got.n === null ? null : items.get(got.n)
  return { n: i?.n ?? null, name: i?.name ?? null, kind: i?.kind ?? null, at: { n: PLACED, frame: main, place: { x: got.x, y: got.y } } }
}

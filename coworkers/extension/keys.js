/** Two keys a coworker may use: Enter in a search field, and Esc for a box that lies over the page. */
import { forHands, framesOf, lookIn } from './guard.js'

const CODES = { Enter: 13, Escape: 27 }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** `item`: the field the key goes to; without one it goes to the page. Our own key is told to the page's watch, or it would count as the person's. */
export async function pressKey(tabId, key, item = null) {
  const frames = item ? [item.frame] : await framesOf(tabId)
  const ours = (v) => Promise.all(frames.map((f) => lookIn(tabId, f, `void (globalThis.forge.expect = ${v})`).catch(() => {})))
  if (item) await lookIn(tabId, item.frame, `globalThis.forge.items.get(${Number(item.n)}).focus()`)
  await ours('{ el: null, key: true }')
  const t = forHands.stateOf(tabId)
  if (t) t.ours = true
  try {
    for (const type of ['keyDown', 'keyUp']) await forHands.send(tabId, 'Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: CODES[key], ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) })
    await wait(400)
  } finally { if (t) t.ours = false; await ours('null') }
}

/**
 * Wrong turns are no part of a way of working. What a person did and at once took back is left out before the steps are sent:
 * a page opened by mistake and left again, a tick set and taken away. Taken over from divemakeup (internal/skills/recorder.go,
 * collapse of undo detours, web-casa/divemakeup f767e2d). There the picture of the screen tells that all is as before; here
 * the page's address and the name of the box do. Whoever stayed longer, did something there, or said why, meant it.
 */
const SOON_MS = 4_000
const same = (a, b) => a.address !== undefined && a.address === b.address
const OTHER = { tick: 'untick', untick: 'tick' }

export function withoutDetours(steps) {
  const out = []
  for (const s of steps) {
    out.push(s)
    for (let n = out.length; n !== (n = takenBack(out)); );
  }
  return out
}
/** Shortens the list by what its last step undid. Gives its new length. */
function takenBack(out) {
  const [last, before, press, from] = [out.at(-1), out.at(-2), out.at(-3), out.at(-4)]
  if (before === undefined || last.at - before.at > SOON_MS) return out.length
  if (OTHER[last.how] === before.how && last.what === before.what && last.where === before.where && same(last, before)) out.splice(-2)
  // Pressed something, a page came, and at once back to where the press was.
  else if (last.how === 'open' && last.came === 'back' && before.how === 'open' && press?.how === 'press' && same(press, last) && !same(before, last)) out.splice(-3)
  // The same without a press: an address typed by mistake.
  else if (last.how === 'open' && last.came === 'back' && before.how === 'open' && before.came === 'typed' && press && same(press, last) && from !== undefined) out.splice(-2)
  return out.length
}

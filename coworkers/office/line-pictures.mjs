/**
 * Words that a page shows but its text does not hold: some programs put half a line into the file as a small picture. Every
 * reader of text leaves them out without a word, and a rule then begins in the middle. Here such places are found, marked
 * in the text, and laid on one sheet under their numbers, so that a model that sees can read them.
 */
import { writeJpeg } from './jpeg.mjs'
import { no } from './parts.mjs'
import { Paper } from './pixels.mjs'
import { drawnOn, layable, openPdf, reader, picturesOn } from './scan.mjs'
import { sign, wideOf } from './signs.mjs'

/** In points of the page: as high as a line of words, and long enough for some letters. */
const [LOW, HIGH, LONG] = [5, 40, 22]
const MOST = 40
const boxOf = (m) => { const [xs, ys] = [[m[4], m[4] + m[0], m[4] + m[2], m[4] + m[0] + m[2]], [m[5], m[5] + m[1], m[5] + m[3], m[5] + m[1] + m[3]]]; const [x, y] = [Math.min(...xs), Math.min(...ys)]; return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y } }
const level = (m) => m[0] > 0 && Math.abs(m[1]) < 0.02 * m[0] && Math.abs(m[2]) < 0.02 * Math.abs(m[3])

/** Pictures as high as a line, those of one line together. From top to bottom, then from left to right. */
function linesOf(found) {
  const small = found.filter((f) => level(f.m)).map((f) => ({ f, ...boxOf(f.m) })).filter((b) => b.h >= LOW && b.h <= HIGH && b.w >= 2).sort((a, b) => a.x - b.x)
  const lines = []
  for (const b of small) {
    const at = lines.find((l) => Math.abs(l.y - b.y) < 0.4 * b.h && Math.abs(l.h - b.h) < 0.5 * b.h && b.x - (l.x + l.w) < 1.2 * b.h)
    if (at) { at.w = Math.max(at.w, b.x + b.w - at.x); at.of.push(b.f) } else lines.push({ x: b.x, y: b.y, w: b.w, h: b.h, of: [b.f] })
  }
  const long = lines.filter((l) => l.w >= LONG && l.w > 1.5 * l.h)
  // A photo cut into strips: they lie on each other without the least gap.
  const joins = (a, b) => a !== b && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.y + a.h - b.y) < 0.2
  return long.filter((l) => !(long.some((o) => joins(l, o)) && long.some((o) => joins(o, l))) && !(long.some((o) => joins(l, o)) !== long.some((o) => joins(o, l)) && l.w > 300 && l.h < 9))
    .sort((a, b) => b.y - a.y || a.x - b.x)
}
/** With words of the text on it, it is the ground of a line and not the line itself, or a scan with its words laid over it. */
const under = (l, items) => items.reduce((n, i) => (i.y + i.h / 2 > l.y && i.y < l.y + l.h * 0.8 ? n + Math.max(0, Math.min(l.x + l.w, i.x + i.w) - Math.max(l.x, i.x)) : n), 0) > 0.2 * l.w

/** The places of one page, each with its number. `items`: the pieces of its text as `{ x, y, w, h }`. */
export async function linePictures(page, items) {
  const { found } = await picturesOn(page, await reader())
  return linesOf(found).map((l, i) => ({ no: i + 1, x: l.x, y: l.y, w: l.w, h: l.h })).filter((l) => !under(l, items)).slice(0, MOST)
}
/** A letterhead stands at the same place on page after page: it is no part of the text. */
export function withoutRepeated(pages) {
  const sign_ = (l) => [l.x, l.y, l.w, l.h].map(Math.round).join(' ')
  const n = new Map()
  for (const p of pages) for (const s of new Set(p.map(sign_))) n.set(s, (n.get(s) ?? 0) + 1)
  return pages.map((p) => p.filter((l) => n.get(sign_(l)) < 3))
}

/** The numbered lines of a page on one sheet, one under the other. */
export async function lineSheet(bytes, number, numbers) {
  const { P, doc } = await openPdf(bytes, false)
  if (number < 1 || number > doc.numPages) no('no-such-page')
  const page = await doc.getPage(number)
  const lines = linesOf((await picturesOn(page, P)).found).map((l, i) => ({ ...l, no: i + 1 })).filter((l) => numbers.includes(l.no))
  if (lines.length === 0) return { is: 'empty' }
  const dot = 5
  const head = Math.max(...lines.map((l) => wideOf(l.no, dot))) + 24
  const scale = Math.min(3.4, (2200 - head) / Math.max(...lines.map((l) => l.w)))
  const rows = lines.map((l) => Math.max(dot * 7, Math.ceil(l.h * scale)) + 22)
  const paper = new Paper(Math.ceil(head + Math.max(...lines.map((l) => l.w)) * scale) + 12, rows.reduce((a, b) => a + b, 0))
  let top = 0
  let some = false
  for (const [i, l] of lines.entries()) {
    for (const f of l.of) {
      const from = layable(await drawnOn(page, f), f)
      if (!from) continue
      some = true
      // From points of the page (up is up) to points of this sheet (down is down).
      const [a, b, c, d, e, g] = f.m
      paper.lay(from, [a * scale, -b * scale, c * scale, -d * scale, head + (e - l.x) * scale, top + 11 + (l.y + l.h - g) * scale])
    }
    sign(paper, l.no, 6, top + 11, dot)
    top += rows[i]
  }
  return some ? { is: 'picture', type: 'jpg', bytes: writeJpeg(paper, 92) } : { is: 'unreadable' }
}

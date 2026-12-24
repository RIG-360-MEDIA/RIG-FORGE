/** Several pictures on one sheet, each with its number, so that a model that takes one picture at a time can compare them. */
import { writeJpeg } from './jpeg.mjs'
import { no } from './parts.mjs'
import { HELD, Paper, pictureSize } from './pixels.mjs'
import { opened } from './scan.mjs'

const LONG_SIDE = 2400
const HEAD = 56
const GAP = 16
/** The numbers, three points wide and five high. */
const SIGNS = { 1: ['010', '110', '010', '010', '111'], 2: ['110', '001', '010', '100', '111'], 3: ['110', '001', '010', '001', '110'], 4: ['101', '101', '111', '001', '001'] }

function mark(paper, n, x0, y0) {
  const put = (x, y, w, h, c) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) paper.rgb.fill(c, (j * paper.width + i) * 3, (j * paper.width + i) * 3 + 3) }
  put(x0, y0 + 4, 40, HEAD - 8, 0)
  SIGNS[n].forEach((row, j) => [...row].forEach((on, i) => { if (on === '1') put(x0 + 8 + i * 8, y0 + 8 + j * 8, 8, 8, 255) }))
}

/** In rows of `across`: how much larger each picture can be drawn, all of them equally high in the end. */
function plan(sizes, across) {
  const down = Math.ceil(sizes.length / across)
  const [w, h] = [Math.floor((LONG_SIDE - GAP * (across - 1)) / across), Math.floor((LONG_SIDE - (GAP + HEAD) * down) / down)]
  const placed = sizes.map((s) => { const k = Math.min(1, w / s.width, h / s.height); return { w: Math.max(1, Math.round(s.width * k)), h: Math.max(1, Math.round(s.height * k)) } })
  const wide = Array.from({ length: across }, (_, c) => Math.max(40, ...placed.filter((_, i) => i % across === c).map((p) => p.w)))
  const high = Array.from({ length: down }, (_, r) => Math.max(...placed.filter((_, i) => Math.floor(i / across) === r).map((p) => p.h)))
  return { across, placed, wide, high, area: placed.reduce((n, p) => n + p.w * p.h, 0) }
}
const upTo = (list, n) => list.slice(0, n).reduce((a, b) => a + b, 0)

export async function beside(pictures) {
  if (pictures.length < 2 || pictures.length > 4) no('two-to-four-pictures')
  const sizes = pictures.map((p) => pictureSize(p))
  const best = sizes.map((_, i) => plan(sizes, i + 1)).reduce((a, b) => (b.area > a.area ? b : a))
  const paper = new Paper(upTo(best.wide, best.across) + GAP * (best.across - 1), upTo(best.high, best.high.length) + HEAD * best.high.length + GAP * (best.high.length - 1))
  for (const [i, bytes] of pictures.entries()) {
    const [c, r] = [i % best.across, Math.floor(i / best.across)]
    const [x, y] = [upTo(best.wide, c) + GAP * c, upTo(best.high, r) + (HEAD + GAP) * r]
    const { w, h } = best.placed[i]
    mark(paper, i + 1, x, y)
    const [a, b, d, e, f, g] = HELD[sizes[i].turn](w, h)
    paper.lay(await opened(bytes, sizes[i]), [a, b, d, e, f + x, g + y + HEAD])
  }
  return { type: 'jpg', bytes: writeJpeg(paper, 88), width: paper.width, height: paper.height, across: best.across }
}

/**
 * A part of a picture, larger. Taken over from three programs: the exact edges from opensky (app/screen-sample.js, 6fb9c87),
 * the square around a point that is moved and never made smaller at an edge from openSkydive (locate.py `fine_box`, c793ee7),
 * and the smooth enlarging from divemakeup (zoom_crop.go, f767e2d).
 */
import { writeJpeg } from './jpeg.mjs'
import { no } from './parts.mjs'
import { HELD, Paper, pictureSize } from './pixels.mjs'
import { opened } from './scan.mjs'

const LONG_SIDE = 1280
const MOST_TIMES = 4
const LEAST = 16

/** From 0 to 1000 each way to points of the picture: both edges inside what was asked. */
function boxOf(size, { x, y, w, h }) {
  const left = Math.ceil((size.width * x) / 1000)
  const top = Math.ceil((size.height * y) / 1000)
  return { left, top, width: Math.floor((size.width * (x + w)) / 1000) - left, height: Math.floor((size.height * (y + h)) / 1000) - top }
}
function around(size, { x, y, side }) {
  const [width, height] = [Math.min(side, size.width), Math.min(side, size.height)]
  const at = (p, whole, part) => Math.min(Math.max(0, Math.round((p * whole) / 1000 - part / 2)), whole - part)
  return { left: at(x, size.width, width), top: at(y, size.height, height), width, height }
}

function larger(from, times) {
  const paper = new Paper(Math.max(1, Math.round(from.width * times)), Math.max(1, Math.round(from.height * times)))
  const near = (d, most) => { const s = Math.min(Math.max(0, (d + 0.5) / times - 0.5), most); const i = Math.floor(s); return [i, Math.min(i + 1, most), s - i] }
  for (let y = 0; y < paper.height; y++) {
    const [y0, y1, fy] = near(y, from.height - 1)
    for (let x = 0; x < paper.width; x++) {
      const [x0, x1, fx] = near(x, from.width - 1)
      for (let c = 0; c < 3; c++) {
        const p = (i, j) => from.rgb[(j * from.width + i) * 3 + c]
        paper.rgb[(y * paper.width + x) * 3 + c] = (p(x0, y0) * (1 - fx) + p(x1, y0) * fx) * (1 - fy) + (p(x0, y1) * (1 - fx) + p(x1, y1) * fx) * fy
      }
    }
  }
  return paper
}

/** `region`: what is really in it, from 0 to 1000 of the whole picture. `whole`: it is nearly the whole picture anyway. */
export async function closeup(bytes, part) {
  const size = pictureSize(bytes)
  const box = part.side === undefined ? boxOf(size, part) : around(size, part)
  if (!(box.width >= LEAST && box.height >= LEAST && box.left >= 0 && box.top >= 0 && box.left + box.width <= size.width && box.top + box.height <= size.height)) no('no-such-part')
  const cut = new Paper(box.width, box.height)
  const [a, b, c, d, e, f] = HELD[size.turn](size.width, size.height)
  cut.lay(await opened(bytes, size), [a, b, c, d, e - box.left, f - box.top])
  const times = Math.min(MOST_TIMES, LONG_SIDE / Math.max(box.width, box.height))
  const shown = times > 1.01 ? larger(cut, times) : cut
  const share = (n, all) => (n * 1000) / all
  return {
    type: 'jpg', bytes: writeJpeg(shown, 90), whole: box.width * box.height > size.width * size.height * 0.6,
    region: { x: share(box.left, size.width), y: share(box.top, size.height), w: share(box.width, size.width), h: share(box.height, size.height) },
  }
}

/** Pictures as bytes: what kind, how big. Nothing here trusts what a picture says about itself further than its size. */
import { inflateSync } from 'node:zlib'

import { no } from './parts.mjs'

/** { type, width, height, turn }: `turn` is how a camera held it, 1 to 8, as it is written in JPEG files. */
export function pictureSize(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (b.length > 24 && v.getUint32(0) === 0x89504e47) return checked({ type: 'png', width: v.getUint32(16), height: v.getUint32(20), turn: 1 })
  if (b[0] !== 0xff || b[1] !== 0xd8) return no('not-a-picture')
  let turn = 1
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) { i++; continue }
    const m = b[i + 1]
    if (m === 0xff || m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += m === 0xff ? 1 : 2; continue }
    const n = v.getUint16(i + 2)
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) { const s = { type: 'jpg', width: v.getUint16(i + 7), height: v.getUint16(i + 5), parts: b[i + 9], turn }; return checked(turn > 4 ? { ...s, width: s.height, height: s.width } : s) }
    if (m === 0xe1) turn = heldAs(b, v, i + 4, i + 2 + n) ?? turn
    if (m === 0xda) break
    i += 2 + n
  }
  return no('not-a-picture')
}
const checked = (s) => (s.width > 0 && s.height > 0 && s.width <= 30_000 && s.height <= 30_000 ? s : no('not-a-picture'))
function heldAs(b, v, from, to) {
  if (to > b.length || String.fromCharCode(...b.slice(from, from + 4)) !== 'Exif') return null
  const top = from + 6
  const little = b[top] === 0x49
  const first = top + v.getUint32(top + 4, little)
  if (first + 2 > to) return null
  const n = v.getUint16(first, little)
  for (let k = 0; k < n && first + 2 + k * 12 + 12 <= to; k++) { const at = first + 2 + k * 12; if (v.getUint16(at, little) === 0x0112) { const t = v.getUint16(at + 8, little); return t >= 1 && t <= 8 ? t : null } }
  return null
}

const MOST_POINTS = 100_000_000
/** The points of a PNG on white paper: { width, height, rgb }. */
export function readPng(bytes) {
  const { width, height } = pictureSize(bytes)
  const b = Buffer.from(bytes)
  const [depth, kind, woven] = [b[24], b[25], b[28]]
  const per = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[kind]
  if (!per || ![1, 2, 4, 8, 16].includes(depth) || width * height > MOST_POINTS) no('this-picture-cannot-be-opened')
  const data = []
  let colours = null
  let clear = null
  for (let i = 8; i + 12 <= b.length;) {
    const n = b.readUInt32BE(i)
    const name = b.toString('latin1', i + 4, i + 8)
    const part = b.subarray(i + 8, i + 8 + n)
    if (name === 'IDAT') data.push(part); else if (name === 'PLTE') colours = part; else if (name === 'tRNS') clear = part; else if (name === 'IEND') break
    i += 12 + n
  }
  // Seven small pictures woven into one, or one picture.
  const passes = woven ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]]
  const sizes = passes.map(([x, y, dx, dy]) => { const [w, h] = [Math.ceil((width - x) / dx), Math.ceil((height - y) / dy)]; return { x, y, dx, dy, w, h, line: w > 0 && h > 0 ? Math.ceil((w * per * depth) / 8) : 0 } }).filter((p) => p.line > 0)
  const need = sizes.reduce((n, p) => n + p.h * (p.line + 1), 0)
  let raw
  try { raw = inflateSync(Buffer.concat(data), { maxOutputLength: need + 1024 }) } catch { no('this-picture-cannot-be-opened') }
  if (raw.length < need) no('this-picture-cannot-be-opened')
  const rgb = new Uint8Array(width * height * 3).fill(255)
  const back = Math.max(1, Math.ceil((per * depth) / 8))
  const most = (1 << Math.min(depth, 8)) - 1
  let at = 0
  for (const p of sizes) {
    let above = new Uint8Array(p.line)
    for (let y = 0; y < p.h; y++) {
      const how = raw[at++]
      const line = raw.subarray(at, at + p.line)
      at += p.line
      if (how > 0) for (let i = 0; i < p.line; i++) {
        const a = i >= back ? line[i - back] : 0
        const u = above[i]
        const c = i >= back ? above[i - back] : 0
        const g = a + u - c
        line[i] += how === 1 ? a : how === 2 ? u : how === 3 ? (a + u) >> 1 : Math.abs(g - a) <= Math.abs(g - u) && Math.abs(g - a) <= Math.abs(g - c) ? a : Math.abs(g - u) <= Math.abs(g - c) ? u : c
      }
      above = line
      const one = (x, k) => (depth === 8 ? line[x * per + k] : depth === 16 ? line[(x * per + k) * 2] : (line[(x * depth) >> 3] >> (8 - depth - ((x * depth) & 7))) & most)
      for (let x = 0; x < p.w; x++) {
        const v = one(x, 0)
        let [r, g, bl, a] = kind === 3 ? [colours?.[v * 3] ?? 0, colours?.[v * 3 + 1] ?? 0, colours?.[v * 3 + 2] ?? 0, clear?.[v] ?? 255] : per >= 3 ? [v, one(x, 1), one(x, 2), per === 4 ? one(x, 3) : 255] : [v, v, v, per === 2 ? one(x, 1) : 255]
        if (kind === 0 && depth < 8) r = g = bl = (v * 255) / most
        if (a < 255) [r, g, bl] = [r, g, bl].map((c) => (c * a + 255 * (255 - a)) / 255)
        const o = ((p.y + y * p.dy) * width + p.x + x * p.dx) * 3
        rgb[o] = r; rgb[o + 1] = g; rgb[o + 2] = bl
      }
    }
  }
  return { width, height, rgb }
}

/** White paper on which pictures are laid, each with the place and the turn it has on its page. */
export class Paper {
  constructor(width, height) { this.width = width; this.height = height; this.rgb = new Uint8Array(width * height * 3).fill(255) }
  /**
   * `m` takes the square from 0 to 1 (up is up) to points of the paper, counted from its top left.
   * `at(x, y, out)` gives one point of the picture as red, green, blue and how solid it is, 0 to 1.
   */
  lay({ width, height, at }, m) {
    const [a, b, c, d, e, f] = m
    const det = a * d - b * c
    if (!Number.isFinite(det) || Math.abs(det) < 1e-9) return
    const xs = [e, e + a, e + c, e + a + c]
    const ys = [f, f + b, f + d, f + b + d]
    const [x0, x1] = [Math.max(0, Math.floor(Math.min(...xs))), Math.min(this.width, Math.ceil(Math.max(...xs)))]
    const [y0, y1] = [Math.max(0, Math.floor(Math.min(...ys))), Math.min(this.height, Math.ceil(Math.max(...ys)))]
    // How many points of the picture fall on one of the paper: all of them count, or thin letters would break.
    const n = Math.min(8, Math.max(1, Math.ceil(Math.max((Math.abs(d) * width + Math.abs(b) * height) / Math.abs(det), (Math.abs(c) * width + Math.abs(a) * height) / Math.abs(det)) - 0.05)))
    const got = [0, 0, 0, 0]
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      let r = 0
      let g = 0
      let bl = 0
      let solid = 0
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const px = x + (i + 0.5) / n - e
        const py = y + (j + 0.5) / n - f
        const u = (d * px - c * py) / det
        const v = (a * py - b * px) / det
        if (u < 0 || v < 0 || u >= 1 || v >= 1) continue
        at(Math.floor(u * width), Math.min(height - 1, Math.floor((1 - v) * height)), got)
        r += got[0] * got[3]; g += got[1] * got[3]; bl += got[2] * got[3]; solid += got[3]
      }
      if (solid === 0) continue
      const o = (y * this.width + x) * 3
      const rest = 1 - solid / (n * n)
      this.rgb[o] = r / (n * n) + this.rgb[o] * rest; this.rgb[o + 1] = g / (n * n) + this.rgb[o + 1] * rest; this.rgb[o + 2] = bl / (n * n) + this.rgb[o + 2] * rest
    }
  }
  /** Nothing on it but white: the back of a page that went through the scanner. */
  get empty() {
    let dark = 0
    for (let i = 1; i < this.rgb.length; i += 3) if (this.rgb[i] < 170) dark++
    return dark < (this.width * this.height) / 20_000
  }
}
export const pointsOf = ({ width, height, rgb }) => ({ width, height, at: (x, y, out) => { const i = (y * width + x) * 3; out[0] = rgb[i]; out[1] = rgb[i + 1]; out[2] = rgb[i + 2]; out[3] = 1 } })
/** How a camera held the picture, as places on the paper (EXIF 1 to 8). `w` and `h` are the paper's, the right way up. */
export const HELD = {
  1: (w, h) => [w, 0, 0, -h, 0, h], 2: (w, h) => [-w, 0, 0, -h, w, h], 3: (w, h) => [-w, 0, 0, h, w, 0], 4: (w, h) => [w, 0, 0, h, 0, 0],
  5: (w, h) => [0, h, -w, 0, w, 0], 6: (w, h) => [0, h, w, 0, 0, 0], 7: (w, h) => [0, -h, w, 0, 0, h], 8: (w, h) => [0, -h, -w, 0, w, h],
}

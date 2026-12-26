/**
 * Pages that are only a picture: scans, photos, faxes. The picture is taken out of the PDF as a person would see it (one
 * picture or many strips, turned, black on nothing), so that a model that sees can read it. A picture file goes the same
 * way: turned the right way up and not larger than needed. Nothing here reads words.
 */
import { no } from './parts.mjs'
import { writeJpeg } from './jpeg.mjs'
import { HELD, Paper, pictureSize, pointsOf, readPng } from './pixels.mjs'

/** Small print of a page of A4 can still be read at this size; more only costs the model time. */
const LONG_SIDE = 2200
const AS_IT_IS = 2600
const MOST_BYTES = 6 * 1024 * 1024
/** Less of the page than this under pictures, and lines on it: a drawing with a logo. */
const SMALL = 0.03

const PDF = 'pdf-parse/lib/pdf.js/v1.10.100/build/pdf.js'
/** This reader hands a JPEG over as an address to an `Image`, which only a browser has. Ours just keeps the address. */
class Address { set src(v) { this.address = v; queueMicrotask(() => this.onload?.()) } }

export async function reader() {
  const { default: P } = await import(PDF)
  // Its settings live in an object of their own. The bytes of a JPEG come inside the address, not behind it.
  Object.assign(P.PDFJS ?? P, { disableWorker: true, disableCreateObjectURL: true, disableFontFace: true })
  globalThis.Image ??= Address
  return P
}
export async function openPdf(bytes, native) {
  const P = await reader()
  const doc = await P.getDocument({ data: new Uint8Array(bytes), nativeImageDecoderSupport: native ? 'display' : 'none' }).promise.catch(() => no('cannot-be-opened'))
  return { P, doc }
}

const times = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]]

/** Every picture of a page with its place, and whether lines or words are drawn on it too. */
export async function picturesOn(page, P) {
  const { fnArray, argsArray } = await page.getOperatorList()
  const O = P.OPS
  const found = []
  let [m, fill, hidden, lines, words] = [[1, 0, 0, 1, 0, 0], [0, 0, 0], 0, false, false]
  const kept = []
  const white = () => fill.every((c) => c > 245)
  const add = (what, matrix = m) => { if (hidden === 0) found.push({ ...what, m: matrix }) }
  for (let i = 0; i < fnArray.length; i++) {
    const a = argsArray[i]
    switch (fnArray[i]) {
      case O.save: kept.push([m, fill]); break
      case O.restore: if (kept.length > 0) [m, fill] = kept.pop(); break
      case O.transform: m = times(m, a); break
      case O.paintFormXObjectBegin: kept.push([m, fill]); if (Array.isArray(a[0]) && a[0].length === 6) m = times(m, a[0]); break
      case O.paintFormXObjectEnd: if (kept.length > 0) [m, fill] = kept.pop(); break
      // What only says how see-through something is, is no picture of its own.
      case O.beginGroup: if (hidden > 0 || a[0]?.smask) hidden++; break
      case O.endGroup: if (hidden > 0) hidden--; break
      case O.setFillRGBColor: fill = [a[0], a[1], a[2]]; break
      case O.stroke: case O.closeStroke: case O.fillStroke: case O.eoFillStroke: case O.closeFillStroke: case O.closeEOFillStroke: case O.shadingFill: lines = true; break
      case O.fill: case O.eoFill: if (!white()) lines = true; break
      case O.showText: case O.showSpacedText: case O.nextLineShowText: case O.nextLineSetSpacingShowText: words = true; break
      case O.paintJpegXObject: add({ id: a[0], jpeg: true }); break
      case O.paintImageXObject: add({ id: a[0] }); break
      case O.paintImageXObjectRepeat: for (let k = 0; k < a[3].length; k += 2) add({ id: a[0] }, times(m, [a[1], 0, 0, a[2], a[3][k], a[3][k + 1]])); break
      case O.paintInlineImageXObject: add({ data: a[0] }); break
      case O.paintInlineImageXObjectGroup: for (const x of a[1]) add({ data: { ...a[0], part: x } }, times(m, x.transform)); break
      case O.paintImageMaskXObject: add({ data: a[0], ink: fill }); break
      case O.paintImageMaskXObjectGroup: for (const x of a[0]) add({ data: x, ink: fill }, times(m, x.transform)); break
      case O.paintImageMaskXObjectRepeat: for (let k = 0; k < a[3].length; k += 2) add({ data: a[0], ink: fill }, times(m, [a[1], 0, 0, a[2], a[3][k], a[3][k + 1]])); break
      default:
    }
  }
  return { found, lines, words }
}

/** Points to the paper: the page as it is shown, turned as it says. */
function shown(page) {
  const [x0, y0, x1, y1] = page.view
  const [w, h] = [Math.abs(x1 - x0), Math.abs(y1 - y0)]
  const turn = ((page.rotate % 360) + 360) % 360
  const [l, b] = [Math.min(x0, x1), Math.min(y0, y1)]
  const m = turn === 90 ? [0, 1, 1, 0, -b, -l] : turn === 180 ? [-1, 0, 0, 1, l + w, -b] : turn === 270 ? [0, -1, -1, 0, b + h, l + w] : [1, 0, 0, -1, -l, b + h]
  return { m, w: turn % 180 === 0 ? w : h, h: turn % 180 === 0 ? h : w, turn }
}
/** How much of the page lies under this picture, 0 to 1. What hangs over the edge does not count. */
function share(m, to) {
  const xs = [m[4], m[4] + m[0], m[4] + m[2], m[4] + m[0] + m[2]]
  const ys = [m[5], m[5] + m[1], m[5] + m[3], m[5] + m[1] + m[3]]
  const wide = Math.min(to.w, Math.max(...xs)) - Math.max(0, Math.min(...xs))
  const high = Math.min(to.h, Math.max(...ys)) - Math.max(0, Math.min(...ys))
  return wide > 0 && high > 0 ? (wide * high) / (to.w * to.h) : 0
}
const covered = (found, to) => Math.min(1, found.reduce((n, x) => n + share(times(to.m, x.m), to), 0))
/** A page with a few words of text on it, such as the stamp of a scanner program, that is a picture for the rest. */
export async function mostlyPicture(page) { const { found } = await picturesOn(page, await reader()); return found.length > 0 && covered(found, shown(page)) > 0.5 }
/** Any picture at all on the page. */
export async function hasPicture(page) { return (await picturesOn(page, await reader())).found.length > 0 }
/** What the reading program needs to know about a PDF so that pictures can be asked for later. */
export const forReading = async (bytes) => { await reader(); return { data: new Uint8Array(bytes), nativeImageDecoderSupport: 'display' } }

const objectOf = (page, id) => new Promise((done) => { page.objs.get(id, done) })
/** The points of one picture that `picturesOn` found, and what can be laid on paper of them. */
export const drawnOn = async (page, x) => x.data ?? await objectOf(page, x.id)
export const layable = (d, x) => (d?.data ? points(d, x.ink) : null)
/** One point of a picture as this reader gives it: one bit for black and white, or three or four bytes. */
function points(d, ink) {
  const { width, height, data, kind } = d
  if (ink) { const line = (width + 7) >> 3; return { width, height, at: (x, y, out) => { const on = !((data[y * line + (x >> 3)] ?? 255) & (128 >> (x & 7))); out[0] = ink[0]; out[1] = ink[1]; out[2] = ink[2]; out[3] = on ? 1 : 0 } } }
  if (kind === 1) { const line = (width + 7) >> 3; return { width, height, at: (x, y, out) => { out[0] = out[1] = out[2] = (data[y * line + (x >> 3)] ?? 255) & (128 >> (x & 7)) ? 255 : 0; out[3] = 1 } } }
  const n = kind === 3 ? 4 : 3
  const [ox, oy, all] = d.part ? [d.part.x, d.part.y, width] : [0, 0, width]
  return { width: d.part?.w ?? width, height: d.part?.h ?? height, at: (x, y, out) => { const i = ((oy + y) * all + ox + x) * n; out[0] = data[i] ?? 255; out[1] = data[i + 1] ?? 255; out[2] = data[i + 2] ?? 255; out[3] = n === 4 ? (data[i + 3] ?? 255) / 255 : 1 } }
}

const straight = (m) => m[0] > 0 && m[3] < 0 && Math.abs(m[1]) < 0.02 * m[0] && Math.abs(m[2]) < -0.02 * m[3]

/**
 * `{ is: 'picture', type, bytes }` for a page that is a picture; else `{ is: 'empty' | 'lines' | 'unreadable' }`.
 * 'lines' is a drawing made of lines: there is no picture in it that could be read.
 */
export async function pagePicture(bytes, number) {
  let { P, doc } = await openPdf(bytes, true)
  if (number < 1 || number > doc.numPages) no('no-such-page')
  let page = await doc.getPage(number)
  let on = await picturesOn(page, P)
  const to = shown(page)
  const much = covered(on.found, to)
  if (on.found.length === 0 || (on.lines && much < SMALL)) return { is: on.lines ? 'lines' : 'empty' }
  if (on.found.some((x) => x.jpeg)) {
    // One plain photo of the page: the same bytes as in the file, nothing lost.
    if (on.found.length === 1 && to.turn === 0 && straight(times(to.m, on.found[0].m))) {
      const raw = Buffer.from(String((await objectOf(page, on.found[0].id))?.address ?? '').split(',')[1] ?? '', 'base64')
      const size = raw.length > 0 && raw.length <= MOST_BYTES ? sizeOf(raw) : null
      if (size?.type === 'jpg' && size.turn === 1 && Math.max(size.width, size.height) <= AS_IT_IS) return { is: 'picture', type: 'jpg', bytes: new Uint8Array(raw), asItIs: true }
    }
    ;({ P, doc } = await openPdf(bytes, false))
    page = await doc.getPage(number)
    on = await picturesOn(page, P)
  }
  const laid = []
  for (const x of on.found) {
    const d = x.data ?? await objectOf(page, x.id)
    if (d?.data) laid.push({ from: points(d, x.ink), m: times(to.m, x.m) })
  }
  if (laid.length === 0) return { is: 'unreadable' }
  // As fine as the finest picture on it, but never more than what can be of use.
  const fine = Math.max(...laid.map(({ from, m }) => Math.max(from.width / Math.max(1, Math.hypot(m[0], m[1])), from.height / Math.max(1, Math.hypot(m[2], m[3])))))
  const scale = Math.min(LONG_SIDE / Math.max(to.w, to.h), Math.max(fine, 0.5))
  const paper = new Paper(Math.max(1, Math.round(to.w * scale)), Math.max(1, Math.round(to.h * scale)))
  for (const { from, m } of laid) paper.lay(from, m.map((v) => v * scale))
  return paper.empty ? { is: 'empty' } : { is: 'picture', type: 'jpg', bytes: writeJpeg(paper) }
}
const sizeOf = (raw) => { try { return pictureSize(raw) } catch { return null } }

/** Any picture as points. A JPEG is laid on a page first, because the PDF reader is the one that can open it. */
export async function opened(bytes, size = pictureSize(bytes)) {
  if (size.type === 'png') return pointsOf(readPng(bytes))
  const { PDFDocument } = await import('pdf-lib')
  const d = await PDFDocument.create()
  // A copy of its own: this program reads from the start of the memory behind the bytes, wherever they begin.
  const jpg = await d.embedJpg(new Uint8Array(bytes)).catch(() => no('this-picture-cannot-be-opened'))
  d.addPage([100, 100]).drawImage(jpg, { x: 0, y: 0, width: 100, height: 100 })
  const { P, doc } = await openPdf(await d.save(), false)
  const page = await doc.getPage(1)
  const [first] = (await picturesOn(page, P)).found
  const got = first?.id ? await objectOf(page, first.id) : null
  return got?.data ? points(got) : no('this-picture-cannot-be-opened')
}

/** A picture the right way up and no longer than `most` on its long side. One that is so already stays byte for byte. */
export async function upright(bytes, most = LONG_SIDE) {
  const size = pictureSize(bytes)
  const long = Math.max(size.width, size.height)
  if (size.turn === 1 && long <= Math.max(most, most === LONG_SIDE ? AS_IT_IS : 0) && bytes.length <= MOST_BYTES) return { type: size.type, bytes: new Uint8Array(bytes), width: size.width, height: size.height }
  const from = await opened(bytes, size)
  const scale = Math.min(1, most / long)
  const [w, h] = [Math.max(1, Math.round(size.width * scale)), Math.max(1, Math.round(size.height * scale))]
  const paper = new Paper(w, h)
  paper.lay(from, HELD[size.turn](w, h))
  return { type: 'jpg', bytes: writeJpeg(paper, 85), width: w, height: h }
}

/** Pictures and scanned PDFs made inside a test, the way scanners, fax programs and phones write them. */
import { deflateSync } from 'node:zlib'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { degrees, PDFDocument, PDFName, StandardFonts } from 'pdf-lib'

export interface Points { width: number; height: number; rgb: Uint8Array }
type Rgb = readonly [number, number, number]
export const RED: Rgb = [200, 30, 30]
export const BLUE: Rgb = [30, 40, 200]
export const BLACK: Rgb = [0, 0, 0]
/** White paper with blocks of one colour: [x, y, wide, high, colour]. */
export function drawn(width: number, height: number, blocks: ReadonlyArray<readonly [number, number, number, number, Rgb]>): Points {
  const rgb = new Uint8Array(width * height * 3).fill(255)
  for (const [bx, by, w, h, c] of blocks) for (let y = by; y < by + h; y++) for (let x = bx; x < bx + w; x++) rgb.set(c, (y * width + x) * 3)
  return { width, height, rgb }
}
/** Red in the top left, blue in the bottom right: any wrong turn or mirror shows. */
export const paper = (width = 400, height = 600): Points => drawn(width, height, [[0, 0, width / 4, height / 4, RED], [(width * 3) / 4, (height * 3) / 4, width / 4, height / 4, BLUE]])

const box = (name: string): Promise<Record<string, (...a: never[]) => unknown>> => import(pathToFileURL(path.join(process.cwd(), 'coworkers/office', name)).href) as Promise<Record<string, (...a: never[]) => unknown>>
export const jpeg = async (p: Points): Promise<Buffer> => Buffer.from((await box('jpeg.mjs')).writeJpeg!(p as never) as Uint8Array)
/** The colour at a place, in parts of the whole: 0 to 1 from the left and from the top. */
export async function colourAt(bytes: Uint8Array, places: ReadonlyArray<readonly [number, number]>): Promise<string[]> {
  const got = await (await box('scan.mjs')).opened!(bytes as never) as { width: number; height: number; at: (x: number, y: number, out: number[]) => void }
  return places.map(([u, v]) => { const out = [0, 0, 0, 0]; got.at(Math.floor(u * got.width), Math.floor(v * got.height), out); const [r, g, b] = out as [number, number, number]; return r > 180 && g > 180 && b > 180 ? 'white' : r > 120 && b < 100 ? 'red' : b > 120 && r < 100 ? 'blue' : r < 90 && g < 90 && b < 90 ? 'black' : `${out}` })
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const part = (name: string, data: Buffer): Buffer => {
  const body = Buffer.concat([Buffer.from(name, 'latin1'), data])
  let c = 0xffffffff
  for (const b of body) c = CRC[(c ^ b) & 255]! ^ (c >>> 8)
  const [n, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
  n.writeUInt32BE(data.length); sum.writeUInt32BE((c ^ 0xffffffff) >>> 0)
  return Buffer.concat([n, body, sum])
}
/** A PNG. `how`: which of the five ways each line is written in, to see that all are read. */
export function png(p: Points, how: (y: number) => number = () => 0, swell = 0): Buffer {
  const head = Buffer.alloc(13)
  head.writeUInt32BE(p.width, 0); head.writeUInt32BE(p.height, 4); head[8] = 8; head[9] = 2
  const line = p.width * 3
  const raw = Buffer.alloc((line + 1) * p.height + swell)
  const at = (x: number, y: number): number => (x < 0 || y < 0 ? 0 : p.rgb[y * line + x]!)
  for (let y = 0; y < p.height; y++) {
    const f = how(y)
    raw[y * (line + 1)] = f
    for (let x = 0; x < line; x++) {
      const [a, u, c] = [x < 3 ? 0 : at(x - 3, y), at(x, y - 1), x < 3 ? 0 : at(x - 3, y - 1)]
      const g = a + u - c
      const near = Math.abs(g - a) <= Math.abs(g - u) && Math.abs(g - a) <= Math.abs(g - c) ? a : Math.abs(g - u) <= Math.abs(g - c) ? u : c
      raw[y * (line + 1) + 1 + x] = (at(x, y) - [0, a, u, (a + u) >> 1, near][f]!) & 255
    }
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), part('IHDR', head), part('IDAT', deflateSync(raw)), part('IEND', Buffer.alloc(0))])
}
/** The same JPEG with a note from the camera on how it was held (1 to 8). */
export function held(jpg: Buffer, turn: number): Buffer {
  const exif = Buffer.concat([Buffer.from('Exif\0\0II*\0', 'latin1'), Buffer.from([8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, turn, 0, 0, 0, 0, 0, 0, 0])])
  return Buffer.concat([jpg.subarray(0, 2), Buffer.from([0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 255]), exif, jpg.subarray(2)])
}

export type Page =
  | { jpg: Buffer; turn?: 90 | 180 | 270; stamp?: string }
  | { png: Buffer; turn?: 90 | 180 | 270 }
  /** Several pictures under each other, as fax programs do. */
  | { strips: Buffer[] }
  /** One bit for each point, painted with ink on nothing. */
  | { ink: Points }
  /** Lines of 16 points from the top; `bits`: small pictures on it, in points from the bottom left. */
  | { text: string; bits?: Array<{ png: Buffer; x: number; y: number; w: number; h: number }> }
  /** A drawing, with a small logo in its corner if there is one. */
  | { lines: true; logo?: Buffer }
  | { empty: true }
export async function scanned(pages: readonly Page[]): Promise<Buffer> {
  const d = await PDFDocument.create()
  const font = await d.embedFont(StandardFonts.Helvetica)
  for (const x of pages) {
    const p = d.addPage([400, 600])
    const all = { x: 0, y: 0, width: 400, height: 600 }
    if ('turn' in x && x.turn) p.setRotation(degrees(x.turn))
    if ('jpg' in x) { p.drawImage(await d.embedJpg(new Uint8Array(x.jpg)), all); if (x.stamp) p.drawText(x.stamp, { x: 20, y: 10, size: 8, font }) }
    else if ('png' in x) p.drawImage(await d.embedPng(x.png), all)
    else if ('strips' in x) { const h = 600 / x.strips.length; for (const [i, s] of x.strips.entries()) p.drawImage(await d.embedPng(s), { x: 0, y: 600 - (i + 1) * h, width: 400, height: h }) }
    else if ('ink' in x) {
      const { width, height, rgb } = x.ink
      const line = (width + 7) >> 3
      const bits = Buffer.alloc(line * height, 255)
      for (let y = 0; y < height; y++) for (let i = 0; i < width; i++) if (rgb[(y * width + i) * 3]! < 128) bits[y * line + (i >> 3)]! &= ~(128 >> (i & 7))
      const mask = d.context.register(d.context.stream(deflateSync(bits), { Type: 'XObject', Subtype: 'Image', Width: width, Height: height, ImageMask: true, BitsPerComponent: 1, Filter: 'FlateDecode' }))
      p.node.setXObject(PDFName.of('Fax'), mask)
      const draw = d.context.register(d.context.flateStream('q 0 0 0 rg 400 0 0 600 0 0 cm /Fax Do Q'))
      p.node.addContentStream(draw)
    } else if ('text' in x) { let y = 560; for (const l of x.text.split('\n')) { p.drawText(l, { x: 40, y, size: 11, font }); y -= 16 } for (const b of x.bits ?? []) p.drawImage(await d.embedPng(b.png), { x: b.x, y: b.y, width: b.w, height: b.h }) }
    else if ('lines' in x) {
      for (let i = 0; i < 20; i++) p.drawLine({ start: { x: 20 + i * 15, y: 20 }, end: { x: 380 - i * 15, y: 580 }, thickness: 1 })
      if (x.logo) p.drawImage(await d.embedPng(x.logo), { x: 350, y: 10, width: 40, height: 40 })
    }
  }
  return Buffer.from(await d.save())
}

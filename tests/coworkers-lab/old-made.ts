/** Old Word and PowerPoint files, OpenDocument files and packed files, made inside a test after the layouts their makers published. */
import JSZip from 'jszip'
import * as XLSX from 'xlsx'

interface Cfb { utils: { cfb_new: () => object; cfb_add: (c: object, name: string, content: Buffer) => void } ; write: (c: object, o: { type: 'buffer' }) => Buffer }
const CFB = (XLSX as unknown as { CFB: Cfb }).CFB
export function oldOffice(parts: Readonly<Record<string, Buffer>>): Buffer {
  const c = CFB.utils.cfb_new()
  for (const [name, b] of Object.entries(parts)) CFB.utils.cfb_add(c, `/${name}`, b)
  return Buffer.from(CFB.write(c, { type: 'buffer' }))
}
const u16 = (...n: number[]): Buffer => { const b = Buffer.alloc(n.length * 2); n.forEach((x, i) => b.writeUInt16LE(x, i * 2)); return b }
const u32 = (...n: number[]): Buffer => { const b = Buffer.alloc(n.length * 4); n.forEach((x, i) => b.writeUInt32LE(x >>> 0, i * 4)); return b }

export type OldPara = string | { head: number; text: string } | { row: string[] }
/** Each paragraph is a piece of its own; plain letters take one byte, all others two, as Word saves them. `foot`: a footnote. */
export function oldWordFile(paras: readonly OldPara[], o: { locked?: boolean; foot?: string } = {}): Buffer {
  const runs: Array<{ text: string; style: number; look: number[] }> = []
  for (const p of paras) {
    if (typeof p === 'string') runs.push({ text: `${p}\r`, style: 0, look: [] })
    else if ('head' in p) runs.push({ text: `${p.text}\r`, style: p.head, look: [] })
    // In front of the sign for a table a longer one stands, whose length has to be known to step over it.
    else runs.push(...p.row.map((c) => ({ text: `${c}\x07`, style: 0, look: [0x0d, 0xc6, 3, 0, 0, 0, 0x16, 0x24, 1] })), { text: '\x07', style: 0, look: [0x16, 0x24, 1, 0x17, 0x24, 1] })
  }
  const main = runs.reduce((n, r) => n + r.text.length, 0)
  if (o.foot) runs.push({ text: `${o.foot}\r`, style: 0, look: [] })
  const START = 1536
  const places: number[] = []
  const texts: Buffer[] = []
  const thin = runs.map((r) => /^[\x00-\x7f\xa0-\xff]*$/.test(r.text))
  let at = START
  runs.forEach((r, i) => { const b = Buffer.from(r.text, thin[i] ? 'latin1' : 'utf16le'); places.push(at); texts.push(b); at += b.length })
  places.push(at)
  const pages: Buffer[] = []
  const firsts: number[] = []
  const EACH = 6
  for (let i = 0; i < runs.length; i += EACH) {
    const some = runs.slice(i, i + EACH)
    const page = Buffer.alloc(512)
    some.forEach((_, k) => page.writeUInt32LE(places[i + k]!, k * 4))
    page.writeUInt32LE(places[i + some.length]!, some.length * 4)
    let low = 510
    some.forEach((r, k) => {
      if (r.style === 0 && r.look.length === 0) return
      const body = [r.style & 255, r.style >> 8, ...r.look]
      const odd = body.length % 2 === 1
      const papx = Buffer.from(odd ? [(body.length + 1) / 2, ...body] : [0, body.length / 2, ...body])
      low = (low - papx.length) & ~1
      papx.copy(page, low)
      page[(some.length + 1) * 4 + k * 13] = low / 2
    })
    page[511] = some.length
    firsts.push(places[i]!)
    pages.push(page)
  }
  const pageAt = Math.ceil(at / 512)
  const doc = Buffer.alloc((pageAt + pages.length) * 512)
  doc.writeUInt16LE(0xa5ec, 0)
  doc.writeUInt16LE(0x200 | (o.locked ? 0x100 : 0), 10)
  doc.writeUInt16LE(14, 32)
  doc.writeUInt16LE(22, 62)
  doc.writeUInt32LE(main, 76)
  doc.writeUInt32LE(o.foot ? o.foot.length + 1 : 0, 80)
  Buffer.concat(texts).copy(doc, START)
  pages.forEach((p, i) => p.copy(doc, (pageAt + i) * 512))
  const cps = [0]
  for (const r of runs) cps.push(cps.at(-1)! + r.text.length)
  const plc = Buffer.concat([u32(...cps), ...runs.map((_, i) => Buffer.concat([u16(0), u32(thin[i] ? ((places[i]! * 2) | 0x40000000) : places[i]!), u16(0)]))])
  const clx = Buffer.concat([Buffer.from([1, 2, 0, 9, 9]), Buffer.from([2]), u32(plc.length), plc])
  const papx = Buffer.concat([u32(...firsts, at), u32(...pages.map((_, i) => pageAt + i))])
  const table = Buffer.concat([Buffer.alloc(16), clx, papx])
  doc.writeUInt32LE(16, 418)
  doc.writeUInt32LE(clx.length, 422)
  doc.writeUInt32LE(16 + clx.length, 258)
  doc.writeUInt32LE(papx.length, 262)
  return oldOffice({ WordDocument: doc, '1Table': table })
}

const rec = (type: number, body: Buffer, kind = 0, holds = false): Buffer => Buffer.concat([u16((kind << 4) | (holds ? 15 : 0), type), u32(body.length), body])
const words = (t: string): Buffer => (/^[\x00-\x7f]*$/.test(t) ? rec(0x0fa8, Buffer.from(t, 'latin1')) : rec(0x0fa0, Buffer.from(t, 'utf16le')))
/** `listed`: words in the list of slides, where the program keeps titles and points; `own`: words in boxes on the slide itself. */
export function oldSlidesFile(slides: ReadonlyArray<{ listed: string[]; own: string[] }>, o: { earlier?: string } = {}): Buffer {
  const parts: Buffer[] = []
  let at = 0
  const put = (b: Buffer): number => { parts.push(b); at += b.length; return at - b.length }
  const box = (t: string): Buffer => rec(0x040c, rec(0xf002, rec(0xf00d, words(t), 0, true), 0, true), 0, true)
  const save = (list: ReadonlyArray<{ listed: string[]; own: string[] }>, last: number): number => {
    const places = list.map((s) => put(rec(0x03ee, Buffer.concat(s.own.map(box)), 0, true)))
    const masters = rec(0x0ff0, Buffer.concat([rec(0x03f3, u32(99, 0, 0, 0, 0)), words('Click to edit the style')]), 1, true)
    const own = rec(0x0ff0, Buffer.concat(list.flatMap((s, i) => [rec(0x03f3, u32(i + 2, 0, 0, 256 + i, 0)), ...s.listed.map(words)])), 0, true)
    const doc = put(rec(0x03e8, Buffer.concat([masters, own]), 0, true))
    const persist = put(rec(0x1772, u32((((list.length + 1) << 20) | 1) >>> 0, doc, ...places)))
    return put(rec(0x0ff5, u32(256, 0, last, persist, 1, 10, 0)))
  }
  const first = o.earlier ? save(slides.map(() => ({ listed: [o.earlier!], own: [] })), 0) : 0
  const last = save(slides, first)
  return oldOffice({ 'PowerPoint Document': Buffer.concat(parts), 'Current User': rec(0x0ff6, Buffer.concat([u32(20, 0xe391c05f, last), u16(0, 1012), u32(0)])) })
}

export async function openDoc(kind: 'text' | 'presentation', body: string): Promise<Buffer> {
  const zip = new JSZip()
  zip.file('mimetype', `application/vnd.oasis.opendocument.${kind}`, { compression: 'STORE' })
  zip.file('META-INF/manifest.xml', '<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>')
  zip.file('content.xml', `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><office:body><office:${kind}>${body}</office:${kind}></office:body></office:document-content>`)
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

export async function zipOf(files: Readonly<Record<string, Buffer | string>>, stored = false): Promise<Buffer> {
  const zip = new JSZip()
  for (const [name, b] of Object.entries(files)) zip.file(name, b)
  return zip.generateAsync({ type: 'nodebuffer', compression: stored ? 'STORE' : 'DEFLATE' })
}
/** A new Office file with one more part: a small program. */
export async function withMacro(bytes: Uint8Array, folder: 'word' | 'xl' | 'ppt', macro = Buffer.from('Sub Auto_Open() never run this')): Promise<Buffer> {
  const zip = await JSZip.loadAsync(bytes)
  zip.file(`${folder}/vbaProject.bin`, macro)
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}
/** A ZIP that says of its only file that it is small, while it swells to `real` bytes. */
export async function liar(real: number, says: number): Promise<Buffer> {
  const b = await zipOf({ 'plan.txt': Buffer.alloc(real, 65) })
  for (let i = 0; i + 30 < b.length; i++) {
    const sig = b.readUInt32LE(i)
    if (sig === 0x04034b50) b.writeUInt32LE(says, i + 22)
    if (sig === 0x02014b50) b.writeUInt32LE(says, i + 24)
  }
  return b
}

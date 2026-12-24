/**
 * Reads the words of old Word and PowerPoint files (1997 to 2003). Their makers published how they are laid out; this
 * takes the words, headings and tables and leaves looks, pictures and macros alone. Part of the boxed program.
 */
import { no } from './parts.mjs'

/** The parts of an old Office file, by name. */
async function partsOf(bytes) {
  const all = await import('xlsx')
  const { CFB } = all.default ?? all
  let c
  try { c = CFB.read(bytes, { type: 'array' }) } catch { no('cannot-be-opened') }
  return (name) => { const f = CFB.find(c, `/${name}`); return f?.content ? new DataView(Uint8Array.from(f.content).buffer) : null }
}
const slice = (v, from, length) => (from < 0 || length < 0 || from + length > v.byteLength ? no('cannot-be-opened') : new Uint8Array(v.buffer, v.byteOffset + from, length))
const wide = new TextDecoder('utf-16le', { ignoreBOM: true })
const narrow = new TextDecoder('windows-1252')
const MOST = 2_000_000

/** What is known about each paragraph: the kind of heading, in a table or not, the end of a row. Sorted by where it stands in the file. */
function paragraphs(main, table) {
  const out = []
  const from = main.getUint32(258, true)
  const n = Math.floor((main.getUint32(262, true) - 4) / 8)
  if (n <= 0 || n > 100_000 || from + 4 + n * 8 > table.byteLength) return out
  for (let i = 0; i < n; i++) {
    const page = (table.getUint32(from + (n + 1) * 4 + i * 4, true) & 0x3fffff) * 512
    if (page + 512 > main.byteLength) continue
    const runs = main.getUint8(page + 511)
    for (let k = 0; k < runs && (runs + 1) * 4 + (k + 1) * 13 <= 511; k++) {
      const p = { from: main.getUint32(page + k * 4, true), to: main.getUint32(page + k * 4 + 4, true), style: 0, inTable: false, rowEnd: false }
      out.push(p)
      let at = main.getUint8(page + (runs + 1) * 4 + k * 13) * 2
      if (at === 0) continue
      const words = main.getUint8(page + at)
      const long = words === 0 ? main.getUint8(page + at + 1) * 2 : words * 2 - 1
      at += words === 0 ? 2 : 1
      const end = Math.min(512, at + long)
      if (at + 2 > end) continue
      p.style = main.getUint16(page + at, true)
      for (at += 2; at + 2 < end;) {
        const op = main.getUint16(page + at, true)
        const kind = op >> 13
        if (op === 0x2416) p.inTable = main.getUint8(page + at + 2) === 1
        if (op === 0x2417) p.rowEnd = main.getUint8(page + at + 2) === 1
        at += 2 + (kind === 6 ? (op === 0xd608 ? (at + 4 <= end ? main.getUint16(page + at + 2, true) + 1 : 512) : main.getUint8(page + at + 2) + 1) : [1, 1, 2, 4, 2, 2, 0, 3][kind])
      }
    }
  }
  return out.sort((a, b) => a.from - b.from)
}

export async function oldWord(bytes) {
  const get = await partsOf(bytes)
  const main = get('WordDocument') ?? no('cannot-be-opened')
  if (main.byteLength < 426) no('cannot-be-opened')
  // Word 95 and older keep their words in another way.
  if (main.getUint16(0, true) !== 0xa5ec) no('too-old-to-read')
  const flags = main.getUint16(10, true)
  if (flags & 0x100) no('locked-with-a-password')
  const table = get(flags & 0x200 ? '1Table' : '0Table') ?? no('cannot-be-opened')
  // The text lies in pieces; this list says where each one is and how its letters are written.
  let at = main.getUint32(418, true)
  const end = at + main.getUint32(422, true)
  if (end > table.byteLength) no('cannot-be-opened')
  while (at < end && table.getUint8(at) === 1) at += 3 + table.getUint16(at + 1, true)
  if (at >= end || table.getUint8(at) !== 2) no('cannot-be-opened')
  const n = Math.floor((table.getUint32(at + 1, true) - 4) / 12)
  at += 5
  if (n < 0 || at + 4 + n * 12 > table.byteLength) no('cannot-be-opened')
  const paras = paragraphs(main, table)
  const letters = []
  const places = []
  let size = 0
  for (let i = 0; i < n; i++) {
    const count = table.getUint32(at + (i + 1) * 4, true) - table.getUint32(at + i * 4, true)
    const where = table.getUint32(at + (n + 1) * 4 + i * 8 + 2, true)
    const thin = (where & 0x40000000) !== 0
    const from = thin ? (where & 0x3fffffff) >>> 1 : where
    if (count < 0 || (size += count) > MOST) no(count < 0 ? 'cannot-be-opened' : 'too-much-text')
    letters.push(thin ? narrow.decode(slice(main, from, count)) : wide.decode(slice(main, from, count * 2)))
    places.push({ cp: size - count, from, step: thin ? 1 : 2 })
  }
  const text = letters.join('')
  let piece = 0
  const placeOf = (i) => { while (places[piece + 1] && places[piece + 1].cp <= i) piece++; while (piece > 0 && places[piece].cp > i) piece--; const p = places[piece]; return p.from + (i - p.cp) * p.step }
  const paraAt = (place) => {
    let [lo, hi] = [0, paras.length - 1]
    while (lo <= hi) { const mid = (lo + hi) >> 1; const p = paras[mid]; if (place < p.from) hi = mid - 1; else if (place >= p.to) lo = mid + 1; else return p }
    return null
  }
  const written = (from, to) => {
    let out = ''
    let line = ''
    let fresh = true
    const field = []
    const put = (mark = '\n') => { out += `${line.replace(/(?: \| )+$/, (m) => ' | '.repeat(Math.max(0, m.length / 3 - 1)))}${mark}`; line = ''; fresh = true }
    for (let i = from; i < Math.min(to, text.length); i++) {
      const c = text.charCodeAt(i)
      if (c === 0x13) { field.push(true); continue }
      if (c === 0x14) { if (field.length > 0) field[field.length - 1] = false; continue }
      if (c === 0x15) { field.pop(); continue }
      if (field.includes(true)) continue
      const known = c === 0x07 || c === 0x0d || fresh ? paraAt(placeOf(i)) : null
      if (fresh) { fresh = false; if (known && !known.inTable && known.style >= 1 && known.style <= 9 && c >= 0x20) line += `${'#'.repeat(Math.min(6, known.style))} ` }
      if (c === 0x07) { if (known ? known.rowEnd : text.charCodeAt(i - 1) === 0x07) put(); else line += ' | ' }
      else if (c === 0x0d) { if (known?.inTable) line += ' '; else put() }
      else if (c === 0x0b || c === 0x0c) put()
      else if (c === 0x1e) line += '-'
      else if (c === 0xa0) line += ' '
      else if (c === 0x09 || c >= 0x20) line += text[i]
    }
    put('')
    return out.replace(/ +\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  }
  // After the text itself come footnotes, headers, comments and text boxes, one after the other.
  const long = [76, 80, 84, 92, 96, 100].map((o) => main.getUint32(o, true))
  let from = 0
  const [body, foot, , remarks, ends, boxes] = long.map((l) => { const t = l > 0 && l <= text.length ? written(from, from + l) : ''; from += l; return t })
  const more = [['footnotes', foot], ['notes at the end', ends], ['text boxes', boxes], ['comments', remarks]].filter(([, t]) => /[\p{L}\p{N}]/u.test(t)).map(([name, t]) => `\n\n(${name})\n${t}`)
  return { text: `${body}${more.join('')}`.trim(), notes: ['This is an old Word file: its words and tables were read, not its looks.', ...(remarks ? ['This document has comments.'] : [])] }
}

const DEEPEST = 40
/** The records of an old PowerPoint file lie one after the other, some inside others. */
function* records(v, from, to, deep = 0) {
  for (let at = from; at + 8 <= to;) {
    const about = v.getUint16(at, true)
    const size = v.getUint32(at + 4, true)
    if (at + 8 + size > to) return
    const r = { type: v.getUint16(at + 2, true), kind: about >> 4, from: at + 8, to: at + 8 + size }
    yield r
    if ((about & 15) === 15 && deep < DEEPEST) yield* records(v, r.from, r.to, deep + 1)
    at = r.to
  }
}
const [TEXT_WIDE, TEXT_THIN, SLIDE, LISTED, SLIDES] = [0x0fa0, 0x0fa8, 0x03ee, 0x03f3, 0x0ff0]

export async function oldSlides(bytes) {
  const get = await partsOf(bytes)
  if (get('EncryptedSummary')) no('locked-with-a-password')
  const v = get('PowerPoint Document') ?? no('cannot-be-opened')
  const user = get('Current User') ?? no('cannot-be-opened')
  if (user.byteLength < 20) no('cannot-be-opened')
  // Each saving adds to the file. From the last one backwards: where the newest state of each piece stands.
  const newest = new Map()
  const seen = new Set()
  let top = null
  for (let at = user.getUint32(16, true); at > 0 && at + 28 <= v.byteLength && !seen.has(at);) {
    seen.add(at)
    if (v.getUint16(at + 2, true) !== 0x0ff5) no('cannot-be-opened')
    if (v.getUint32(at + 4, true) >= 32 && at + 40 <= v.byteLength) no('locked-with-a-password')
    top ??= v.getUint32(at + 24, true)
    const list = v.getUint32(at + 20, true)
    if (list + 8 > v.byteLength) no('cannot-be-opened')
    const end = Math.min(v.byteLength, list + 8 + v.getUint32(list + 4, true))
    for (let p = list + 8; p + 4 <= end;) {
      const head = v.getUint32(p, true)
      p += 4
      for (let i = 0; i < head >>> 20 && p + 4 <= end; i++, p += 4) if (!newest.has((head & 0xfffff) + i)) newest.set((head & 0xfffff) + i, v.getUint32(p, true))
    }
    at = v.getUint32(at + 16, true)
  }
  const piece = (id) => { const at = newest.get(id); return at === undefined || at + 8 > v.byteLength ? null : { from: at + 8, to: Math.min(v.byteLength, at + 8 + v.getUint32(at + 4, true)), type: v.getUint16(at + 2, true) } }
  const said = (r) => (r.type === TEXT_WIDE ? wide.decode(slice(v, r.from, (r.to - r.from) & ~1)) : r.type === TEXT_THIN ? narrow.decode(slice(v, r.from, r.to - r.from)) : '').replace(/[\r\u000b]/g, '\n').replace(/[\u0000-\u0008\u000c\u000e-\u001f]/g, '').trim()
  const main = piece(top) ?? no('cannot-be-opened')
  const slides = []
  for (const list of records(v, main.from, main.to)) {
    if (list.type !== SLIDES || list.kind !== 0) continue
    for (const r of records(v, list.from, list.to)) {
      if (r.type === LISTED) {
        const own = piece(v.getUint32(r.from, true))
        slides.push({ said: [], own: own?.type === SLIDE ? [...records(v, own.from, own.to)].map(said).filter(Boolean) : [] })
      } else if (said(r)) slides.at(-1)?.said.push(said(r))
    }
  }
  if (slides.length === 0) no('cannot-be-opened')
  return { text: slides.map((s, n) => `[slide ${n + 1}]\n${[...s.said, ...s.own].join('\n')}`).join('\n\n'), pages: slides.length, notes: ['This is an old PowerPoint file: its words were read, not its looks. Tables come as single lines.'] }
}

/** Takes the words and the tables out of every kind of file Forge opens. Part of the boxed program. */
import { Buffer } from 'node:buffer'

import { oldSlides, oldWord } from './old-files.mjs'
import { openDocument } from './open-document.mjs'
import { linePictures, withoutRepeated } from './line-pictures.mjs'
import { OLD_NOTE, oldFonts, turned } from './old-hindi.mjs'
import { no, openZip, Parts } from './parts.mjs'
import { forReading, hasPicture, mostlyPicture } from './scan.mjs'
import { htmlTables, pdfTables, pipeTables, sheetTables, sheetText, slideTables, textTables } from './tables.mjs'
import { zipList } from './unzip.mjs'

const xmlText = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&')

/** Where each piece of text stands on its page, measured in points from the bottom left. Turned text is left out. */
const placed = (items) => items.filter((i) => i.str.trim() !== '' && Math.abs(i.transform[1]) < 0.01).map((i) => ({ text: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: Math.abs(i.transform[3]) }))
/** What stands between two pieces of text: a new line, the edge of a cell, a blank, or nothing. Without it "10" and "450" would be read as 10450. */
function between(a, b, text) {
  if (Math.abs(a.transform[5] - b.transform[5]) >= 2) return '\n'
  if (/\s$/.test(text) || /^\s/.test(b.str) || b.str === '') return ''
  const high = Math.abs(b.transform[3]) || Math.abs(b.transform[0]) || 10
  const gap = b.transform[4] - (a.transform[4] + a.width)
  return gap > high * 1.2 || gap < -high * 2 ? ' | ' : gap > high * 0.12 ? ' ' : ''
}
/** Text that runs off its page, and two texts on top of each other. */
function layoutOf(pages) {
  const off = []
  const over = []
  for (const [n, { view, items }] of pages.entries()) {
    const [x0, y0, x1, y1] = view
    for (const i of items) if (i.x + i.w > x1 + 2 || i.x < x0 - 2 || i.y + i.h > y1 + 2 || i.y < y0 - 2) off.push({ page: n + 1, text: i.text.slice(0, 200) })
    const rows = [...items].sort((a, b) => b.y - a.y).slice(0, 5000)
    rows.forEach((a, k) => {
      for (let j = k + 1; j < rows.length && a.y - rows[j].y < a.h; j++) {
        const b = rows[j]
        const wide = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
        const high = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
        // On one line the vowel signs of Hindi are drawn over their letters: there only longer pieces count.
        const least = Math.abs(a.y - b.y) < 1 ? 4 : 2
        if (Math.min(a.text.trim().length, b.text.trim().length) >= least && wide > 3 && wide > 0.15 * Math.min(a.w, b.w) && high > 0.45 * Math.min(a.h, b.h) && !over.some((o) => o.page === n + 1 && [o.a, o.b].some((t) => t === a.text.slice(0, 200) || t === b.text.slice(0, 200)))) over.push({ page: n + 1, a: a.text.slice(0, 200), b: b.text.slice(0, 200) })
      }
    })
  }
  return { off: off.slice(0, 20), over: over.slice(0, 20), blank: blanksOf(pages) }
}
/** Pages with nothing on them but what stands on every page: the letterhead, the foot, the number of the page. */
function blanksOf(pages) {
  const signs = pages.map((p) => new Set(p.items.filter((i) => i.text.trim() !== '').map((i) => `${i.text.replace(/\d+/g, '#').trim()}|${Math.round(i.y)}`)))
  const bare = pages.map((p, n) => !p.picture && [...signs[n]].every((s) => signs.every((o) => o.has(s))))
  return pages.length === 1 || bare.includes(false) ? bare.flatMap((b, n) => (b && (pages.length > 1 || signs[n].size === 0) ? [n + 1] : [])).slice(0, 20) : []
}

/** The slides in the order in which they are shown, which is not the order of their file names. */
async function slidesOf(bytes) {
  const parts = await Parts.open(bytes)
  const main = (await parts.links('')).find((l) => l.type === 'officeDocument')?.target ?? 'ppt/presentation.xml'
  const deck = await parts.text(main) ?? no('cannot-be-opened')
  const links = await parts.links(main)
  const names = [...deck.matchAll(/<(?:\w+:)?sldId\b[^>]*\s\w+:id="([^"]+)"/g)].map((m) => links.find((l) => l.id === m[1])?.target).filter((n) => n && parts.has(n))
  if (names.length === 0) no('cannot-be-opened')
  return Promise.all(names.map(async (n) => { const notes = (await parts.links(n)).find((l) => l.type === 'notesSlide')?.target; return { text: await parts.text(n), notes: notes && parts.has(notes) ? await parts.text(notes) : null } }))
}

/** Small programs inside an Office file. They are told, never opened. */
const MACROS = 'This file holds macros (small programs). Forge never opens or runs them.'
const macrosIn = (zip) => (Object.keys(zip.files).some((n) => /vbaProject\.bin$/.test(n)) ? [MACROS] : [])

/** Fewer letters than this on a page: it is looked at whether the page is a picture with a stamp on it. */
const FEW = 120
const LOOK_AT_THIN_MS = 6000
/** For finding words that are small pictures; the pages after that are taken as they are. */
const LOOK_FOR_LINES_MS = 20_000
/** Read as a mark by lib/coworkers/scans.ts, which puts the words in its place. */
const lineMark = (l) => `(words in a picture, not read yet: ${l.no})`

/** After which piece of the text each of these lines stands: on its own line the last one left of it, else the one above. -1: before all. */
function placesFor(lines, items) {
  const at = new Map()
  for (const l of lines) {
    let [best, far] = [-1, Infinity]
    for (const [i, t] of items.entries()) {
      if (t.str.trim() === '') continue
      const [x, y, h] = [t.transform[4], t.transform[5], Math.abs(t.transform[3]) || 10]
      const same = y > l.y - 0.4 * h && y < l.y + 0.7 * l.h
      // On the line and left of it: how far to the left. Above: always further than anything on the line.
      const d = same ? (x <= l.x ? l.x - x : Infinity) : y > l.y ? 10_000 + (y - l.y) * 100 - x / 100 : Infinity
      if (d <= far && d < Infinity) { far = d; best = i }
    }
    at.set(best, [...(at.get(best) ?? []), l])
  }
  return at
}
function textOf(items, lines, fonts = new Map()) {
  const at = placesFor(lines, items)
  const marks = (i) => (at.get(i) ?? []).map((l) => ` ${lineMark(l)}`).join('')
  // Pieces of one font that follow each other are turned together: a word is often cut in the middle.
  let [text, open, kind] = [marks(-1).trimStart(), '', null]
  const close = () => { text += turned(open, kind); open = '' }
  let last = null
  for (const [i, t] of items.entries()) {
    const gap = last === null ? (text ? '\n' : '') : between(last, t, open || text)
    const own = t.str.trim() === '' ? kind : fonts.get(t.fontName) ?? null
    if (own !== kind) { close(); kind = own }
    open += gap + t.str
    if (at.has(i)) { close(); text += marks(i) }
    last = t
  }
  close()
  return text
}
/** The fonts of a file whose words are kept in an old way, from all pages together. */
function oldFontsOf(pages) {
  const texts = new Map()
  for (const items of pages) { let last = null; for (const t of items) { const was = texts.get(t.fontName) ?? ''; texts.set(t.fontName, `${was}${last === null ? '\n' : last.fontName === t.fontName ? between(last, t, was) : ' '}${t.str}`); last = t } }
  return oldFonts(texts)
}
export const READ = {
  async pdf(bytes, { layout } = {}) {
    const { default: parse } = await import('pdf-parse/lib/pdf-parse.js')
    const pages = []
    const drawn = []
    // A plain array, not a Buffer: this reader cuts Buffers wrongly and then calls good files broken.
    const until = Date.now() + LOOK_AT_THIN_MS
    const linesUntil = Date.now() + LOOK_FOR_LINES_MS
    const small = new Map()
    const all = []
    const got = await parse(await forReading(bytes), {
      pagerender: async (page) => {
        const { items } = await page.getTextContent({ normalizeWhitespace: true })
        if (layout) drawn.push({ view: page.view, items: placed(items), picture: items.length < 60 && await hasPicture(page).catch(() => true) })
        all.push(items)
        let text = textOf(items, [])
        const few = text.replace(/[^\p{L}\p{N}]/gu, '').length
        if (few > 0 && few < FEW && Date.now() < until && await mostlyPicture(page).catch(() => false)) text = `${text.trim()}\n(most of this page is a picture that is not read yet)`
        else if (few > 0 && Date.now() < linesUntil) { const lines = await linePictures(page, placed(items)).catch(() => []); if (lines.length > 0) small.set(pages.length, { lines }) }
        pages.push(text)
        return ''
      },
    }).catch(() => no('cannot-be-opened'))
    const kept = withoutRepeated([...small.values()].map((s) => s.lines))
    const lines = new Map([...small.keys()].map((n, k) => [n, kept[k]]))
    const fonts = oldFontsOf(all)
    const has = (n) => fonts.size > 0 && all[n].some((t) => fonts.has(t.fontName))
    for (const [n, items] of all.entries()) if (lines.get(n)?.length > 0 || has(n)) { const tail = /\n\(most of this page[^\n]*$/.exec(pages[n])?.[0] ?? ''; pages[n] = textOf(items, lines.get(n) ?? [], fonts) + tail }
    const empty = pages.filter((p) => p.trim() === '').length
    return { text: pages.map((p, n) => `[page ${n + 1}]\n${p.trim() || '(no text on this page: a scan or a drawing)'}`).join('\n\n'), pages: got.numpages, notes: [...(empty > 0 ? [`${empty} of ${pages.length} pages hold no text, only pictures.`] : []), ...(fonts.size > 0 ? [OLD_NOTE] : [])], ...(layout ? { layout: layoutOf(drawn) } : {}) }
  },
  async docx(bytes) {
    const zip = await openZip(bytes)
    const { default: mammoth } = await import('mammoth')
    const { value } = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) }, { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) }).catch(() => no('cannot-be-opened'))
    const text = value.replace(/<\/(td|th)>\s*<(td|th)[^>]*>/g, ' | ').replace(/<li[^>]*>/g, '\n- ').replace(/<h(\d)[^>]*>/g, (_, n) => `\n${'#'.repeat(+n)} `).replace(/<br\s*\/?>|<\/(p|tr|h\d|table)>/g, '\n').replace(/<[^>]+>/g, '')
    const main = await zip.file('word/document.xml')?.async('string') ?? ''
    const notes = [/<w:(ins|del)\b/.test(main) ? 'This document has tracked changes that are not settled.' : '', /<w:vanish\s*\/>/.test(main) ? 'This document has hidden text.' : '', zip.file('word/comments.xml') ? 'This document has comments.' : '', ...macrosIn(zip)].filter(Boolean)
    return { text: xmlText(text).replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim(), notes }
  },
  xlsx: async (bytes) => sheetText(bytes, 'xlsx', macrosIn(await openZip(bytes))),
  xls: (bytes) => sheetText(bytes, 'xls', Buffer.from(bytes).includes(Buffer.from('_VBA_PROJECT', 'utf16le')) ? [MACROS] : []),
  ods: async (bytes) => sheetText(bytes, 'ods', macrosIn(await openZip(bytes))),
  doc: oldWord,
  ppt: oldSlides,
  odt: (bytes) => openDocument(bytes, false),
  odp: (bytes) => openDocument(bytes, true),
  zip: zipList,
  async pptx(bytes) {
    const slides = await slidesOf(bytes)
    const words = (x) => x.split(/<\/a:p>/).map((p) => [...p.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => xmlText(m[1])).join('')).filter(Boolean).join('\n')
    const out = slides.map((s, n) => {
      const said = s.notes ? words(s.notes).replace(/^\d+$/m, '').trim() : ''
      return `[slide ${n + 1}]\n${words(s.text)}${said ? `\n[notes] ${said}` : ''}`
    })
    return { text: out.join('\n\n'), pages: slides.length, notes: macrosIn(await openZip(bytes)) }
  },
  async txt(bytes) {
    const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
    return { text: new TextDecoder(wide).decode(bytes), notes: [] }
  },
}

/** The tables of a file, as rows of cells. */
export const TABLES = {
  xlsx: (bytes) => sheetTables(bytes, 'xlsx'),
  xls: (bytes) => sheetTables(bytes, 'xls'),
  ods: (bytes) => sheetTables(bytes, 'ods'),
  // Here the reader itself writes the cells of a row between upright lines.
  doc: async (bytes) => pipeTables((await READ.doc(bytes)).text),
  odt: async (bytes) => pipeTables((await READ.odt(bytes)).text),
  odp: async (bytes) => pipeTables((await READ.odp(bytes)).text),
  async docx(bytes) {
    await openZip(bytes)
    const { default: mammoth } = await import('mammoth')
    return htmlTables((await mammoth.convertToHtml({ buffer: Buffer.from(bytes) }, { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) }).catch(() => no('cannot-be-opened'))).value)
  },
  async pptx(bytes) {
    return (await slidesOf(bytes)).flatMap((s, n) => slideTables(s.text, n + 1))
  },
  async pdf(bytes) {
    const { default: parse } = await import('pdf-parse/lib/pdf-parse.js')
    const pages = []
    await parse(new Uint8Array(bytes), { pagerender: async (page) => { pages.push((await page.getTextContent({ normalizeWhitespace: true })).items); return '' } }).catch(() => no('cannot-be-opened'))
    const fonts = oldFontsOf(pages)
    return pdfTables(pages.map((items) => placed(items.map((t) => (fonts.has(t.fontName) ? { ...t, str: turned(t.str, fonts.get(t.fontName)) } : t)))))
  },
  txt: async (bytes) => textTables((await READ.txt(bytes)).text),
}

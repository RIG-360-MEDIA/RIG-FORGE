/**
 * Reads and makes documents. Runs as its own locked-down process with a time limit (see lib/coworkers/office.ts):
 * the files come from anywhere, so a bomb or a broken one ends this process and nothing else. It opens no address and
 * no other file than its fonts.
 */
import { Buffer } from 'node:buffer'
import { fileURLToPath } from 'node:url'

import { fits, htmlTables, markOpen, OPEN, pdfTables, slideTables, textTables, xlsxTables } from './tables.mjs'

const MAX_TEXT = 2_000_000
const MAX_UNPACKED = 200 * 1024 * 1024
const MAX_PARTS = 20_000
class Say extends Error {}
const no = (why) => { throw new Say(why) }
const cut = (t) => (t.length > MAX_TEXT ? no('too-much-text') : t)

/** Word, Excel and PowerPoint files are zips. What they claim to unpack to is checked before anything is unpacked. */
async function openZip(bytes) {
  const { default: JSZip } = await import('jszip')
  const zip = await JSZip.loadAsync(bytes).catch(() => no('cannot-be-opened'))
  const parts = Object.values(zip.files)
  const size = parts.reduce((n, p) => n + (p._data?.uncompressedSize ?? 0), 0)
  if (parts.length > MAX_PARTS || size > MAX_UNPACKED) no('too-big-inside')
  return zip
}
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
  return { off: off.slice(0, 20), over: over.slice(0, 20) }
}

const READ = {
  async pdf(bytes, { layout } = {}) {
    const { default: parse } = await import('pdf-parse/lib/pdf-parse.js')
    const pages = []
    const drawn = []
    // A plain array, not a Buffer: this reader cuts Buffers wrongly and then calls good files broken.
    const got = await parse(new Uint8Array(bytes), {
      pagerender: async (page) => {
        const { items } = await page.getTextContent({ normalizeWhitespace: true })
        if (layout) drawn.push({ view: page.view, items: placed(items) })
        let text = ''
        let last = null
        for (const i of items) { text += `${last === null ? '' : between(last, i, text)}${i.str}`; last = i }
        pages.push(text)
        return ''
      },
    }).catch(() => no('cannot-be-opened'))
    const empty = pages.filter((p) => p.trim() === '').length
    return { text: pages.map((p, n) => `[page ${n + 1}]\n${p.trim() || '(no text on this page: a scan or a drawing)'}`).join('\n\n'), pages: got.numpages, notes: empty > 0 ? [`${empty} of ${pages.length} pages hold no text, only pictures.`] : [], ...(layout ? { layout: layoutOf(drawn) } : {}) }
  },
  async docx(bytes) {
    const zip = await openZip(bytes)
    const { default: mammoth } = await import('mammoth')
    const { value } = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) }, { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) }).catch(() => no('cannot-be-opened'))
    const text = value.replace(/<\/(td|th)>\s*<(td|th)[^>]*>/g, ' | ').replace(/<li[^>]*>/g, '\n- ').replace(/<h(\d)[^>]*>/g, (_, n) => `\n${'#'.repeat(+n)} `).replace(/<br\s*\/?>|<\/(p|tr|h\d|table)>/g, '\n').replace(/<[^>]+>/g, '')
    const main = await zip.file('word/document.xml')?.async('string') ?? ''
    const notes = [/<w:(ins|del)\b/.test(main) ? 'This document has tracked changes that are not settled.' : '', /<w:vanish\s*\/>/.test(main) ? 'This document has hidden text.' : '', zip.file('word/comments.xml') ? 'This document has comments.' : ''].filter(Boolean)
    return { text: xmlText(text).replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim(), notes }
  },
  async xlsx(bytes) {
    const zip = await openZip(bytes)
    const X = await import('xlsx')
    let book
    try { book = X.read(await markOpen(zip, bytes), { type: 'array', cellFormula: true, cellHTML: false, sheetStubs: true, sheetRows: 20_000 }) } catch { no('cannot-be-opened') }
    const notes = []
    const text = book.SheetNames.map((name, n) => {
      if (book.Workbook?.Sheets?.[n]?.Hidden) notes.push(`The sheet "${name}" is hidden.`)
      const s = book.Sheets[name]
      const rows = new Map()
      for (const [at, c] of Object.entries(s)) {
        if (at.startsWith('!') || c.v === undefined && !c.f) continue
        const { r } = X.utils.decode_cell(at)
        rows.set(r, [...(rows.get(r) ?? []), `${at}: ${c.v === OPEN ? '(not worked out yet)' : c.w ?? c.v ?? ''}${c.f ? ` (=${c.f})` : ''}`])
      }
      return `[sheet ${name}]\n${[...rows.values()].map((r) => r.join(' | ')).join('\n')}`
    }).join('\n\n')
    return { text, notes }
  },
  async pptx(bytes) {
    const zip = await openZip(bytes)
    const number = (f) => +/(\d+)\.xml$/.exec(f)[1]
    const words = (x) => x.split(/<\/a:p>/).map((p) => [...p.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => xmlText(m[1])).join('')).filter(Boolean).join('\n')
    const slides = Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f)).sort((a, b) => number(a) - number(b))
    if (slides.length === 0) no('cannot-be-opened')
    const out = []
    for (const [n, f] of slides.entries()) {
      const notes = zip.file(`ppt/notesSlides/notesSlide${number(f)}.xml`)
      const said = notes ? words(await notes.async('string')).replace(/^\d+$/m, '').trim() : ''
      out.push(`[slide ${n + 1}]\n${words(await zip.file(f).async('string'))}${said ? `\n[notes] ${said}` : ''}`)
    }
    return { text: out.join('\n\n'), pages: slides.length, notes: [] }
  },
  async txt(bytes) {
    const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
    return { text: new TextDecoder(wide).decode(bytes), notes: [] }
  },
}

/** Formulas that fetch, start or reach outside the file. */
const OUTSIDE = /\b(WEBSERVICE|FILTERXML|HYPERLINK|IMAGE|RTD|CALL|REGISTER(\.ID)?|EXEC|DDE\w*|IMPORT\w+|SQL\.REQUEST|STOCKHISTORY|PY|COPILOT)\s*\(|\||\[|!\s*['"]?\w:\\|\\\\/i
const NAVY = '1F2937'

const MAKE = {
  async word({ title, blocks, letterhead }) {
    const d = await import('docx')
    const para = (text, o = {}) => new d.Paragraph({ ...o, children: text.split('\n').flatMap((t, i) => [...(i ? [new d.TextRun({ break: 1 })] : []), new d.TextRun(t)]) })
    const line = { style: d.BorderStyle.SINGLE, size: 4, color: 'BFBFBF' }
    const kids = blocks.flatMap((b) => {
      if (b.kind === 'heading') return [para(b.text, { heading: d.HeadingLevel[`HEADING_${b.level}`] })]
      if (b.kind === 'text') return [para(b.text)]
      if (b.kind === 'list') return b.items.map((t) => para(t, b.numbered ? { numbering: { reference: 'n', level: 0, instance: blocks.indexOf(b) } } : { bullet: { level: 0 } }))
      if (b.kind === 'page-break') return [new d.Paragraph({ children: [new d.PageBreak()] })]
      return [new d.Table({
        width: { size: 100, type: d.WidthType.PERCENTAGE },
        borders: { top: line, bottom: line, left: line, right: line, insideHorizontal: line, insideVertical: line },
        rows: b.rows.map((r, i) => new d.TableRow({ tableHeader: i === 0, cantSplit: true, children: r.map((t) => new d.TableCell({ margins: { top: 60, bottom: 60, left: 100, right: 100 }, shading: i === 0 ? { fill: 'F2F2F0', type: d.ShadingType.CLEAR, color: 'auto' } : undefined, children: [new d.Paragraph({ spacing: { after: 0 }, children: [new d.TextRun({ text: t, bold: i === 0 })] })] })) })),
      }), new d.Paragraph('')]
    })
    const doc = new d.Document({
      title, creator: 'RIG Forge',
      styles: {
        default: {
          document: { run: { font: 'Calibri', size: 22 }, paragraph: { spacing: { after: 120, line: 276 } } },
          heading1: { run: { size: 32, bold: true, color: NAVY }, paragraph: { spacing: { before: 280, after: 120 }, keepNext: true } },
          heading2: { run: { size: 26, bold: true, color: NAVY }, paragraph: { spacing: { before: 220, after: 80 }, keepNext: true } },
          heading3: { run: { size: 23, bold: true, color: NAVY }, paragraph: { spacing: { before: 180, after: 60 }, keepNext: true } },
          title: { run: { size: 44, bold: true, color: NAVY }, paragraph: { spacing: { after: 240 } } },
        },
      },
      numbering: { config: [{ reference: 'n', levels: [{ level: 0, format: d.LevelFormat.DECIMAL, text: '%1.', alignment: d.AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] }] },
      sections: [{
        properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1300, bottom: 1300, left: 1300, right: 1300 } } },
        headers: letterhead?.top ? { default: new d.Header({ children: [para(letterhead.top)] }) } : undefined,
        footers: { default: new d.Footer({ children: [...(letterhead?.bottom ? [para(letterhead.bottom)] : []), new d.Paragraph({ alignment: d.AlignmentType.RIGHT, children: [new d.TextRun({ size: 18, children: [d.PageNumber.CURRENT, ' / ', d.PageNumber.TOTAL_PAGES] })] })] }) },
        children: [...(title ? [para(title, { heading: d.HeadingLevel.TITLE })] : []), ...kids],
      }],
    })
    return d.Packer.toBuffer(doc)
  },
  async excel({ sheets }) {
    const X = await import('xlsx')
    const book = X.utils.book_new()
    /** Formulas whose answer nobody worked out: whoever opens the file does it. */
    const open = sheets.map(() => new Set())
    for (const [n, s] of sheets.entries()) {
      const w = {}
      let cols = 0
      s.rows.forEach((row, r) => row.forEach((v, c) => {
        cols = Math.max(cols, c + 1)
        const at = X.utils.encode_cell({ r, c })
        if (v === null || v === '') return
        if (typeof v === 'object' && v.formula === undefined) w[at] = { t: 'n', v: v.number, z: v.style }
        else if (typeof v === 'object') {
          if (OUTSIDE.test(v.formula)) no('formula-reaches-outside')
          const f = v.formula.replace(/^=/, '')
          if (typeof v.value === 'string') w[at] = { t: 's', v: v.value, f }
          else if (typeof v.value === 'boolean') w[at] = { t: 'b', v: v.value, f }
          else { w[at] = { t: 'n', v: v.value ?? 0, f }; if (typeof v.value !== 'number') open[n].add(at) }
          if (v.style) w[at].z = v.style
        } else w[at] = typeof v === 'number' ? { t: 'n', v } : typeof v === 'boolean' ? { t: 'b', v } : { t: 's', v }
      }))
      w['!ref'] = X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(s.rows.length - 1, 0), c: Math.max(cols - 1, 0) } })
      w['!cols'] = Array.from({ length: cols }, (_, c) => ({ wch: Math.min(60, Math.max(9, ...s.rows.slice(0, 500).map((r) => String(typeof r[c] === 'object' ? '' : r[c] ?? '').length + 2))) }))
      X.utils.book_append_sheet(book, w, s.name)
    }
    // The writer knows no styles: a bold first row that stays in view, and "work everything out when opened", are added here.
    const zip = await openZip(X.write(book, { type: 'array', bookType: 'xlsx' }))
    let bold = 1
    const edit = async (f, fn) => zip.file(f, fn(await zip.file(f).async('string')))
    await edit('xl/styles.xml', (x) => x
      .replace(/<fonts count="(\d+)">([\s\S]*?)<\/fonts>/, (_, n, all) => `<fonts count="${+n + 1}">${all}<font><b/><sz val="12"/><color theme="1"/><name val="Calibri"/><family val="2"/></font></fonts>`)
      .replace(/<cellXfs count="(\d+)">([\s\S]*?)<\/cellXfs>/, (_, n, all) => { bold = +n; return `<cellXfs count="${+n + 1}">${all}<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>` }))
    for (let n = 1; n <= sheets.length; n++) await edit(`xl/worksheets/sheet${n}.xml`, (x) => x
      .replace(/<sheetViews>[\s\S]*?<\/sheetViews>/, '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>')
      .replace(/(<c r="([A-Z]+\d+)"[^>]*><f>[^<]*<\/f>)<v>[^<]*<\/v>/g, (all, head, at) => (open[n - 1].has(at) ? head : all)) // no made-up answer
      .replace(/<row r="1"[\s\S]*?<\/row>/, (r) => r.replace(/<c r="/g, `<c s="${bold}" r="`)))
    await edit('xl/workbook.xml', (x) => (/<calcPr/.test(x) ? x.replace(/<calcPr[^>]*\/>/, '<calcPr fullCalcOnLoad="1"/>') : x.replace('</workbook>', '<calcPr fullCalcOnLoad="1"/></workbook>')))
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
  },
  async slides({ title, slides }) {
    const { default: P } = await import('pptxgenjs')
    const p = new (P.default ?? P)()
    p.layout = 'LAYOUT_WIDE'
    p.title = title
    const first = p.addSlide()
    first.addText(title, { x: 0.8, y: 2.6, w: 11.7, h: 1.6, fontSize: 40, bold: true, color: NAVY, fontFace: 'Calibri', fit: 'shrink', valign: 'middle' })
    for (const s of slides) {
      const n = p.addSlide()
      n.addText(s.title, { x: 0.6, y: 0.4, w: 12.1, h: 0.9, fontSize: 28, bold: true, color: NAVY, fontFace: 'Calibri', fit: 'shrink', valign: 'middle' })
      const table = s.table?.length > 0
      if (s.points.length > 0) n.addText(s.points.map((text) => ({ text, options: { bullet: true, breakLine: true } })), { x: 0.6, y: 1.5, w: table ? 5.2 : 12.1, h: 5.4, fontSize: table ? 16 : 20, color: '333333', fontFace: 'Calibri', valign: 'top', fit: 'shrink', paraSpaceAfter: 8 })
      if (table) n.addTable(s.table.map((r, i) => r.map((text) => ({ text, options: { bold: i === 0, fill: i === 0 ? { color: 'F2F2F0' } : undefined } }))), { x: s.points.length > 0 ? 6.1 : 0.6, y: 1.5, w: s.points.length > 0 ? 6.6 : 12.1, fontSize: 13, fontFace: 'Calibri', color: '333333', border: { type: 'solid', pt: 0.75, color: 'BFBFBF' }, autoPage: false })
      if (s.notes) n.addNotes(s.notes)
    }
    return p.write({ outputType: 'uint8array' })
  },
  async pdf({ title, blocks, letterhead }) {
    const R = await import('@react-pdf/renderer')
    const { createElement: h } = await import('react')
    const font = (n) => fileURLToPath(new URL(`../../lib/fonts/poppins/${n}`, import.meta.url))
    // One font carries both English and Hindi. For any other script it would print empty boxes, so that is refused.
    const all = JSON.stringify([title, blocks, letterhead])
    if (/[^\u0000-\u024F\u0900-\u097F\u200B-\u200D\u2010-\u2027\u2030-\u203A\u20AC\u20B9\u2122\u2190-\u2193\u2212\u2260\u2264\u2265\u00B0-\u00BE]/u.test(all)) no('pdf-cannot-show-these-letters')
    R.Font.register({ family: 'F', fonts: [{ src: font('Poppins-Regular.ttf') }, { src: font('Poppins-SemiBold.ttf'), fontWeight: 600 }] })
    R.Font.registerHyphenationCallback((w) => [w])
    const T = (style, text, o = {}) => h(R.Text, { style, ...o }, text)
    const size = { 1: 16, 2: 13, 3: 11.5 }
    const block = (b, k) => {
      if (b.kind === 'heading') return h(R.Text, { key: k, style: { fontSize: size[b.level], fontWeight: 600, lineHeight: 1.3, marginTop: 14, marginBottom: 8 }, minPresenceAhead: 40 }, b.text)
      if (b.kind === 'text') return h(R.Text, { key: k, style: { marginBottom: 8 }, minPresenceAhead: 40 }, b.text)
      if (b.kind === 'page-break') return h(R.View, { key: k, break: true })
      if (b.kind === 'list') return h(R.View, { key: k, style: { marginBottom: 8 } }, b.items.map((t, i) => h(R.View, { key: i, style: { flexDirection: 'row', marginBottom: 3 } }, T({ width: 22 }, b.numbered ? `${i + 1}.` : '•'), T({ flex: 1 }, t))))
      return h(R.View, { key: k, style: { marginBottom: 12, borderTop: '0.75 solid #BFBFBF', borderLeft: '0.75 solid #BFBFBF' } }, b.rows.map((r, i) => h(R.View, { key: i, wrap: false, style: { flexDirection: 'row', backgroundColor: i === 0 ? '#F2F2F0' : '#FFFFFF' } }, r.map((t, c) => h(R.View, { key: c, style: { flex: 1, padding: 5, borderRight: '0.75 solid #BFBFBF', borderBottom: '0.75 solid #BFBFBF' } }, T({ fontSize: 9, fontWeight: i === 0 ? 600 : 400 }, t))))))
    }
    return R.renderToBuffer(h(R.Document, { title, creator: 'RIG Forge', producer: 'RIG Forge' }, h(R.Page, { size: 'A4', style: { fontFamily: 'F', fontSize: 10, lineHeight: 1.5, paddingTop: 54, paddingBottom: 60, paddingHorizontal: 54, color: '#222222' } },
      letterhead?.top ? h(R.View, { fixed: true, style: { marginBottom: 14 } }, T({ fontSize: 9, color: '#555555' }, letterhead.top)) : null,
      title ? T({ fontSize: 22, fontWeight: 600, marginBottom: 14, lineHeight: 1.25 }, title) : null,
      blocks.map(block),
      // Measured from the top: measured from the bottom, this library puts it far off the page.
      h(R.View, { fixed: true, style: { position: 'absolute', top: 804, left: 54, right: 54, flexDirection: 'row' } },
        T({ flex: 1, fontSize: 8, color: '#666666' }, (letterhead?.bottom ?? '').replace(/\n/g, ' · ')),
        h(R.Text, { style: { width: 60, fontSize: 8, color: '#666666', textAlign: 'right' }, render: ({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}` })),
    )))
  },
}

/** The tables of a file, as rows of cells. */
const TABLES = {
  xlsx: async (bytes) => { const zip = await openZip(bytes); return xlsxTables(zip, bytes).catch(() => no('cannot-be-opened')) },
  async docx(bytes) {
    await openZip(bytes)
    const { default: mammoth } = await import('mammoth')
    return htmlTables((await mammoth.convertToHtml({ buffer: Buffer.from(bytes) }, { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) }).catch(() => no('cannot-be-opened'))).value)
  },
  async pptx(bytes) {
    const zip = await openZip(bytes)
    const number = (f) => +/(\d+)\.xml$/.exec(f)[1]
    const slides = Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f)).sort((a, b) => number(a) - number(b))
    return (await Promise.all(slides.map(async (f, n) => slideTables(await zip.file(f).async('string'), n + 1)))).flat()
  },
  async pdf(bytes) {
    const { default: parse } = await import('pdf-parse/lib/pdf-parse.js')
    const pages = []
    await parse(new Uint8Array(bytes), { pagerender: async (page) => { pages.push(placed((await page.getTextContent({ normalizeWhitespace: true })).items)); return '' } }).catch(() => no('cannot-be-opened'))
    return pdfTables(pages)
  },
  txt: async (bytes) => textTables((await READ.txt(bytes)).text),
}

async function loadPdf(bytes) {
  const L = await import('pdf-lib')
  try { return [L, await L.PDFDocument.load(bytes)] } catch { return no('cannot-be-opened') }
}
const chosen = (want, count) => { if (want.some((n) => n < 1 || n > count)) no('no-such-page'); return want.map((n) => n - 1) }

const PDF = {
  async merge(files) {
    const { PDFDocument } = await import('pdf-lib')
    const out = await PDFDocument.create()
    for (const f of files) { const [, d] = await loadPdf(f); for (const p of await out.copyPages(d, d.getPageIndices())) out.addPage(p) }
    return out.save()
  },
  async pages([file], { pages }) {
    const [L, d] = await loadPdf(file)
    const out = await L.PDFDocument.create()
    for (const p of await out.copyPages(d, chosen(pages, d.getPageCount()))) out.addPage(p)
    return out.save()
  },
  async rotate([file], { pages, turn }) {
    const [L, d] = await loadPdf(file)
    for (const n of chosen(pages ?? d.getPageIndices().map((i) => i + 1), d.getPageCount())) { const p = d.getPage(n); p.setRotation(L.degrees((p.getRotation().angle + turn) % 360)) }
    return d.save()
  },
  async mark([file], { text, numbers }) {
    const [L, d] = await loadPdf(file)
    const font = await d.embedFont(L.StandardFonts.HelveticaBold)
    if (text) try { font.encodeText(text) } catch { no('pdf-cannot-show-these-letters') }
    d.getPages().forEach((p, i) => {
      const { width, height } = p.getSize()
      if (text) {
        const size = Math.min(60, (Math.hypot(width, height) * 0.7) / font.widthOfTextAtSize(text, 1))
        const w = font.widthOfTextAtSize(text, size)
        p.drawText(text, { x: width / 2 - (w / 2) * Math.SQRT1_2, y: height / 2 - (w / 2) * Math.SQRT1_2, size, font, rotate: L.degrees(45), color: L.rgb(0.6, 0.6, 0.6), opacity: 0.35 })
      }
      if (numbers) { const t = `${i + 1} / ${d.getPageCount()}`; p.drawText(t, { x: width - 40 - font.widthOfTextAtSize(t, 9), y: 24, size: 9, font, color: L.rgb(0.3, 0.3, 0.3) }) }
    })
    return d.save()
  },
  async fill([file], { values }) {
    const [L, d] = await loadPdf(file)
    const form = d.getForm()
    for (const [name, v] of Object.entries(values)) {
      const f = form.getFieldMaybe(name) ?? no(`no-such-field: ${name.slice(0, 60)}`)
      try {
        if (f instanceof L.PDFTextField) f.setText(v)
        else if (f instanceof L.PDFCheckBox) { if (v === 'yes') f.check(); else if (v === 'no') f.uncheck(); else no('ticks-are-yes-or-no') }
        else if (f instanceof L.PDFDropdown || f instanceof L.PDFRadioGroup || f instanceof L.PDFOptionList) { if (!f.getOptions().includes(v)) no(`cannot-fill: ${name.slice(0, 60)}`); f.select(v) }
        else no(`cannot-fill: ${name.slice(0, 60)}`)
      } catch (e) { if (e instanceof Say) throw e; no(`cannot-fill: ${name.slice(0, 60)}`) }
    }
    return d.save().catch(() => no('pdf-cannot-show-these-letters'))
  },
}
async function fieldsOf(file) {
  const [L, d] = await loadPdf(file)
  return d.getForm().getFields().map((f) => ({
    name: f.getName(),
    type: f instanceof L.PDFTextField ? 'text' : f instanceof L.PDFCheckBox ? 'tick' : f instanceof L.PDFDropdown || f instanceof L.PDFRadioGroup || f instanceof L.PDFOptionList ? 'choice' : 'other',
    value: f instanceof L.PDFTextField ? f.getText() ?? '' : f instanceof L.PDFCheckBox ? (f.isChecked() ? 'yes' : 'no') : '',
    ...(typeof f.getOptions === 'function' ? { options: f.getOptions() } : {}),
  }))
}

/** What was taken out and put in, line by line (Myers). */
function compare(a, b) {
  const [x, y] = [a, b].map((t) => t.split('\n').map((l) => l.trim()).filter(Boolean))
  if (x.length > 20_000 || y.length > 20_000) no('too-much-text')
  const at = new Map([[1, 0]])
  const steps = []
  search: for (let d = 0; d <= x.length + y.length; d++) {
    if (d > 4000) no('too-different')
    steps.push(new Map(at))
    for (let k = -d; k <= d; k += 2) {
      let i = k === -d || (k !== d && (at.get(k - 1) ?? -1) < (at.get(k + 1) ?? -1)) ? at.get(k + 1) : at.get(k - 1) + 1
      let j = i - k
      while (i < x.length && j < y.length && x[i] === y[j]) { i++; j++ }
      at.set(k, i)
      if (i >= x.length && j >= y.length) break search
    }
  }
  const out = []
  let i = x.length
  let j = y.length
  for (let d = steps.length - 1; d > 0; d--) {
    const v = steps[d]
    const k = i - j
    const from = k === -d || (k !== d && (v.get(k - 1) ?? -1) < (v.get(k + 1) ?? -1)) ? k + 1 : k - 1
    const pi = v.get(from)
    const pj = pi - from
    while (i > pi && j > pj) { i--; j-- }
    out.push(i === pi ? { put: y[pj], line: pj + 1 } : { taken: x[pi], line: pi + 1 })
    i = pi
    j = pj
  }
  return out.reverse()
}

async function run(m) {
  if (m.do === 'read') { const r = await (READ[m.type] ?? no('cannot-read-this-type'))(m.bytes, { layout: m.layout === true }); cut(r.text); return r }
  if (m.do === 'tables') { const tables = await (TABLES[m.type] ?? no('cannot-read-this-type'))(m.bytes); return fits(tables) ? { tables } : no('too-much-text') }
  if (m.do === 'make') return { bytes: new Uint8Array(await MAKE[m.type](m.spec)) }
  if (m.do === 'pdf') return { bytes: new Uint8Array(await PDF[m.what](m.files, m.options)) }
  if (m.do === 'fields') return { fields: await fieldsOf(m.bytes) }
  if (m.do === 'compare') return { changes: compare(m.a, m.b) }
  return no('unknown')
}
/** The program itself is broken: a part of it is missing or may not be read. That is no fault of the file. */
const OURS = ['ERR_ACCESS_DENIED', 'ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND', 'ERR_DLOPEN_FAILED']
const whyOf = (e, m) => (e instanceof Say ? e.message : OURS.includes(e?.code) ? 'office-not-working' : m?.do === 'make' ? 'could-not-be-made' : 'cannot-be-opened')
process.on('message', async (m) => {
  let out
  try { out = { ok: true, value: await run(m) } } catch (e) { out = { ok: false, why: whyOf(e, m) } }
  process.send(out)
})
// From here on, an end without an answer comes from the file.
process.send('ready')

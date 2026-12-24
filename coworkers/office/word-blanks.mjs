/**
 * The places of a Word form that wait to be filled in: {{names}}, dotted and underlined gaps, boxes to tick, Word's own
 * form fields, and empty cells beside words. Each gets a short name (b1, b2 …) and the words that say what belongs there.
 */
import { no } from './parts.mjs'
import { cellsOf, cellText, lineOf, paragraphsIn, rowsOf, wordsOf } from './word-text.mjs'

const NAMES = [/\{\{\s*([^{}\n]{1,80}?)\s*\}\}/g, /«\s*([^«»\n]{1,80}?)\s*»/g, /<<\s*([^<>\n]{1,80}?)\s*>>/g, /\$\{\s*([^{}\n]{1,80}?)\s*\}/g, /\{\s*(\p{L}[^{}\n]{0,60}?)\s*\}/gu]
/** Square brackets hold remarks as often as blanks, so what stands in them has to sound like a blank. */
const BRACKETS = /\[\s*([^[\]\n]{1,80}?)\s*\]/g
const SOUNDS_OPEN = /^(?:[●•.…_\s]+|(?:insert|enter|state|mention|fill|write|type|give|specify|your|name|date|address|amount|signature|sign|place|designation|city|client|project|company|firm|bidder|tenderer|contractor|owner|phone|email|gstin?|pan|title|period|number|no\.?|value|rate|सही|नाम|पता|दिनांक|तारीख|राशि)(?![\p{L}\p{M}]).*)$/iu
const DATE_GAP = /(?:_{2,}|\.{3,}|…+)\s*[/.-]\s*(?:_{2,}|\.{3,}|…+)\s*[/.-]\s*(?:20)?\s*(?:_{2,}|\.{3,}|…+)/g
const GAP = /_{3,}(?:\s?_{3,})*|\.{6,}(?:\s?\.{6,})*|…{2,}(?:[.… ]*…)*|-{8,}/g
const TICK = /[☐□❏❑▢☑☒☑]|\(\s{1,6}\)|\[\s{0,6}\]/g
const LETTERS = /[\p{L}\p{N}]/u

/** Blanks that stand in a plain line of text: names in brackets and drawn gaps. For cells of a sheet and for slides. */
export function blanksInText(text) {
  const out = []
  const free = (from, to) => !out.some((t) => from < t.to && to > t.from)
  const add = (m, kind, name) => { if (free(m.index, m.index + m[0].length)) out.push({ kind, from: m.index, to: m.index + m[0].length, name }) }
  for (const is of NAMES) for (const m of text.matchAll(is)) add(m, 'name', m[1])
  for (const m of text.matchAll(BRACKETS)) if (SOUNDS_OPEN.test(m[1])) add(m, 'name', LETTERS.test(m[1]) ? m[1] : '')
  for (const is of [DATE_GAP, GAP]) for (const m of text.matchAll(is)) add(m, 'gap', '')
  return out.sort((a, b) => a.from - b.from).map((b) => ({ ...b, label: b.name ? tidy(b.name) : before(text.slice(0, b.from)) || after(text.slice(b.to)) }))
}
/** Which blank is meant: by its short name, its place, or the words that stand with it. */
export function pick(all, blank, same) {
  const want = String(blank).trim()
  const byId = all.filter((b) => b.id === want.toLowerCase())
  const byPlace = byId.length > 0 ? byId : all.filter((b) => b.place.toLowerCase() === want.toLowerCase() && b.kind === 'cell')
  const fits = byPlace.length > 0 ? byPlace : all.filter((b) => same(b.label, want.replace(/^\{\{|\}\}$/g, '')))
  if (fits.length === 0) no(`no-such-blank: ${want.slice(0, 60)}`)
  if (fits.length > 1) no(`stands-more-than-once: "${want.slice(0, 60)}" fits ${fits.map((b) => b.id).slice(0, 12).join(', ')}`)
  return fits[0]
}
/** One name in several places is one blank. Gives each its short name. */
export function numbered(found) {
  const out = []
  const byName = new Map()
  for (const b of found) {
    const key = b.name && b.kind === 'name' ? tidy(b.name).toLowerCase() : null
    const had = key && byName.get(key)
    if (had) { had.spots.push(b); continue }
    const one = { id: `b${out.length + 1}`, kind: b.kind, label: b.label, place: b.place, spots: [b] }
    if (key) byName.set(key, one)
    out.push(one)
  }
  return out
}

const tidy = (s) => s.replace(/\s+/g, ' ').trim()
const before = (s) => { const t = tidy(s).replace(/[\s:.\-–—_=]+$/u, ''); return t.length > 80 ? t.slice(-80).replace(/^\S*\s/, '') : t }
const after = (s) => { const t = tidy(s).replace(/^[\s:.\-–—_=]+/u, ''); return t.length > 80 ? `${t.slice(0, 80).replace(/\s\S*$/, '')}` : t }

const underlined = (r) => { const u = r.child('w:rPr')?.child('w:u'); return Boolean(u) && u.attr('w:val') !== 'none' }
/** A line drawn by underlining blanks or tabs. */
function lines(line) {
  const out = []
  for (const p of line.pieces) {
    if (p.text === '' || /\S/.test(p.text) || !underlined(p.run)) continue
    const last = out.at(-1)
    if (last && last.to === p.from) last.to = p.to
    else out.push({ from: p.from, to: p.to })
  }
  return out.filter((g) => g.to - g.from >= 3 || line.text.slice(g.from, g.to).includes('\t'))
}

const words = (sdt) => ({ alias: sdt.child('w:sdtPr')?.child('w:alias')?.attr('w:val') ?? '', tag: sdt.child('w:sdtPr')?.child('w:tag')?.attr('w:val') ?? '' })
/** Word's own form controls. */
function control(sdt) {
  const pr = sdt.child('w:sdtPr')
  const content = sdt.child('w:sdtContent')
  if (!pr || !content || pr.child('w:docPartObj') || pr.child('w:docPartList') || pr.child('w:group') || pr.child('w:picture')) return null
  const waiting = pr.child('w:showingPlcHdr')
  const list = pr.child('w:dropDownList') ?? pr.child('w:comboBox')
  const box = pr.child('w14:checkbox')
  const plain = pr.child('w:text') ?? pr.child('w:date')
  if (!waiting && !list && !box && !plain) return null
  return { kind: box ? 'tick' : list ? 'choice' : 'text', pr, content, waiting, box, open: Boolean(waiting), options: list ? list.children('w:listItem').map((i) => i.attr('w:displayText') ?? i.attr('w:value') ?? '').filter(Boolean) : undefined, free: Boolean(pr.child('w:comboBox')), named: words(sdt) }
}

/** All blanks of the file, in the order of reading. `spots`: where each one has to be written, the same name in several places. */
export function blanksOf(word) {
  const found = []
  const byName = new Map()
  for (const story of word.stories) {
    const here = []
    const lineBlanks = (p) => {
      const line = lineOf(p)
      const taken = []
      const free = (from, to) => !taken.some((t) => from < t.to && to > t.from)
      const add = (b) => { taken.push({ from: b.from, to: b.to }); here.push({ story, p, place: story.idOf(p), at: p.from + b.from / 1e6, ...b }) }
      for (const f of line.fields) {
        const kind = /^FORMTEXT\b/i.test(f.says) ? 'text' : /^FORMCHECKBOX\b/i.test(f.says) ? 'tick' : /^FORMDROPDOWN\b/i.test(f.says) ? 'choice' : /^MERGEFIELD\b/i.test(f.says) ? 'name' : null
        if (!kind) { if (f.to > f.from) taken.push({ from: f.from, to: f.to }); continue }
        const name = kind === 'name' ? /^MERGEFIELD\s+(?:"([^"]+)"|(\S+))/i.exec(f.says)?.slice(1).find(Boolean) ?? '' : f.data?.child('w:name')?.attr('w:val') ?? ''
        const list = f.data?.child('w:ddList')
        const ticked = f.data?.child('w:checkBox')
        add({ kind, from: f.from, to: f.to, field: f, name, now: kind === 'tick' ? ((ticked?.child('w:checked') ?? ticked?.child('w:default'))?.attr('w:val') === '1' ? 'yes' : 'no') : line.text.slice(f.from, f.to), ...(list ? { options: list.children('w:listEntry').map((e) => e.attr('w:val') ?? '') } : {}) })
      }
      for (const is of NAMES) for (const m of line.text.matchAll(is)) if (free(m.index, m.index + m[0].length)) add({ kind: 'name', from: m.index, to: m.index + m[0].length, name: m[1] })
      for (const m of line.text.matchAll(BRACKETS)) if (SOUNDS_OPEN.test(m[1]) && free(m.index, m.index + m[0].length)) add({ kind: 'name', from: m.index, to: m.index + m[0].length, name: LETTERS.test(m[1]) ? m[1] : '' })
      for (const is of [DATE_GAP, GAP]) for (const m of line.text.matchAll(is)) if (free(m.index, m.index + m[0].length)) add({ kind: is === DATE_GAP ? 'date' : 'gap', from: m.index, to: m.index + m[0].length })
      for (const g of lines(line)) if (free(g.from, g.to)) add({ kind: 'gap', ...g })
      for (const m of line.text.matchAll(TICK)) if (free(m.index, m.index + m[0].length)) add({ kind: 'tick', from: m.index, to: m.index + m[0].length, now: /[☑☒]/.test(m[0]) ? 'yes' : 'no', sign: m[0] })
    }
    for (const place of story.order) {
      if (place.kind === 'paragraph') lineBlanks(place.node)
      else if (place.kind === 'cell') paragraphsIn(place.node).forEach(lineBlanks)
    }
    for (const sdt of story.tree.root.all('w:sdt', ['mc:Fallback', 'w:del'])) {
      const c = control(sdt)
      if (!c) continue
      const p = sdt.above('w:p') ?? c.content.first('w:p')
      if (!p) continue
      const line = lineOf(p)
      const own = line.pieces.filter((x) => x.node.from >= sdt.from && x.node.to <= sdt.to)
      const [from, to] = own.length > 0 ? [own[0].from, own.at(-1).to] : [0, 0]
      // What was taken for a gap or a box to tick inside this control is the control itself.
      for (let i = here.length - 1; i >= 0; i--) if (here[i].p === p && here[i].from >= from && here[i].to <= to && own.length > 0) here.splice(i, 1)
      here.push({ story, p, place: story.idOf(p), at: p.from + from / 1e6, kind: c.kind, from, to, control: c, name: c.named.alias || c.named.tag, options: c.options, now: c.kind === 'tick' ? (/^(?:1|true)$/.test(c.box.child('w14:checked')?.attr('w14:val') ?? '0') ? 'yes' : 'no') : c.open ? '' : line.text.slice(from, to) })
    }
    here.push(...emptyCells(story))
    here.sort((a, b) => a.at - b.at)
    found.push(...here)
  }
  const out = []
  for (const b of found) {
    const key = b.name && b.kind !== 'tick' && !b.control && !b.field?.data ? tidy(b.name).toLowerCase() : null
    const had = key && byName.get(key)
    if (had) { had.spots.push(b); continue }
    const one = { id: `b${out.length + 1}`, kind: b.kind, label: labelOf(b, found), place: b.place, ...(b.now ? { now: b.now } : {}), ...(b.options ? { options: b.options } : {}), spots: [b] }
    if (key) byName.set(key, one)
    out.push(one)
  }
  return out
}

/** Joined cells below their first one are empty by nature. */
export const joinedOn = (c) => { const v = c.child('w:tcPr')?.child('w:vMerge'); return Boolean(v) && v.attr('w:val') !== 'restart' }
function emptyCells(story) {
  const out = []
  for (const t of story.order.filter((x) => x.kind === 'table')) {
    for (const [i, r] of rowsOf(t.node).entries()) {
      const cells = cellsOf(r)
      const texts = cells.map((c) => cellText(c).trim())
      // A row that holds nothing at all is told as a whole, see emptyRows.
      if (cells.length < 2 || texts.every((x) => x === '')) continue
      cells.forEach((c, k) => {
        if (texts[k] !== '' || joinedOn(c) || c.first('w:sdt') || c.first('w:tbl') || paragraphsIn(c).some((p) => lineOf(p).picture || lineOf(p).fields.length > 0 || lineOf(p).text !== '')) return
        out.push({ story, cell: c, p: paragraphsIn(c)[0], place: `${t.id}.r${i + 1}.c${k + 1}`, at: c.from, kind: 'cell', from: 0, to: 0, label: cellLabel(t.node, i, k) })
      })
    }
  }
  return out.filter((b) => b.p)
}
export function cellLabel(table, row, col) {
  const rows = rowsOf(table).map((r) => cellsOf(r).map((c) => tidy(cellText(c))))
  const mine = rows[row] ?? []
  const left = mine.slice(0, col).reverse().find((x) => /\p{L}/u.test(x)) ?? mine.slice(col + 1).find((x) => /\p{L}/u.test(x)) ?? ''
  const head = row > 0 && rows[0].length === mine.length && mine.length > 2 ? rows[0][col] ?? '' : ''
  return [left, head].filter((x, i, all) => x !== '' && all.indexOf(x) === i).map((x) => x.replace(/[\s:.\-–—_]+$/u, '').slice(0, 80)).join(' / ')
}
/** Rows of a table with nothing in them, waiting for a list. */
export function emptyRows(word) {
  return word.stories.flatMap((s) => s.order.filter((x) => x.kind === 'table').flatMap((t) => {
    const rows = rowsOf(t.node).map((r) => cellsOf(r).map((c) => (joinedOn(c) || c.first('w:sdt') ? '-' : tidy(cellText(c)))))
    const out = []
    rows.forEach((r, i) => { if (i === 0 || r.length < 2 || r.some((c) => c !== '')) return; const last = out.at(-1); if (last && last.to === i) last.to = i + 1; else out.push({ table: t.id, from: i + 1, to: i + 1, heads: rows[0] }) })
    return out
  }))
}

function labelOf(b, all) {
  if (b.label !== undefined) return b.label
  if (b.name && !/^(?:text|check|dropdown|kontroll\w*)\d*$/i.test(b.name)) return tidy(b.name)
  const line = lineOf(b.p).text
  const near = all.filter((x) => x.p === b.p && x !== b)
  const from = Math.max(0, line.lastIndexOf('\n', b.from - 1) + 1, ...near.filter((x) => x.to <= b.from).map((x) => x.to))
  const to = Math.min(...[line.length, line.indexOf('\n', b.to)].filter((n) => n >= 0), ...near.filter((x) => x.from >= b.to).map((x) => x.from))
  const [left, right] = [before(line.slice(from, b.from)), after(line.slice(b.to, to))]
  const [one, two] = b.kind === 'tick' ? [right, left] : [left, right]
  if (LETTERS.test(one)) return one
  if (LETTERS.test(two)) return two
  const cell = b.p.above('w:tc')
  if (cell) { const r = cell.above('w:tr'); const t = cell.above('w:tbl'); const said = cellLabel(t, rowsOf(t).indexOf(r), cellsOf(r).indexOf(cell)); if (said) return said }
  // "(Signature of the bidder)" stands under its line; any other words stand above.
  const own = b.p.up.kids.filter((x) => x.name === 'w:p')
  const i = own.indexOf(b.p)
  const below = own[i + 1] ? tidy(wordsOf(own[i + 1])) : ''
  if (/^\(/.test(below)) return after(below)
  for (let k = i - 1; k >= 0 && k > i - 4; k--) { const t = before(wordsOf(own[k])); if (LETTERS.test(t)) return t }
  return after(below)
}

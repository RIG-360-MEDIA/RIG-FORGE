/**
 * Accepts or refuses tracked changes of a Word file, and answers, closes or removes comments. Only the marks that were
 * named go; everything around them stays letter by letter.
 */
import { no, short } from './parts.mjs'
import { changesOf, commentsOf, LOOKS, WAY } from './word-remarks.mjs'
import { runText } from './word-words.mjs'
import { Cuts } from './xml.mjs'

const PROPS = new Set(['w:rPr', 'w:pPr', 'w:tblPr', 'w:trPr', 'w:tcPr', 'w:sectPr', 'w:tblGrid', 'w:tblPrEx'])
/** Stays when the old look comes back: Word does not keep these with it. */
const NOT_LOOK = new Set(['w:rPr', 'w:sectPr', 'w:headerReference', 'w:footerReference'])
const SIGNS = /^w:(?:bookmark|commentRange|moveFromRange|moveToRange|permStart|permEnd|proofErr)/

/** `way`: for each mark 'accept' or 'refuse'; `drop`: signs that go with them. */
function settle(story, way, drop) {
  const { cuts, tree } = story
  const src = (n) => tree.source(n)
  const goes = (n) => { const d = way.get(n); return d !== undefined && (d === 'accept') !== (WAY[n.name] === 'in') }
  const under = (n) => n.kids.some((k) => way.has(k) || under(k))
  const props = (n) => {
    if (!under(n)) return src(n)
    const old = n.kids.find((k) => LOOKS.has(k.name) && way.has(k))
    const kids = n.kids.filter((k) => k !== old && !(WAY[k.name] && way.has(k)))
    const own = (k) => (PROPS.has(k.name) ? props(k) : src(k))
    const inside = old && way.get(old) === 'refuse'
      ? [...kids.filter((k) => WAY[k.name] || /Reference$/.test(k.name)).map(src), ...(old.kids[0]?.kids ?? []).filter((k) => !NOT_LOOK.has(k.name)).map(src), ...kids.filter((k) => k.name === 'w:rPr' || k.name === 'w:sectPr').map(own)].join('')
      : kids.map(own).join('')
    return inside === '' ? '' : `<${n.tag}${n.given}>${inside}</${n.tag}>`
  }
  /** The sign at the end of a line goes, so its words run on into the next line. */
  const joins = (p) => {
    const pr = p.child('w:pPr')
    const mark = pr?.child('w:rPr')?.kids.find((k) => WAY[k.name] && way.has(k))
    if (!mark || !goes(mark) || pr.child('w:sectPr')) return null
    const all = p.up.kids
    for (let i = all.indexOf(p) + 1; i < all.length; i++) { if (all[i].name === 'w:p') return all[i]; if (!SIGNS.test(all[i].name)) return null }
    return null
  }
  const joined = new Set()
  const visit = (n, back) => { for (const k of n.kids) one(k, back) }
  const one = (k, back) => {
    if (drop.has(k)) { cuts.put(k.from, k.to, ''); return }
    if (WAY[k.name] && way.has(k)) {
      if (goes(k)) { cuts.put(k.from, k.to, ''); return }
      if (k.bare) { cuts.put(k.from, k.to, ''); return }
      cuts.put(k.from, k.open, '')
      visit(k, back || WAY[k.name] === 'out')
      cuts.put(k.close, k.to, '')
      return
    }
    if (back && (k.name === 'w:delText' || k.name === 'w:delInstrText')) {
      const tag = tree.write(k.name === 'w:delText' ? 'w:t' : 'w:instrText')
      if (k.bare) cuts.put(k.from, k.to, '')
      else { cuts.put(k.from, k.open, `<${tag} xml:space="preserve">`); cuts.put(k.close, k.to, `</${tag}>`) }
      return
    }
    if (PROPS.has(k.name)) { const t = props(k); if (t !== src(k)) cuts.put(k.from, k.to, t); return }
    if (k.name === 'w:tbl') { const rows = [...k.all('w:tr', ['w:tbl'])]; if (rows.length > 0 && rows.every(rowGoes)) { cuts.put(k.from, k.to, ''); return } }
    if (k.name === 'w:tr' && rowGoes(k)) { cuts.put(k.from, k.to, ''); return }
    if (k.name === 'w:p') { line(k, back); return }
    visit(k, back)
  }
  const rowGoes = (r) => { const m = r.child('w:trPr')?.kids.find((x) => WAY[x.name] && way.has(x)); return Boolean(m && goes(m)) }
  const line = (p, back) => {
    const next = joins(p)
    const was = joined.has(p)
    if (!next && !was) { visit(p, back); return }
    const pr = p.child('w:pPr')
    const start = p.bare ? p.to : pr ? pr.to : p.open
    let head = ''
    if (!was) { let s = next; for (let n = joins(s); n; n = joins(s)) s = n; const own = s.child('w:pPr'); head = `<${s.tag}${s.given}>${own ? props(own) : ''}` }
    // The last line of those that run together keeps its end; the ones before lose theirs.
    cuts.put(p.from, start, head + (p.bare && !next ? `</${p.tag}>` : ''))
    for (const k of p.kids) if (k !== pr) one(k, back)
    if (next) { joined.add(next); if (!p.bare) cuts.put(p.close, p.to, '') }
  }
  visit(tree.top, false)
}

const W14 = 'http://schemas.microsoft.com/office/word/2010/wordml'
const W15 = 'http://schemas.microsoft.com/office/word/2012/wordml'
const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006'
/** Makes a prefix known at the top of a part, in a way that older programs pass over. */
function knowing(tree, cuts, prefix, address) {
  if (tree.knows(prefix)) return
  const root = tree.root
  const at = root.from + 1 + root.tag.length
  const mc = tree.knows('mc')
  cuts.put(at, at, ` xmlns:${prefix}="${address}"${mc ? '' : ` xmlns:mc="${MC}"`}`)
  const skip = root.attrs().get('mc:Ignorable')
  if (skip) cuts.put(skip.to, skip.to, ` ${prefix}`)
  else cuts.put(at, at, ` ${mc ? tree.write('mc:Ignorable') : 'mc:Ignorable'}="${prefix}"`)
}
const AUTHOR = 'Forge coworker'

/** `answers`: { comment, text, close }; `remove`: comments that go, with their answers. */
async function talk(word, { answers, remove, at }, tell) {
  if (answers.length === 0 && remove.length === 0) return
  const { parts, main } = word
  const all = await commentsOf(word)
  const find = (id) => all.top.find((c) => c.id === String(id).trim().toLowerCase()) ?? no(`no-such-comment: ${short(id, 20)}`)
  const cuts = new Cuts(all.tree?.text ?? '')
  const extra = all.extraTree ? new Cuts(all.extraTree.text) : null
  const taken = new Set()
  for (const n of parts.names().filter((x) => /^word\/[^/]+\.xml$/.test(x))) for (const m of (await parts.text(n)).matchAll(/paraId="([0-9A-Fa-f]{8})"/g)) taken.add(m[1].toUpperCase())
  let next = 0x10000000
  const freshPara = () => { do next += 1; while (taken.has(next.toString(16).toUpperCase())); return next.toString(16).toUpperCase() }
  let number = Math.max(0, ...all.all.map((c) => Number(c.no) || 0))
  const gone = remove.map(find)
  for (const c of gone) {
    for (const x of [c, ...c.answers]) {
      cuts.put(x.node.from, x.node.to, '')
      const known = all.known.get(x.para)
      if (known) extra.put(known.node.from, known.node.to, '')
      const a = x.anchor
      for (const n of [a?.start, a?.end]) if (n) a.story.cuts.put(n.from, n.to, '')
      if (a?.ref) { const r = a.ref.up; const n = r.name === 'w:r' && r.kids.every((k) => k === a.ref || k.name === 'w:rPr') ? r : a.ref; a.story.cuts.put(n.from, n.to, '') }
    }
    tell(c.place, `comment by ${c.who}: ${c.text}`, '(comment taken out)')
  }
  const lines = []
  const w = all.tree?.write ?? ((n) => n)
  let first = true
  for (const a of answers) {
    const c = find(a.comment)
    if (gone.includes(c)) no(`two-changes-at-one-place: ${c.id}`)
    if (first) { knowing(all.tree, cuts, 'w14', W14); first = false }
    const w14 = all.tree.knows('w14') ? w('w14:paraId') : 'w14:paraId'
    let para = c.para
    if (!para) {
      para = freshPara()
      const p = [...c.node.all('w:p')].at(-1) ?? no('cannot-be-opened')
      const spot = p.from + 1 + p.tag.length
      cuts.put(spot, spot, ` ${w14}="${para}"`)
    }
    if (!all.known.has(para) && !lines.some((l) => l.para === para)) lines.push({ para, done: a.close })
    else { const k = all.known.get(para); if (k && a.close && !k.done) extra.attr(k.node, 'w15:done', '1') }
    if (a.text !== null) {
      if (!c.anchor?.ref) no(`this-comment-stands-nowhere: ${c.id}`)
      number += 1
      const own = freshPara()
      cuts.into(all.tree.root, `<${w('w:comment')} ${w('w:id')}="${number}" ${w('w:author')}="${AUTHOR}" ${w('w:date')}="${at}" ${w('w:initials')}="FC">${a.text.split('\n').map((t, i, l) => `<${w('w:p')}${i === l.length - 1 ? ` ${w14}="${own}"` : ''}><${w('w:r')}>${runText(w, t)}</${w('w:r')}></${w('w:p')}>`).join('')}</${w('w:comment')}>`)
      lines.push({ para: own, parent: para, done: a.close })
      const { story, start, ref } = c.anchor
      const s = story.tree.write
      if (start) story.cuts.put(start.to, start.to, `<${s('w:commentRangeStart')} ${s('w:id')}="${number}"/>`)
      const r = ref.up
      story.cuts.put(r.to, r.to, `${start ? `<${s('w:commentRangeEnd')} ${s('w:id')}="${number}"/>` : ''}<${r.tag}>${r.child('w:rPr') ? story.tree.source(r.child('w:rPr')) : ''}<${s('w:commentReference')} ${s('w:id')}="${number}"/></${r.tag}>`)
    }
    tell(c.place, `comment by ${c.who}: ${c.text}`, [a.text === null ? '' : `answered: ${a.text}`, a.close ? 'marked as done' : ''].filter(Boolean).join('; '))
  }
  if (cuts.any) parts.put(all.name, cuts.done())
  if (extra && lines.length > 0) { const p = extraPrefix(all.extraTree); extra.into(all.extraTree.root, lines.map((l) => entry(p, l)).join('')) }
  if (extra?.any) parts.put(all.more, extra.done())
  if (!extra && lines.length > 0) {
    const name = 'word/commentsExtended.xml'
    if (parts.has(name)) no('cannot-be-opened')
    parts.put(name, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w15:commentsEx xmlns:w15="${W15}" xmlns:mc="${MC}" mc:Ignorable="w15">${lines.map((l) => entry('w15:', l)).join('')}</w15:commentsEx>`)
    await parts.kind(name, 'application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml')
    await parts.link(main, 'http://schemas.microsoft.com/office/2011/relationships/commentsExtended', 'commentsExtended.xml')
  }
}
const extraPrefix = (tree) => { const n = tree.write('w15:done'); const i = n.indexOf(':'); return i < 0 ? '' : n.slice(0, i + 1) }
const entry = (p, l) => `<${p}commentEx ${p}paraId="${l.para}"${l.parent ? ` ${p}paraIdParent="${l.parent}"` : ''} ${p}done="${l.done ? 1 : 0}"/>`

const shown = (t) => (t.trim() === '' ? 'nothing' : `"${short(t, 140)}"`)
/** `what`: { accept, refuse, answers, remove, at }. 'all' stands for every change. */
export async function settleWord(word, what) {
  const changed = []
  const tell = (place, was, now) => changed.push({ place, was: short(was, 300), now: short(now, 300) })
  const { all, loose } = changesOf(word)
  const named = (list, other) => {
    const ids = list.map((x) => String(x).trim().toLowerCase())
    if (ids.includes('all')) return all.filter((g) => !other.map((x) => String(x).trim().toLowerCase()).includes(g.id))
    return [...new Set(ids)].map((id) => all.find((g) => g.id === id) ?? no(`no-such-change: ${short(id, 20)}`))
  }
  const [yes, not] = [named(what.accept, what.refuse), named(what.refuse, what.accept)]
  const both = yes.find((g) => not.includes(g))
  if (both) no(`accepted-and-refused: ${both.id}`)
  if (yes.length + not.length + what.answers.length + what.remove.length === 0) no(all.length === 0 ? 'no-tracked-changes-in-this-file' : 'nothing-to-do')
  const way = new Map()
  const drop = new Set()
  for (const [list, d] of [[yes, 'accept'], [not, 'refuse']]) for (const g of list) {
    for (const n of g.nodes) way.set(n, d)
    for (const n of g.drop) drop.add(n)
    tell(g.place, `open change ${g.id} by ${g.who}: ${g.what === 'only the look' ? 'the look of' : `${shown(g.was)} becomes`} ${shown(g.now)}`, d === 'accept' ? 'accepted' : 'refused')
  }
  for (const s of word.stories) if (way.size > 0) settle(s, way, drop)
  await talk(word, what, tell)
  for (const s of word.stories) if (s.cuts.any) word.parts.put(s.name, s.cuts.done())
  return { changed, notes: loose > 0 && (yes.length > 0 || not.length > 0) ? ['Single cells that were put in or taken out of a table are still open. They can only be settled in Word.'] : [], open: all.length - yes.length - not.length }
}

/**
 * Tracked changes and comments of a Word file as a list: who, when, where, the old words and the new ones. What belongs
 * together is one change: "30" struck and "45" put in its place, a whole new paragraph, words moved from here to there.
 */
import { short } from './parts.mjs'
import { treeOf } from './xml.mjs'

/** What a mark does with the words in it. */
export const WAY = { 'w:ins': 'in', 'w:moveTo': 'in', 'w:del': 'out', 'w:moveFrom': 'out' }
/** The old look of something, kept beside the new one. */
export const LOOKS = new Set(['w:rPrChange', 'w:pPrChange', 'w:tblPrChange', 'w:trPrChange', 'w:tcPrChange', 'w:sectPrChange', 'w:tblGridChange', 'w:tblPrExChange'])
const RANGES = { 'w:moveFromRangeStart': true, 'w:moveToRangeStart': true, 'w:moveFromRangeEnd': false, 'w:moveToRangeEnd': false }
const CELLS = new Set(['w:cellIns', 'w:cellDel', 'w:cellMerge'])

/** The words below a mark. `out`: also those that are struck. */
export function wordsBelow(n, out) {
  let t = ''
  const walk = (x) => {
    for (const k of x.kids) {
      if (k.name === 'w:t' || (out && k.name === 'w:delText')) t += k.tree.inside(k)
      else if (k.name === 'w:tab') t += '\t'
      else if (k.name === 'w:br' || k.name === 'w:cr') t += '\n'
      else if (k.name === 'w:drawing' || k.name === 'w:pict' || k.name === 'w:object') t += '[picture]'
      else if (k.name === 'mc:Fallback' || k.name === 'w:pPr' || k.name === 'w:rPr' || (!out && WAY[k.name] === 'out')) continue
      else { walk(k); if (k.name === 'w:p') t += '\n' }
    }
  }
  walk(n)
  return t
}
const hasWords = (k) => ['w:t', 'w:tab', 'w:br', 'w:cr', 'w:sym', 'w:drawing', 'w:pict', 'w:object', 'w:noBreakHyphen', 'w:footnoteReference'].includes(k.name)

/** The marks of one part of the file, in the order of reading, joined into changes. */
function changesIn(story, at) {
  const out = []
  const moves = new Map()
  const open = new Map()
  let last = null
  let gap = true
  let loose = 0
  const about = (n) => ({ who: n.attr('w:author') ?? '', when: n.attr('w:date') ?? '' })
  const fresh = (n, p, what) => { const g = { ...about(n), what, story, p, was: '', now: '', nodes: [], drop: [] }; out.push(g); return g }
  const take = (n, p, text) => {
    const way = WAY[n.name]
    const name = [...open.values()].find((x) => x.to === (n.name === 'w:moveTo') && n.name.startsWith('w:move'))?.name
    let g
    if (name) {
      g = moves.get(name) ?? fresh(n, p, 'moved')
      moves.set(name, g)
      if (n.name === 'w:moveTo') g.p2 ??= p
    } else g = !gap && last && last.who === about(n).who && last.what === 'words' ? last : fresh(n, p, 'words')
    if (way === 'in') g.now += text; else g.was += text
    g.nodes.push(n)
    last = name ? null : g
    gap = Boolean(name)
    return g
  }
  const look = (n, p) => {
    const g = out.find((x) => x.what === 'look' && x.p === p && x.who === about(n).who) ?? fresh(n, p, 'look')
    if (g.now === '' && p) g.now = wordsBelow(p, false).trim()
    g.nodes.push(n)
  }
  const props = (n, p) => { for (const k of n.kids) { if (LOOKS.has(k.name)) look(k, p); else if (CELLS.has(k.name)) loose += 1; else if (!WAY[k.name]) props(k, p) } }
  const walk = (n, p) => {
    for (const k of n.kids) {
      if (k.name in RANGES) {
        if (RANGES[k.name]) open.set(`${k.name.slice(0, 8)}${k.attr('w:id')}`, { name: k.attr('w:name') ?? '', to: k.name === 'w:moveToRangeStart', node: k })
        const it = open.get(`${k.name.slice(0, 8)}${k.attr('w:id')}`)
        if (it) { it.nodes = [...(it.nodes ?? []), k]; if (!RANGES[k.name]) { open.delete(`${k.name.slice(0, 8)}${k.attr('w:id')}`); moves.get(it.name)?.drop.push(...it.nodes) } }
      } else if (k.name === 'mc:Fallback') continue
      else if (/Pr$|^w:tblGrid$|^w:tblPrEx$/.test(k.name) && k.name.startsWith('w:')) props(k, p)
      else if (k.name === 'w:p') {
        // The mark of a line stands in front of its words in the file, and at the end of it on paper.
        const mark = k.child('w:pPr')?.child('w:rPr')?.kids.find((x) => WAY[x.name])
        if (!(last?.marked && last.marked === last.nodes.at(-1))) gap = true
        walk(k, k)
        if (mark) { const g = take(mark, k, '\n'); g.marked = mark; gap = false } else gap = true
      } else if (k.name === 'w:tr') {
        const mark = k.child('w:trPr')?.kids.find((x) => WAY[x.name])
        if (!mark) { walk(k, p); continue }
        const g = fresh(mark, k.first('w:p'), WAY[mark.name] === 'in' ? 'row put in' : 'row taken out')
        g.row = k
        g.nodes.push(mark, ...[...allMarks(k)].filter((x) => x !== mark && WAY[x.name] === WAY[mark.name] && about(x).who === g.who))
        g[WAY[mark.name] === 'in' ? 'now' : 'was'] = k.children('w:tc').map((c) => wordsBelow(c, true).trim().replace(/\s+/g, ' ')).join(' | ')
        gap = true
        last = null
      } else if (WAY[k.name]) {
        take(k, p, wordsBelow(k, WAY[k.name] === 'out'))
        // Someone struck words that someone else had put in.
        const keep = [last, gap]
        for (const x of k.kids) if (WAY[x.name]) { gap = true; take(x, p, wordsBelow(x, true)) }
        ;[last, gap] = keep
        for (const x of k.kids) if (x.name === 'w:r') { const pr = x.child('w:rPr'); if (pr) props(pr, p) }
      } else { if (hasWords(k)) gap = true; walk(k, p) }
    }
  }
  walk(story.tree.root, null)
  at.loose += loose
  // Word keeps a text box twice, for new and for old programs. The second one is settled with the first.
  for (const both of story.tree.top.all('mc:AlternateContent')) {
    const [a, b] = [both.child('mc:Choice'), both.child('mc:Fallback')].map((n) => (n ? [...allMarks(n)] : []))
    if (a.length === b.length) a.forEach((n, i) => { if (n.name === b[i].name) out.find((g) => g.nodes.includes(n))?.nodes.push(b[i]) })
  }
  return out
}
function* allMarks(n) { for (const k of n.kids) { if (WAY[k.name] || LOOKS.has(k.name)) yield k; yield* allMarks(k) } }

const NAMES = (g) => (g.what !== 'words' ? { look: 'only the look' }[g.what] ?? g.what : g.was.trim() && g.now.trim() ? 'replaced' : g.now !== '' ? 'put in' : 'taken out')
export function changesOf(word) {
  const at = { loose: 0 }
  const all = word.stories.flatMap((s) => changesIn(s, at)).map((g, i) => ({ ...g, id: `k${i + 1}`, what: NAMES(g), place: g.p ? g.story.idOf(g.p) : '', ...(g.p2 ? { to: g.story.idOf(g.p2) } : {}) }))
  return { all, loose: at.loose }
}

/** The comments, each with the words it stands on and the answers under it. */
export async function commentsOf(word) {
  const { parts } = word
  const [name, more] = [word.part('comments'), word.part('commentsExtended')]
  const text = name && await parts.text(name)
  const tree = text ? treeOf(text) : null
  const extra = more && await parts.text(more)
  const known = new Map()
  const extraTree = extra ? treeOf(extra) : null
  if (extraTree) for (const n of extraTree.root.kids) if (n.name === 'w15:commentEx') known.set(n.attr('w15:paraId'), { node: n, parent: n.attr('w15:paraIdParent'), done: n.attr('w15:done') === '1' })
  const anchors = new Map()
  for (const story of word.stories) {
    const live = new Map()
    const walk = (n) => {
      for (const k of n.kids) {
        const id = k.attr('w:id')
        if (k.name === 'w:commentRangeStart') { const a = { story, on: '', start: k }; anchors.set(id, a); live.set(id, a) }
        else if (k.name === 'w:commentRangeEnd') { const a = anchors.get(id); if (a) a.end = k; live.delete(id) }
        else if (k.name === 'w:commentReference') { const a = anchors.get(id) ?? { story, on: '' }; a.ref = k; anchors.set(id, a) }
        else if (k.name === 'w:t') { const t = k.tree.inside(k); for (const a of live.values()) a.on += t }
        else if (k.name !== 'mc:Fallback') { walk(k); if (k.name === 'w:p') for (const a of live.values()) a.on += ' ' }
      }
    }
    walk(story.tree.root)
  }
  const all = (tree?.root.children('w:comment') ?? []).map((n) => {
    const lines = [...n.all('w:p')]
    const para = lines.at(-1)?.attr('w14:paraId') ?? null
    const a = anchors.get(n.attr('w:id'))
    const spot = a?.start ?? a?.ref
    return { no: n.attr('w:id'), node: n, para, who: n.attr('w:author') ?? '', when: n.attr('w:date') ?? '', text: lines.map((p) => wordsBelow(p, false)).join('\n').trim(), anchor: a, on: (a?.on ?? '').trim(), at: spot ? word.stories.indexOf(a.story) * 1e12 + spot.from : Infinity, place: spot ? a.story.idOf(spot) : '', parent: known.get(para)?.parent ?? null, done: known.get(para)?.done ?? false, answers: [] }
  }).sort((a, b) => a.at - b.at)
  const byPara = new Map(all.filter((c) => c.para).map((c) => [c.para, c]))
  const top = all.filter((c) => { const up = c.parent && byPara.get(c.parent); if (up && up !== c) { up.answers.push(c); return false } return true })
  for (const c of top) c.answers.sort((a, b) => a.when.localeCompare(b.when) || Number(a.no) - Number(b.no))
  top.forEach((c, i) => { c.id = `c${i + 1}` })
  return { top, all, name, more, tree, extraTree, known }
}

const MOST = 300
export async function remarks(word) {
  const { all, loose } = changesOf(word)
  const { top } = await commentsOf(word)
  const said = (t, most = 400) => short(t, most)
  return {
    changes: all.slice(0, MOST).map((g) => ({ id: g.id, who: said(g.who, 80), when: said(g.when, 30), place: g.to && g.to !== g.place ? `${g.place} to ${g.to}` : g.place, what: g.what, was: said(g.was), now: g.what === 'moved' ? '' : said(g.now) })),
    comments: top.slice(0, MOST).map((c) => ({ id: c.id, who: said(c.who, 80), when: said(c.when, 30), place: c.place, on: said(c.on, 200), text: said(c.text, 1000), answers: c.answers.map((a) => ({ who: said(a.who, 80), when: said(a.when, 30), text: said(a.text, 1000) })), done: c.done })),
    more: Math.max(0, all.length - MOST) + Math.max(0, top.length - MOST),
    notes: loose > 0 ? ['Single cells were put in or taken out of a table. That can only be settled in Word.'] : [],
  }
}

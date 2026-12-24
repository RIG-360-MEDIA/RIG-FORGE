/**
 * Reads the text of one part into a tree that knows where each piece stands, so a change can be cut into the text and
 * everything around it stays as it was, letter by letter. Prefixes differ between programs, so names are given by meaning.
 */
import { no, unesc } from './parts.mjs'

const KNOWN = [
  [/^http:\/\/(?:schemas\.openxmlformats|purl\.oclc)\.org\/(?:ooxml\/)?wordprocessingml\/(?:2006\/)?main$/, 'w'],
  [/^http:\/\/(?:schemas\.openxmlformats|purl\.oclc)\.org\/(?:ooxml\/)?spreadsheetml\/(?:2006\/)?main$/, 'x'],
  [/^http:\/\/(?:schemas\.openxmlformats|purl\.oclc)\.org\/(?:ooxml\/)?presentationml\/(?:2006\/)?main$/, 'p'],
  [/^http:\/\/(?:schemas\.openxmlformats|purl\.oclc)\.org\/(?:ooxml\/)?drawingml\/(?:2006\/)?main$/, 'a'],
  [/^http:\/\/(?:schemas\.openxmlformats|purl\.oclc)\.org\/(?:ooxml\/)?drawingml\/(?:2006\/)?chart$/, 'c'],
  [/^http:\/\/(?:schemas\.openxmlformats|purl\.oclc)\.org\/(?:ooxml\/)?drawingml\/(?:2006\/)?spreadsheetDrawing$/, 'xdr'],
  [/^http:\/\/(?:schemas\.openxmlformats|purl\.oclc)\.org\/(?:ooxml\/)?officeDocument\/(?:2006\/)?relationships$/, 'r'],
  [/^http:\/\/schemas\.openxmlformats\.org\/markup-compatibility\/2006$/, 'mc'],
  [/^http:\/\/schemas\.microsoft\.com\/office\/word\/2010\/wordml$/, 'w14'],
  [/^http:\/\/schemas\.microsoft\.com\/office\/word\/2012\/wordml$/, 'w15'],
]
const TAG = /<!--[^]*?-->|<!\[CDATA\[[^]*?\]\]>|<\?[^]*?\?>|<(\/?)([\w.:-]+)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g
const MOST_NODES = 3_000_000
/** Trees deeper than this are made to break programs, not to be read. */
const DEEPEST = 400

/** `from`..`to`: the whole of it. `open`..`close`: what stands inside. */
class Node {
  constructor(tag, name, given, from, up) { this.tag = tag; this.name = name; this.given = given; this.from = from; this.up = up; this.kids = []; this.open = 0; this.close = 0; this.to = 0 }
  get prefix() { const i = this.tag.indexOf(':'); return i < 0 ? '' : this.tag.slice(0, i + 1) }
  get bare() { return this.open === this.to }
  attrs() {
    if (this._a) return this._a
    this._a = new Map()
    const at = this.from + 1 + this.tag.length
    for (const m of this.given.matchAll(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const from = at + m.index + m[0].length - 1 - (m[2] ?? m[3]).length
      this._a.set(this.tree.nameOf(m[1], true), { value: unesc(m[2] ?? m[3]), from, to: from + (m[2] ?? m[3]).length, whole: [at + m.index, at + m.index + m[0].length] })
    }
    return this._a
  }
  attr(name) { return this.attrs().get(name)?.value ?? null }
  child(name) { return this.kids.find((k) => k.name === name) ?? null }
  children(name) { return this.kids.filter((k) => k.name === name) }
  /** Everything of this name below it. `not`: what is not gone into. */
  *all(name, not = []) { for (const k of this.kids) { if (k.name === name) yield k; if (!not.includes(k.name)) yield* k.all(name, not) } }
  first(name) { for (const k of this.all(name)) return k; return null }
  above(name) { for (let n = this.up; n; n = n.up) if (n.name === name) return n; return null }
}

/** `like`: for a piece cut out of another text, whose names it shares. */
export function treeOf(text, like = null) {
  // No Office file has one; it can only be meant to do harm.
  if (/<!(?:DOCTYPE|ENTITY)/i.test(text)) no('cannot-be-opened')
  const names = like ? like.names : new Map([['xml', 'xml']])
  if (!like) for (const m of text.matchAll(/\sxmlns(?::([\w.-]+))?\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) { const known = KNOWN.find(([is]) => is.test(m[2] ?? m[3])); if (!names.has(m[1] ?? '')) names.set(m[1] ?? '', known ? known[1] : m[1] ?? '') }
  const tree = {
    text,
    names,
    nameOf(tag, attribute = false) { const i = tag.indexOf(':'); if (i < 0) { const p = attribute ? '' : names.get('') ?? ''; return p ? `${p}:${tag}` : tag } const p = names.get(tag.slice(0, i)) ?? tag.slice(0, i); return p ? `${p}:${tag.slice(i + 1)}` : tag.slice(i + 1) },
    /** How a file of this kind writes a name: `w:t` may be `ns0:t` there. */
    write(name) { const [p, local] = name.split(':'); for (const [as, is] of names) if (is === p) return as ? `${as}:${local}` : local; return name },
    knows(p) { return [...names.values()].includes(p) },
  }
  const top = new Node('', '', '', 0, null)
  top.tree = tree
  let at = top
  let last = 0
  let count = 0
  let deep = 0
  TAG.lastIndex = 0
  for (let m = TAG.exec(text); m; m = TAG.exec(text)) {
    // A sign that begins a tag and is none: then the text is not what it says.
    if (text.indexOf('<', last) !== m.index) no('cannot-be-opened')
    last = m.index + m[0].length
    if (m[2] === undefined) continue
    if (m[1]) {
      if (at.tag !== m[2]) no('cannot-be-opened')
      at.close = m.index
      at.to = last
      at = at.up
      deep--
      continue
    }
    if (++count > MOST_NODES) no('too-big-inside')
    const n = new Node(m[2], tree.nameOf(m[2]), m[3], m.index, at)
    n.tree = tree
    n.open = last
    at.kids.push(n)
    if (m[4]) { n.close = last; n.to = last } else { at = n; if (++deep > DEEPEST) no('cannot-be-opened') }
  }
  if (at !== top || text.indexOf('<', last) >= 0) no('cannot-be-opened')
  top.close = top.to = text.length
  tree.top = top
  tree.root = top.kids[0] ?? no('cannot-be-opened')
  tree.inside = (n) => unesc(text.slice(n.open, n.close))
  tree.source = (n) => text.slice(n.from, n.to)
  return tree
}

/** Cuts gathered for one text. They are made in one go at the end, so each place is the place of the text as it was. */
export class Cuts {
  constructor(text) { this.text = text; this.list = [] }
  put(from, to, text) { this.list.push({ from, to, text, n: this.list.length }) }
  attr(node, name, value) {
    const a = node.attrs().get(name)
    if (a) this.put(a.from, a.to, value)
    else { const at = node.from + 1 + node.tag.length; this.put(at, at, ` ${node.tree.write(name)}="${value}"`) }
  }
  /** Puts something in at the end or the start of a piece, also when it was written as an empty one. */
  into(node, text, start = false) {
    if (node.bare) this.put(node.from, node.to, `<${node.tag}${node.given}>${text}</${node.tag}>`)
    else { const at = start ? node.open : node.close; this.put(at, at, text) }
  }
  get any() { return this.list.length > 0 }
  done() {
    const list = [...this.list].sort((a, b) => a.from - b.from || a.to - b.to || a.n - b.n)
    let out = ''
    let at = 0
    for (const c of list) {
      if (c.from < at) no('two-changes-at-one-place')
      out += this.text.slice(at, c.from) + c.text
      at = c.to
    }
    return out + this.text.slice(at)
  }
}

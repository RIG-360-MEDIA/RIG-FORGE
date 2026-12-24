/**
 * The packed parts of an Office file. A part that nobody touches goes into the new file exactly as it came, byte for byte.
 * What a file says it unpacks to is checked first, and what it really unpacks to is checked again part by part.
 */
import { inflateRawSync } from 'node:zlib'

const MAX_UNPACKED = 200 * 1024 * 1024
const MAX_PARTS = 20_000
/** One part that is taken apart in memory. */
const MAX_PART = 60 * 1024 * 1024

/** A short fixed word about why it does not work. It may name a place, never copy long text. */
export class Say extends Error {}
export const no = (why) => { throw new Say(why) }

/** Word, Excel and PowerPoint files are zips. What they claim to unpack to is checked before anything is unpacked. */
export async function openZip(bytes) {
  const { default: JSZip } = await import('jszip')
  const zip = await JSZip.loadAsync(bytes, { createFolders: false }).catch((e) => no(/encrypt/i.test(String(e?.message)) ? 'locked-with-a-password' : 'cannot-be-opened'))
  const parts = Object.values(zip.files)
  const size = parts.reduce((n, p) => n + (p._data?.uncompressedSize ?? 0), 0)
  if (parts.length > MAX_PARTS || size > MAX_UNPACKED) no('too-big-inside')
  return zip
}

/** The bytes of one entry. A lying entry that swells beyond what it said is stopped at `most`, not after it. */
export function unpackEntry(entry, most) {
  const d = entry._data
  if (!d?.compressedContent) return no('cannot-be-opened')
  if (d.uncompressedSize > most) return no('too-big-inside')
  const raw = d.compressedContent
  if (d.compression.magic === '\x00\x00') return raw.length > most ? no('too-big-inside') : new Uint8Array(raw)
  try { return new Uint8Array(inflateRawSync(raw, { maxOutputLength: Math.max(1, most) })) } catch (e) { return no(e?.code === 'ERR_BUFFER_TOO_LARGE' ? 'too-big-inside' : 'cannot-be-opened') }
}

const NAMED = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }
export const unesc = (s) => (s.includes('&') ? s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(lt|gt|quot|apos|amp));/gi, (all, d, h, n) => { try { return d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : NAMED[n.toLowerCase()] } catch { return all } }) : s)
/** Signs that no XML may hold would make the whole file unreadable. */
export const esc = (s) => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export class Parts {
  constructor(zip) { this.zip = zip; this.texts = new Map(); this.touched = new Set() }
  static async open(bytes) { return new Parts(await openZip(bytes)) }
  names() { return Object.keys(this.zip.files).filter((n) => !this.zip.files[n].dir) }
  has(name) { return Boolean(this.zip.file(name)) }
  async bytesOf(name) { return this.zip.file(name).async('uint8array') }
  /** The text of a part, or null when it is not there. A sign at the very start of a file is kept too. */
  async text(name) {
    if (this.texts.has(name)) return this.texts.get(name)
    const f = this.zip.file(name)
    if (!f) return null
    if ((f._data?.uncompressedSize ?? 0) > MAX_PART) no('too-big-inside')
    const raw = await f.async('uint8array').catch(() => no('cannot-be-opened'))
    let text
    try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw) } catch { no('cannot-be-opened') }
    this.texts.set(name, text)
    return text
  }
  put(name, content) {
    if (typeof content === 'string') { if (this.texts.get(name) === content) return; this.texts.set(name, content) }
    this.touched.add(name)
    this.zip.file(name, typeof content === 'string' ? new TextEncoder().encode(content) : content, { createFolders: false })
  }
  drop(name) { this.texts.delete(name); this.touched.add(name); this.zip.remove(name) }
  async bytes() { return this.zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }) }

  /** A new part of its own kind has to be named in the list of kinds. */
  async kind(name, type) {
    const list = await this.text('[Content_Types].xml')
    const at = `PartName="/${esc(name)}"`
    if (list.includes(at)) return
    this.put('[Content_Types].xml', list.replace(/<\/((?:\w+:)?)Types>\s*$/, (end, p) => `<${p}Override ${at} ContentType="${type}"/>${end}`))
  }
  async kindOfEnding(ending, type) {
    const list = await this.text('[Content_Types].xml')
    if (new RegExp(`Extension="${ending}"`, 'i').test(list)) return
    this.put('[Content_Types].xml', list.replace(/<((?:\w+:)?)Types[^>]*>/, (head, p) => `${head}<${p}Default Extension="${ending}" ContentType="${type}"/>`))
  }
  async unkind(name) {
    const list = await this.text('[Content_Types].xml')
    this.put('[Content_Types].xml', list.replace(new RegExp(`<(?:\\w+:)?Override\\b[^>]*PartName="/${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*/>`, 'i'), ''))
  }
  /** What a part points to: id, kind and place. */
  async links(name) {
    const list = await this.text(linksOf(name))
    if (!list) return []
    return [...list.matchAll(/<(?:\w+:)?Relationship\b([^>]*)>/g)].map((m) => {
      const a = (k) => unesc(new RegExp(`\\b${k}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(m[1])?.slice(1).find((x) => x !== undefined) ?? '')
      return { id: a('Id'), type: a('Type').split('/').at(-1), target: a('TargetMode') === 'External' ? null : placeOf(name, a('Target')) }
    })
  }
  /** One more thing this part points to. Gives its id. */
  async link(name, type, target) {
    const at = linksOf(name)
    const list = await this.text(at) ?? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'
    const taken = new Set([...list.matchAll(/\bId\s*=\s*["']([^"']*)["']/g)].map((m) => m[1]))
    let n = taken.size + 1
    while (taken.has(`rId${n}`)) n++
    const one = (p) => `<${p}Relationship Id="rId${n}" Type="${type.startsWith('http') ? type : `http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}`}" Target="${esc(target)}"/>`
    this.put(at, /\/>\s*$/.test(list) && !/<\/(?:\w+:)?Relationships>/.test(list) ? list.replace(/<((?:\w+:)?)Relationships([^>]*)\/>\s*$/, (_, p, a) => `<${p}Relationships${a}>${one(p)}</${p}Relationships>`) : list.replace(/<\/((?:\w+:)?)Relationships>\s*$/, (end, p) => `${one(p)}${end}`))
    return `rId${n}`
  }
  async unlink(name, id) {
    const at = linksOf(name)
    const list = await this.text(at)
    this.put(at, list.replace(/<(?:\w+:)?Relationship\b[^>]*\/>/g, (r) => (new RegExp(`\\bId\\s*=\\s*["']${id}["']`).test(r) ? '' : r)))
  }
}
export const linksOf = (name) => name.replace(/([^/]*)$/, '_rels/$1.rels')
/** Where a link of a part leads, from the top of the file. */
export function placeOf(from, target) {
  const path = target.startsWith('/') ? [] : from.split('/').slice(0, -1)
  for (const step of target.split('/')) { if (step === '..') path.pop(); else if (step !== '.' && step !== '') path.push(step) }
  return path.join('/')
}

/** One line of a text, for a list. Cut between letters, never inside one: half a letter cannot be kept. */
export const short = (s, most = 80) => { const t = String(s).replace(/\s+/g, ' ').trim(); const l = t.length > most ? [...t] : []; return l.length > most ? `${l.slice(0, most).join('')}…` : t }

/**
 * What kind of file some bytes are. The answer comes from what is inside, never from the name. Nothing is unpacked or
 * run here: for a packed file only its own list of names is looked at, for an old Office file only its list of parts.
 */
import { constants, inflateRawSync } from 'node:zlib'

export const MAX_FILE = 20 * 1024 * 1024

export type Family = 'word' | 'sheet' | 'slides' | 'pdf' | 'text' | 'picture' | 'zip'
/** Every kind Forge takes. `box`: which reader of the office box opens it. `macros`: it may hold small programs; they are never opened. */
const KINDS = {
  pdf: { family: 'pdf', box: 'pdf' },
  docx: { family: 'word', box: 'docx' }, docm: { family: 'word', box: 'docx', macros: true }, doc: { family: 'word', box: 'doc' }, odt: { family: 'word', box: 'odt' },
  xlsx: { family: 'sheet', box: 'xlsx' }, xlsm: { family: 'sheet', box: 'xlsx', macros: true }, xls: { family: 'sheet', box: 'xls' }, xlsb: { family: 'sheet', box: 'ods' }, ods: { family: 'sheet', box: 'ods' },
  pptx: { family: 'slides', box: 'pptx' }, pptm: { family: 'slides', box: 'pptx', macros: true }, ppt: { family: 'slides', box: 'ppt' }, odp: { family: 'slides', box: 'odp' },
  txt: { family: 'text', box: 'txt' }, csv: { family: 'text', box: 'txt' }, md: { family: 'text', box: 'txt' }, json: { family: 'text', box: 'txt' }, xml: { family: 'text', box: 'txt' },
  png: { family: 'picture', box: 'picture' }, jpg: { family: 'picture', box: 'picture' },
  zip: { family: 'zip', box: 'zip' },
} as const satisfies Record<string, { family: Family; box: string; macros?: true }>
export type FileType = keyof typeof KINDS
/** The readers of the office box. */
export type BoxType = (typeof KINDS)[FileType]['box']
export type FileProblem = 'empty' | 'too-big' | 'unknown-type' | 'locked' | 'other-packing' | 'too-many-files'

const known = (type: string): (typeof KINDS)[FileType] | null => (Object.hasOwn(KINDS, type) ? KINDS[type as FileType] : null)
export const familyOf = (type: string): Family | null => known(type)?.family ?? null
export const boxOf = (type: string): BoxType => known(type)?.box ?? 'txt'
export const mayHoldMacros = (type: string): boolean => { const k = known(type); return k !== null && 'macros' in k }
/** What has words of its own that can be read without looking at a picture or unpacking. */
export const hasWords = (type: string): boolean => { const f = familyOf(type); return f !== null && f !== 'picture' && f !== 'zip' }
/** The new Office kinds, whose parts can be changed one by one. */
export const changeable = (type: string): boolean => ['docx', 'xlsx', 'pptx'].includes(boxOf(type))
const ENDINGS = new RegExp(`\\.(${Object.keys(KINDS).join('|')}|jpeg)$`, 'i')
export const withoutEnding = (name: string): string => name.replace(ENDINGS, '')

const starts = (b: Buffer, ...head: number[]): boolean => head.every((x, i) => b[i] === x)

/** The names in a zip and where each part begins, from the list at its end. Null when it has none. */
function listOf(b: Buffer): Map<string, number> | null {
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
  if (end < 0 || end < b.length - 65_600 || end + 22 > b.length) return null
  let at = end - b.readUInt32LE(end + 12)
  // Something may stand in front of the packed parts; then every place is that much further on.
  const before = at - b.readUInt32LE(end + 16)
  const names = new Map<string, number>()
  for (let n = b.readUInt16LE(end + 10); n > 0; n--) {
    if (at < 0 || at + 46 > end || b.readUInt32LE(at) !== 0x02014b50) return null
    const long = b.readUInt16LE(at + 28)
    names.set(b.toString('utf8', at + 46, at + 46 + long), before + b.readUInt32LE(at + 42))
    at += 46 + long + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32)
  }
  return names
}
const OPEN_DOCUMENT: ReadonlyArray<readonly [string, FileType]> = [['text', 'odt'], ['spreadsheet', 'ods'], ['presentation', 'odp']]
/** A few words in a small part, such as the one in which OpenDocument says what it is. Now and then it is pressed together. */
function wordsAt(b: Buffer, from: number): string {
  if (from < 0 || from + 30 > b.length) return ''
  const at = from + 30 + b.readUInt16LE(from + 26) + b.readUInt16LE(from + 28)
  if (b.readUInt16LE(from + 8) === 0) return b.toString('latin1', at, at + 200)
  try { return inflateRawSync(b.subarray(at, at + 400), { maxOutputLength: 200, finishFlush: constants.Z_SYNC_FLUSH }).toString('latin1') } catch { return '' }
}
function packed(b: Buffer): FileType | null {
  const list = listOf(b)
  const has = (name: string): boolean => (list ? list.has(name) : b.includes(name))
  const macros = list ? [...list.keys()].some((n) => n.endsWith('vbaProject.bin')) : b.includes('vbaProject.bin')
  if (has('word/document.xml')) return macros ? 'docm' : 'docx'
  if (has('xl/workbook.xml')) return macros ? 'xlsm' : 'xlsx'
  if (has('ppt/presentation.xml')) return macros ? 'pptm' : 'pptx'
  if (!list) return null
  if (has('xl/workbook.bin')) return 'xlsb'
  if (list.has('mimetype') && list.has('content.xml')) {
    const said = wordsAt(b, list.get('mimetype')!)
    const kind = OPEN_DOCUMENT.find(([k]) => said.includes(`application/vnd.oasis.opendocument.${k}`))
    if (kind) return kind[1]
  }
  return 'zip'
}

/** The parts at the top of an old Office file. What lies inside a sheet put into a letter does not count. */
export function partsOfOld(b: Buffer): string[] {
  if (b.length < 512) return []
  const size = 1 << Math.min(16, b.readUInt16LE(30))
  const at = (sector: number): number => (sector + 1) * size
  const chain = Array.from({ length: 109 }, (_, i) => b.readUInt32LE(76 + i * 4)).filter((s) => at(s) + size <= b.length)
  const next = (sector: number): number => { const table = chain[Math.floor((sector * 4) / size)]; return table === undefined ? 0xffffffff : b.readUInt32LE(at(table) + ((sector * 4) % size)) }
  const list: Array<{ name: string; left: number; right: number; child: number }> = []
  for (let s = b.readUInt32LE(48), n = 0; at(s) + size <= b.length && n < 2000; s = next(s), n++) {
    for (let e = at(s); e + 128 <= at(s) + size; e += 128) list.push({ name: b.toString('utf16le', e, e + Math.max(0, Math.min(64, b.readUInt16LE(e + 64)) - 2)), left: b.readUInt32LE(e + 68), right: b.readUInt32LE(e + 72), child: b.readUInt32LE(e + 76) })
  }
  const out: string[] = []
  const seen = new Set<number>()
  const open = list[0] ? [list[0].child] : []
  while (open.length > 0) {
    const n = open.pop()!
    const e = list[n]
    if (!e || seen.has(n)) continue
    seen.add(n)
    out.push(e.name)
    open.push(e.left, e.right)
  }
  return out
}
function old(b: Buffer): { type: FileType } | { why: FileProblem } {
  const parts = partsOfOld(b)
  // New Office files with a password are wrapped like old ones.
  if (parts.includes('EncryptedPackage')) return { why: 'locked' }
  if (parts.includes('WordDocument')) return { type: 'doc' }
  if (parts.includes('Workbook') || parts.includes('Book')) return { type: 'xls' }
  if (parts.includes('PowerPoint Document')) return { type: 'ppt' }
  return { why: 'unknown-type' }
}

const TEXTS = ['txt', 'csv', 'md', 'json', 'xml']
/** What the bytes really are. */
export function typeOf(name: string, b: Buffer): { type: FileType } | { why: FileProblem } {
  if (b.length === 0) return { why: 'empty' }
  if (b.length > MAX_FILE) return { why: 'too-big' }
  if (starts(b, 0x50, 0x4b, 3, 4)) { const type = packed(b); return type ? { type } : { why: 'unknown-type' } }
  if (b.subarray(0, 1024).includes('%PDF-')) return { type: 'pdf' }
  if (starts(b, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { type: 'png' }
  if (starts(b, 0xff, 0xd8, 0xff)) return { type: 'jpg' }
  if (starts(b, 0xd0, 0xcf, 0x11, 0xe0)) return old(b)
  if (starts(b, 0x52, 0x61, 0x72, 0x21) || starts(b, 0x37, 0x7a, 0xbc, 0xaf)) return { why: 'other-packing' }
  const wide = starts(b, 0xff, 0xfe) || starts(b, 0xfe, 0xff)
  if (!wide && b.includes(0)) return { why: 'unknown-type' }
  if (!wide && Buffer.from(b.toString('utf8'), 'utf8').length !== b.length) return { why: 'unknown-type' }
  const ext = /\.([a-z]{2,4})$/i.exec(name)?.[1]?.toLowerCase() ?? ''
  return { type: (TEXTS.includes(ext) ? ext : 'txt') as FileType }
}

/**
 * Takes the files out of a ZIP file, also out of ZIP files inside it. Number, size and depth are limited while it
 * unpacks, whatever the file says about itself. Programs stay where they are. Part of the boxed program.
 */
import { no, Say, unpackEntry } from './parts.mjs'

const MOST_FILES = 60
const MOST_BYTES = 60 * 1024 * 1024
const MOST_ONE = 20 * 1024 * 1024
const MOST_LOOKED = 5000
/** The file itself, a ZIP in it, and one in that. */
const DEEPEST = 3
const MOST_LEFT = 40
const JUNK = /(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$|~\$)/i
const PROGRAM = /\.(exe|dll|msi|msp|com|scr|pif|cpl|sys|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|url|reg|jar|class|apk|app|dmg|pkg|deb|rpm|sh|bash|run|bin|py|pyc|rb|pl|php|so|dylib|elf|iso|img|chm|xll|xla|xlam|ppam|dotm|scf|inf|gadget)$/i
const isProgram = (name, b) => PROGRAM.test(name) || (b && ((b[0] === 0x4d && b[1] === 0x5a) || (b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46) || (b[0] === 0x23 && b[1] === 0x21)))
const isZip = (b) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4

async function opened(bytes) {
  const { default: JSZip } = await import('jszip')
  return JSZip.loadAsync(bytes, { createFolders: false }).catch((e) => no(/encrypt/i.test(String(e?.message)) ? 'locked-with-a-password' : 'cannot-be-opened'))
}
const files = (zip) => Object.values(zip.files).filter((f) => !f.dir && !JUNK.test(f.name))
/** Office files are packed too. They are one file, not a folder. */
const isFolder = (zip) => !zip.files['[Content_Types].xml'] && !zip.files.mimetype

export async function zipList(bytes) {
  const all = files(await opened(bytes))
  const kb = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
  const lines = all.slice(0, 1000).map((f) => `- ${f.name.replace(/[\u0000-\u001f]/g, '').slice(0, 300)} (${kb(f._data?.uncompressedSize ?? 0)})`)
  return { text: `A ZIP file with ${all.length} file${all.length === 1 ? '' : 's'}:\n${lines.join('\n')}${all.length > 1000 ? '\n…' : ''}`, notes: ['Only the names are read. Take the files out with files.unpack, then read them one by one.'] }
}

/** `only`: names of files wanted, or null for all. */
export async function unpackZip(bytes, only = null) {
  const out = []
  const left = []
  let room = MOST_BYTES
  let looked = 0
  const want = only?.map((n) => n.trim().toLowerCase().replaceAll('\\', '/'))
  const met = new Set()
  const wanted = (path) => { if (!want) return true; const p = path.toLowerCase(); const w = want.find((x) => p === x || p.endsWith(`/${x}`)); if (w !== undefined) met.add(w); return w !== undefined }
  const leave = (name, why) => { if (left.length < MOST_LEFT) left.push({ name: name.slice(0, 200), why }) }
  const walk = async (zip, before, deep, every) => {
    for (const f of files(zip)) {
      const path = `${before}${f.name}`
      if (++looked > MOST_LOOKED) { leave(path, 'too-many-files'); return }
      const asked = wanted(path) || every
      const mayHold = /\.zip$/i.test(f.name)
      if (!asked && !mayHold) continue
      if (isProgram(f.name)) { leave(path, 'a-program'); continue }
      if (out.length >= MOST_FILES) { leave(path, 'too-many-files'); continue }
      let b
      try { b = unpackEntry(f, Math.min(MOST_ONE, room)) } catch (e) { if (!(e instanceof Say)) throw e; if (asked) leave(path, e.message === 'too-big-inside' ? 'too-big' : 'broken'); continue }
      room -= b.length
      if (isProgram(f.name, b)) { leave(path, 'a-program'); continue }
      if (isZip(b)) {
        let inner = null
        try { inner = await opened(b) } catch (e) { if (!(e instanceof Say)) throw e; if (asked) leave(path, e.message === 'locked-with-a-password' ? 'locked' : 'broken'); continue }
        if (isFolder(inner)) {
          if (deep >= DEEPEST) leave(path, 'packed-too-deep')
          else await walk(inner, `${path}/`, deep + 1, asked)
          continue
        }
      }
      if (asked) out.push({ name: path, bytes: b })
    }
  }
  await walk(await opened(bytes), '', 1, want === undefined)
  return { files: out, left, missing: (want ?? []).filter((w) => !met.has(w)).slice(0, 20) }
}

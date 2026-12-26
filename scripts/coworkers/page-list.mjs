// Writes docs/COWORKERS_FOR_THE_PAGE.md: every address a page can call, out of the code itself.
//   node scripts/coworkers/page-list.mjs          writes it
//   node scripts/coworkers/page-list.mjs --check  says whether it still fits the code
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = 'app/api/coworkers'
const DOC = 'docs/COWORKERS_FOR_THE_PAGE.md'
const read = (f) => readFileSync(f, 'utf8').replaceAll('\r\n', '\n')
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name === 'route.ts' ? [path.join(d, e.name).replaceAll('\\', '/')] : []))

/** What a person does with it, by the first part of the address. Each address is in exactly one group. */
const GROUPS = [
  ['Jobs and the talk', ['jobs', 'answer', 'choices', 'edit', 'steps', 'problem', 'to-open', 'wake', 'week', 'welcome', 'offers', 'no', 'usage', 'stop-all']],
  ['Yes, own devices and signing', ['yes', 'devices', 'own-rules', 'may']],
  ['Files and folders', ['files', 'folder', 'keep', 'shelf']],
  ['The coworkers’ own browser: watching, taking over, ready steps', ['browser']],
  ['The person’s Chrome, PC and programs', ['computers', 'programs', 'shown', 'rig-access']],
  ['Coworkers, skills and tools', ['mates', 'skills', 'tools', 'microsoft', 'autodesk']],
  ['Memory, company papers, registers and boards', ['notes', 'books', 'registers', 'boards', 'hand-overs']],
  ['Repeating jobs, reminders, waiting for mail', ['schedules', 'reminders', 'mail-notes', 'mail-starts', 'awaited', 'notices']],
  ['Voice and recordings', ['voice']],
  ['AI models and money', ['models', 'costs']],
  ['For admins', ['setup', 'rights', 'rules', 'switches', 'alerts', 'record', 'callers', 'calls', 'firm-checks', 'leave-firm', 'leave-person', 'rig', 'health']],
]
/** Called by the add-on, the Windows helper or the worker, never by a page. */
const NOT_THE_PAGE = ['link', 'browser-line']

/** From `at`, which stands on an opening bracket, to the one that closes it. Words in quotes are passed over. */
function closed(s, at) {
  let deep = 0
  for (let i = at, quote = ''; i < s.length; i++) {
    const c = s[i]
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = '' }
    else if (c === "'" || c === '"' || c === '`') quote = c
    else if ('([{'.includes(c)) deep++
    else if (')]}'.includes(c) && --deep === 0) return s.slice(at, i + 1)
  }
  return s.slice(at)
}
const short = (z) => z.replace(/\/\*\*?[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replaceAll('z.', '').replaceAll('.strict()', '').replaceAll('strictObject(', 'object(').trim()
/** The last thing given to `route(` is the form of what is sent; it may stand under a name of its own. */
function sends(s, call) {
  const at = Math.max(call.lastIndexOf('z.object('), call.lastIndexOf('z.strictObject('), call.lastIndexOf('z.discriminatedUnion('))
  const first = [/,\s*z\.(strictObject|object|discriminatedUnion|union)\(/.exec(call)?.index, /^\w+\(z\./.test(call) ? call.indexOf('(z.') - 1 : undefined].filter((n) => n !== undefined)
  if (at >= 0 && first.length > 0) { const from = call.indexOf('z.', Math.min(...first)); return short(call.slice(from, call.indexOf('(', from)) + closed(call, call.indexOf('(', from))) }
  for (const m of s.matchAll(/const (\w+)(?::[^=\n]+)? = (z\s*\.\w+)\(/g)) if (new RegExp(`(?:\\(|, ?)${m[1]}(?:\\)|,)`).test(call)) return short(m[2] + closed(s, m.index + m[0].length - 1))
  return /octet-stream|, undefined, /.test(call) ? 'the bytes of a file' : ''
}
const parts = (file) => {
  const s = read(file)
  const found = [...s.matchAll(/export const (GET|POST) = (\w+(?:<[^>]*>)?\()/g)].map((m) => {
    const open = m.index + m[0].length - 1
    const call = m[2] + closed(s, open).slice(1)
    const above = s.slice(0, m.index).trimEnd()
    const says = above.endsWith('*/') ? above.slice(above.lastIndexOf('/**') + 3, -2).replace(/\n\s*\*/g, ' ').replace(/\s+/g, ' ').trim() : ''
    return { way: m[1], says, sends: m[1] === 'POST' ? sends(s, call) : '' }
  })
  // Other forms (for other services, a file as it is): only that they are there.
  if (found.length === 0) { const m = /export (?:async function|function|const) (GET|POST)/.exec(s); if (!m) throw new Error(`nothing found in ${file}`); found.push({ way: m[1], says: (/\/\*\*([\s\S]*?)\*\//.exec(s)?.[1] ?? '').replace(/\n\s*\*/g, ' ').replace(/\s+/g, ' ').trim(), sends: '' }) }
  return { address: file.slice(ROOT.length + 1, -'/route.ts'.length), found }
}
const all = walk(ROOT).sort().map(parts)
const first = (a) => a.address.split('/')[0]
const lost = all.filter((a) => !NOT_THE_PAGE.includes(first(a)) && !GROUPS.some(([, f]) => f.includes(first(a))))
if (lost.length > 0) throw new Error(`in no group: ${lost.map((a) => a.address).join(', ')}`)

const lines = (a) => a.found.map((f) => `- **${f.way === 'GET' ? 'reads' : 'does'}** \`${a.address}\`${f.says ? ` ${f.says}` : ''}${f.sends ? `\n  - sends: \`${f.sends.replaceAll('`', '')}\`` : ''}`)
const list = GROUPS.map(([name, f]) => `### ${name}\n\n${all.filter((a) => f.includes(first(a))).flatMap(lines).join('\n')}\n`).join('\n')
const MARK = '<!-- From here on written by scripts/coworkers/page-list.mjs. Do not change by hand. -->'
const head = read(DOC).split(MARK)[0].trimEnd()
const now = `${head}\n\n${MARK}\n\n## Every address (${all.filter((a) => !NOT_THE_PAGE.includes(first(a))).length})\n\n${list}`
if (process.argv.includes('--check')) { if (read(DOC) !== now) { console.error('The list no longer fits the code. Run: node scripts/coworkers/page-list.mjs'); process.exit(1) } } else writeFileSync(DOC, now)

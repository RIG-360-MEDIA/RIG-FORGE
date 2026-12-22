// Breaks one rule of the Windows guard at a time (in a copy) and checks that a test notices.
//   node scripts/coworkers/windows-breaks.mjs [words in the name]
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const TEST = 'tests/coworkers-lab/windows/windows-guard.lab.ts'
/** [name, from, to] */
const BREAKS = [
  ['window not compared before acting', 'if (Print(w, items) != seen) throw new Refused("window-changed");', ''],
  ['names left out of the fingerprint', '{ i.role, i.name, i.id,', '{ i.role, i.id,'],
  ['text left out of the fingerprint', 'i.password ? "hidden" : i.value, i.enabled, i.content }', 'i.enabled, i.content }'],
  ['no yes needed', 'if (kind == "yes" && !approved)', 'if (false)'],
  ['any answer counts as a yes', 'true.Equals(r["approved"])', 'r["approved"] != null'],
  ['a yes opens everything', 'if (kind == "never" || kind == "person") throw', 'if (!approved && kind != "yes" && kind != "free") throw'],
  ['a button in a message can be free', 'if (!i.content && (p.free', 'if ((p.free'],
  ['message drawings not noticed', 'i.content = content || page;', 'i.content = false;'],
  ['twins not noticed', 'return same > 1 ? "person" : "yes";', 'return "yes";'],
  ['nameless and tricky names pass', 'if (i.name.Trim() == "" || i.name.Any(', 'if (false && i.name.Any('],
  ['macros can be pressed', 'if (Runs.IsMatch(i.name) || (p.never', 'if ((p.never'],
  ['person-only programs get pressed', 'if (p.level == "person") return "person";', ''],
  ['buttons that are off get pressed', 'if (!i.enabled) throw new Refused("control-is-off");', ''],
  ['password boxes are shown like others', 'value = i.password ? "(hidden)" : i.value, enabled', 'value = i.value, enabled'],
  ['passwords are typed', 'if (i.password) throw new Refused("password-field");', ''],
  ['odd characters are typed', '|| text.Any(c => char.IsControl(c)', '|| false && text.Any(c => char.IsControl(c)'],
  ['any folder when typing', 'if (i.fileBox) text = Folders.Check(text, cfg.folders);', 'if (false) { }'],
  ['folder not checked when Save is pressed', 'if (i.fileBox && kind != "free") foreach', 'if (false) foreach'],
  ['never list not read again at start', 'if (p == null || Never.Is(p.path))', 'if (p == null)'],
  ['a program can be missing from the list', 'if (p == null || Never.Is(path)) throw new Refused("program-not-allowed");\n    if (Win.Elevated', 'if (p == null) p = cfg.programs[0];\n    if (Win.Elevated'],
]
const only = process.argv.slice(2).join(' ')
const source = readFileSync('coworkers/windows/Guard.cs', 'utf8').replace(/\r\n/g, '\n')
const tmp = mkdtempSync(path.join(process.env.COWORKERS_LAB_TMP ?? os.tmpdir(), 'breaks-'))

function run(file) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--import', 'tsx', '--test', '--test-reporter=tap', TEST], { env: { ...process.env, COWORKERS_GUARD_SOURCE: file } })
    let out = ''
    const timer = setTimeout(() => p.kill(), 400_000)
    p.stdout.on('data', (d) => { out += d })
    p.stderr.on('data', (d) => { out += d })
    p.on('close', () => { clearTimeout(timer); resolve(out) })
  })
}

let missed = 0
for (const [name, from, to] of BREAKS.filter((b) => b[0].includes(only))) {
  const found = source.split(from).length - 1
  const file = path.join(tmp, 'Guard.cs')
  writeFileSync(file, source.replace(from, () => to))
  const out = found === 1 ? await run(file) : ''
  const first = /^not ok \d+ - (.*)$/m.exec(out)?.[1]
  const bad = found !== 1 || /error CS\d+|hookFailed/.test(out) || (!first && !/^# fail 0$/m.test(out))
  if (bad || !first) missed += 1
  console.log(`${bad ? `BAD BREAK (${found})` : first ? 'caught' : 'MISSED'}  ${name}${first ? `  (${first.slice(0, 90)})` : ''}`)
}
rmSync(tmp, { recursive: true, force: true })
console.log(`${missed} not caught`)
process.exit(missed ? 1 : 0)

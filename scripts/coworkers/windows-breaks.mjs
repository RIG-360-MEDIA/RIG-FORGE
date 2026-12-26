// Breaks one rule of the Windows guard at a time (in a copy) and checks that a test notices.
//   node scripts/coworkers/windows-breaks.mjs [words in the name]
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const TEST = 'tests/coworkers-lab/windows/windows-guard.lab.ts'
/** [name, from, to] */
const BREAKS = [
  ['window not compared before acting', 'if (Print(w, items) != seen && (', 'if (false && ('],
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
  ['a window with a password box is read', 'var items = Shown(handle, out w, out p); // a sign-in is not read either', 'w = Open(handle, out p); var items = Read(w);'],
  ['odd characters are typed', 'if (text == null || text.Length > MaxText || text.Any(', 'if (text == null || text.Length > MaxText || false && text.Any('],
  ['any folder when typing', 'if (i.fileBox) text = Folders.Check(text, cfg.folders);', 'if (false) { }'],
  ['folder not checked when Save is pressed', 'if (i.fileBox && kind != "free") foreach', 'if (false) foreach'],
  ['never list not read again at start', 'if (p == null || Never.Is(p.path))', 'if (p == null)'],
  ['a program can be missing from the list', 'if (p == null || Never.Is(path)) throw new Refused("program-not-allowed");\n    if (Win.Elevated', 'if (p == null) p = cfg.programs[0];\n    if (Win.Elevated'],
]
const only = process.argv.slice(2).join(' ')
const source = readFileSync('coworkers/windows/Guard.cs', 'utf8').replace(/\r\n/g, '\n')
const tmp = mkdtempSync(path.join(process.env.COWORKERS_LAB_TMP ?? os.tmpdir(), 'breaks-'))

function run(file, test = TEST, helper = '') {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--import', 'tsx', '--test', '--test-reporter=tap', test], { env: { ...process.env, COWORKERS_GUARD_SOURCE: file, COWORKERS_HELPER_SOURCE: helper, COWORKERS_FILES_SOURCE: helper ? path.join(tmp, 'Files.cs') : '', COWORKERS_INSIDE_SOURCE: helper ? path.join(tmp, 'Inside.cs') : '' } })
    let out = ''
    const timer = setTimeout(() => spawnSync('taskkill', ['/pid', String(p.pid), '/t', '/f']), 400_000)
    p.stdout.on('data', (d) => { out += d })
    p.stderr.on('data', (d) => { out += d })
    p.on('close', () => { clearTimeout(timer); resolve(out) })
  })
}

/** Real kinds of forms. */
const FORM_TEST = 'tests/coworkers-lab/windows/windows-form.lab.ts'
const FORM_BREAKS = [
  ['form: another choice is not noticed', 'i.id, i.chosen, i.whole,', 'i.id, i.whole,'],
  ['form: a change far down a long text is not noticed', 'i.id, i.chosen, i.whole,', 'i.id, i.chosen,'],
  ['form: a box in front is not noticed', 'throw new Refused("dialog-in-front")', '{ }'],
  ['form: a yes is carried out on a window that changed', 'if (Print(w, items) != seen && (!moved ||', 'if (Print(w, items) != seen && moved && (!moved ||'],
  ['form: a dropdown says yes to anything', 'throw new Refused("not-in-the-list"); return; }', 'return; return; }'],
  ['form: ticks are not on the card', 'Ticked(i) ??', '(string)null ??'],
]
/** The same for the helper and the link: judged by the end-to-end test. A third item names the file. */
const APPS_TEST = 'tests/coworkers-lab/windows/apps.lab.ts'
const HELPER = readFileSync('coworkers/windows/Helper.cs', 'utf8').replace(/\r\n/g, '\n')
const FILES = readFileSync('coworkers/windows/Files.cs', 'utf8').replace(/\r\n/g, '\n')
const INSIDE = readFileSync('coworkers/windows/Inside.cs', 'utf8').replace(/\r\n/g, '\n')
const HELPER_TEST = 'tests/coworkers-lab/windows/helper.lab.ts'
const APPS_BREAKS = [
  ['helper: signature not checked', 'if (!k.VerifyData(', 'if (false && !k.VerifyData('],
  ['helper: runs a command twice', 'if (s.done.Contains(id)) return null;', ''],
  ['helper: late commands run', '|| !(Convert.ToInt64(c["expiresAt"]) > now)', ''],
  ['helper: commands for another PC run', '|| (string)c["computerId"] != l.computerId', ''],
  ['helper: pause does nothing', 'if (paused) throw', 'if (false) throw'],
  ['helper: keeps its key after removal', '{ Forget("This PC was removed in Forge."); onStatus("Removed in Forge"); return; }', '{ onStatus("Removed in Forge"); return; }'],
  ['helper: plain http anywhere', 'if (u.Scheme != "https" && !(', 'if (false && !('],
  ['guard: the card is not compared', 'if (p.id != program || items[0].name != title || filled == null', 'if (false && filled == null', 'guard'],
  ['guard: a missing field is not noticed', '|| filled.Count != now.Count', '', 'guard'],
  ['guard: the button name is not compared', '.name != name) throw new Refused("not-on-the-card")', '.name == null) throw new Refused("not-on-the-card")', 'guard'],
  ['guard: the free door presses anything', 'return Press(win(), s("key"), s("seen"), false);', 'return Press(win(), s("key"), s("seen"), true);', 'guard'],
  ['guard: links out of a folder are followed', '& FileAttributes.ReparsePoint) != 0) throw', '& FileAttributes.ReparsePoint) == (FileAttributes)(-1)) throw', 'guard'],
  ['guard: any folder is a ticked one', 'if (!allowed.Any(a =>', 'if (false && !allowed.Any(a =>', 'guard'],
  ['guard: hidden streams and server paths pass', '|| raw.IndexOf(\':\', 2) >= 0) throw', ') throw', 'guard'],
  ['files: an old card still counts', 'if (Seen(f) != S(a, "seen")) throw', 'if (false) throw', 'files'],
  ['files: a taken name is written over', 'if (File.Exists(to) || Directory.Exists(to)) throw new Refused("name-is-taken");', 'if (File.Exists(to)) File.Delete(to);', 'files'],
  ['files: a saved file is not compared', 'if (hash != S(a, "sha256")) throw', 'if (false) throw', 'files'],
  ['files: a file can become a program', 'if (!string.Equals(Path.GetExtension(to), f.Extension, StringComparison.OrdinalIgnoreCase)) throw', 'if (to == null) throw', 'files'],
  ['files: search follows links', 'if (!Plain(x.Attributes)) continue;\n        var f', 'var f', 'files'],
  ['files: parts are left behind', '} finally { File.Delete(part); }', '} finally { }', 'files'],
  ['files: one bad file hides the rest', 'if (done == 0) throw', 'if (not.Count > 0) throw', 'files'],
  ['files: parts land in the wrong place', 'FileAccess.Write)) { s.Seek((long)part * Part, SeekOrigin.Begin); s.Write', 'FileAccess.Write)) { s.Write', 'files'],
  ['inside: one of the words is enough', 'return seen.All(x => x);', 'return seen.Any(x => x);', 'inside'],
  ['inside: the whole line leaves the PC', 'PartLong = 160', 'PartLong = 16000', 'inside'],
  ['inside: any folder is looked into', 'PcFiles.Folder(folder, folders)', 'folder', 'inside'],
  ['inside: what a document points to is followed', 'DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null', 'DtdProcessing = DtdProcessing.Parse, XmlResolver = new XmlUrlResolver()', 'inside'],
  ['inside: a bomb is unpacked', 'MaxCharactersInDocument = MaxChars, ', '', 'inside'],
  ['inside: links are followed', 'if (!PcFiles.Plain(x.Attributes)) continue;', '', 'inside'],
  ['inside: Hindi figures are other figures', "if (b[i] >= '\\u0966' && b[i] <= '\\u096F') b[i]", 'if (false) b[i]', 'inside'],
  ['inside: broken files are not counted', 'broken++; continue;', 'continue;', 'inside'],
]

let missed = 0
const all = [...BREAKS.map((b) => [...b, 'old']), ...FORM_BREAKS.map((b) => [...b, 'form']), ...APPS_BREAKS.map((b) => (b.length === 4 ? b : [...b, 'helper']))]
const chosen = all.filter((b) => b[0].includes(only))
// A test that already fails would "catch" everything, so the tests must pass first.
const own = (kind) => kind === 'old' || kind === 'form'
for (const [kind, test] of [['old', TEST], ['form', FORM_TEST], ['new', APPS_TEST]]) {
  if (!chosen.some((b) => (own(b[3]) ? b[3] : 'new') === kind)) continue
  for (const [n, text] of [['Guard.cs', source], ['Helper.cs', HELPER], ['Files.cs', FILES], ['Inside.cs', INSIDE]]) writeFileSync(path.join(tmp, n), text)
  const out = await run(path.join(tmp, 'Guard.cs'), test, own(kind) ? '' : path.join(tmp, 'Helper.cs'))
  if (!/^# fail 0$/m.test(out) || !/^# pass [1-9]/m.test(out)) {
    console.log(`the tests fail before any break: ${/^not ok \d+ - (.*)$/m.exec(out)?.[1] ?? out.slice(-300)}`)
    process.exit(2)
  }
}
for (const [name, from, to, kind] of chosen) {
  const base = kind === 'helper' ? HELPER : kind === 'files' ? FILES : kind === 'inside' ? INSIDE : source
  const found = base.split(from).length - 1
  const file = path.join(tmp, 'Guard.cs')
  const helper = path.join(tmp, 'Helper.cs')
  writeFileSync(file, kind === 'helper' || kind === 'files' || kind === 'inside' ? source : source.replace(from, () => to))
  writeFileSync(path.join(tmp, 'Files.cs'), kind === 'files' ? FILES.replace(from, () => to) : FILES)
  writeFileSync(path.join(tmp, 'Inside.cs'), kind === 'inside' ? INSIDE.replace(from, () => to) : INSIDE)
  writeFileSync(helper, kind === 'helper' ? HELPER.replace(from, () => to) : HELPER)
  const out = found === 1 ? await run(file, kind === 'old' ? TEST : kind === 'form' ? FORM_TEST : kind === 'inside' ? HELPER_TEST : APPS_TEST, own(kind) ? '' : helper) : ''
  const first = /^not ok \d+ - (.*)$/m.exec(out)?.[1]
  const bad = found !== 1 || /error CS\d+|hookFailed/.test(out) || (!first && !/^# fail 0$/m.test(out))
  if (bad || !first) missed += 1
  console.log(`${bad ? `BAD BREAK (${found})` : first ? 'caught' : 'MISSED'}  ${name}${first ? `  (${first.slice(0, 90)})` : ''}`)
}
rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
console.log(`${missed} not caught`)
process.exit(missed ? 1 : 0)

// Files with keys and passwords stay closed on the person's PC; ordinary files with alike names do not. The helper's own
// list is read from its text, tried with the same names, and must be the same.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { CLOSED, isClosed, mustBeOpen, onlyOpen } from '../../../lib/coworkers/key-files'

const read = (f: string): string => readFileSync(`coworkers/windows/${f}`, 'utf8').replace(/\r\n/g, '\n')
const guard = read('Guard.cs')
const W = (n: string): string => `D:\\Projects\\${n}`

const SHUT = [
  '.env', '.ENV', '.env.local', '.env.production.bak', 'prod.env', '.npmrc', '.git\\config', '.ssh\\known_hosts', 'site\\.aws\\credentials', 'id_rsa', 'ID_RSA', 'id_rsa.pub', 'id_ed25519', 'id_ecdsa_sk', 'id_rsa old',
  'server.pem', 'server.pem.txt', 'server.key', 'site.key.old', 'firm.pfx', 'firm.p12', 'AuthKey.p8', 'office.kdbx', 'office.kdbx.bak', 'office.kdb', 'putty.ppk', 'app.jks', 'office.ovpn',
  'credentials.json', 'aws_credentials.csv', 'secrets.yaml', 'client_secret_12.apps.example.com.json', 'service-account-prod.json', 'admin_accessKeys.csv', 'passwords.txt', 'Password.docx', 'client passwords.xlsx', 'Chrome Passwords.csv', 'पासवर्ड.txt',
  'Login Data', 'Login Data For Account', 'logins.json', 'key4.db', 'cookies.sqlite', 'AppData\\Roaming\\x.txt', 'Chrome\\User Data\\Default\\Bookmarks', 'User Data\\Profile 2\\x.txt', 'Firefox\\Profiles\\ab12.default\\prefs.js',
]
const OPEN = [
  'keynote.pptx', 'key plan.pdf', 'Environment report.docx', 'Key Plan.key plan.dwg', 'keys.docx', 'Door keys.xlsx', 'Key schedule.xlsx', 'monkey.jpg', 'turnkey.pdf', 'low-key.png', 'env.pdf', 'environment.txt', 'Environmental clearance.pdf',
  'passport.pdf', 'Password policy.pdf', 'Passage.docx', 'Compass.txt', 'Credentials of the firm.pdf', 'credentials.pptx', 'Our credentials.docx', 'Secretary letter.docx', 'secretariat building.txt', 'Section 2.4.pdf', 'A.1 plan.pdf', 'v1.2.docx',
  'id_card.pdf', 'id_rsa-colour.pdf'.replace('rsa', 'raster'), 'rsa.txt', 'Perm.docx', 'permit.pem.pdf'.replace('.pem', ''), 'open.pdf', 'User Data\\list.xlsx', 'Profiles\\steel.pdf', 'Cookies and tea.docx', 'login.docx', 'Web data.xlsx', 'Site.Key Plans\\a.pdf', 'पासवर्ड नीति.pdf',
]

test('names of key and password files are closed, whatever their case; ordinary ones are open', () => {
  for (const n of SHUT) assert.equal(isClosed(W(n)), true, n)
  for (const n of OPEN) assert.equal(isClosed(W(n)), false, n)
  for (const p of ['D:/Projects/.env', 'D:/Projects/.ssh/config', 'D:/Projects/id_rsa', 'D:\\Projects\\.env ', 'D:\\Projects\\server.pem.', 'D:\\.hidden\\plan.pdf']) assert.equal(isClosed(p), true, p)
})

test('a folder is judged by its place, not as a file', () => {
  for (const f of ['Passwords.txt', 'North.key', 'Credentials', 'Projects']) assert.equal(isClosed(W(f), true), false, f)
  for (const f of ['.ssh', 'AppData', 'AppData\\Local', 'User Data\\Default']) assert.equal(isClosed(W(f), true), true, f)
})

test('the helper has the same four rules, and they say the same about the same names', () => {
  const its = Object.fromEntries([...guard.matchAll(/static readonly Regex (Every|Ending|Named|Place) = new Regex\(@"([^"]*)", RegexOptions\.IgnoreCase \| RegexOptions\.CultureInvariant\);/g)].map((m) => [m[1]!.toLowerCase(), m[2]!]))
  assert.deepEqual(its, { ...CLOSED })
  assert.match(guard, /return names\.Any\(n => Every\.IsMatch\(n\)\) \|\| Ending\.IsMatch\(last\) \|\| Named\.IsMatch\(last\) \|\| Place\.IsMatch\(full\);/)
})

test('every path in a command is looked at, however deep, and typed ones too', () => {
  const shut = (args: unknown): void => assert.throws(() => mustBeOpen(args), { name: 'NotDoneError', message: 'kept-closed' }, JSON.stringify(args))
  for (const args of [{ path: W('.env') }, { folder: W('.ssh') }, { paths: [W('a.txt'), W('id_rsa')] }, { files: [{ from: W('a.txt'), to: W('b.txt') }, { from: W('a.txt'), to: W('x.pem') }] }, { program: 'draw', file: W('x.kdbx') }, { text: ` "${W('.env')}" ` }]) shut(args)
  for (const args of [{ path: W('key plan.pdf') }, { folder: null }, { text: 'Write .env files only on the server' }, { text: `See ${W('plan.pdf')}` }, { words: '.env' }, {}, null]) mustBeOpen(args)
})

test('a list from the PC loses the closed ones; other answers and odd ones stay as they are', () => {
  const files = [{ path: W('.env'), parts: ['x'] }, { path: W('plan.pdf') }]
  assert.deepEqual(onlyOpen('pc.list', { folders: [W('.git'), W('Site')], files, more: false }), { folders: [W('Site')], files: [{ path: W('plan.pdf') }], more: false })
  assert.deepEqual(onlyOpen('pc.inside', { files }), { files: [{ path: W('plan.pdf') }] })
  assert.deepEqual(onlyOpen('pc.kept', { copies: files }), { copies: [{ path: W('plan.pdf') }] })
  assert.deepEqual(onlyOpen('pc.now', { files }), { files })
  for (const odd of [null, 'x', [1], { files: 3 }]) assert.deepEqual(onlyOpen('pc.list', odd), odd)
})

test('the helper asks at every path: by name, and whether Windows hides it anywhere above; its lists leave them out', () => {
  const check = guard.slice(guard.indexOf('public static string Check('), guard.indexOf('/// Numbers Windows gives'))
  assert.match(check, /if \(Closed\(full\)\) throw new Refused\("kept-closed"\);\s+for \(var d = full; d != null; d = Path\.GetDirectoryName\(d\)\) \{/)
  assert.match(check, /if \(Path\.GetDirectoryName\(d\) != null && \(a & \(FileAttributes\.Hidden \| FileAttributes\.System\)\) != 0\) throw new Refused\("kept-closed"\);/)
  const files = read('Files.cs')
  assert.match(files, /bool Shown\(FileSystemInfo x\) \{ return Plain\(x\.Attributes\) && !Folders\.Closed\(x is DirectoryInfo \? x\.FullName \+ @"\\x" : x\.FullName\); \}/)
  assert.equal((files.match(/Where\(x => Shown\(x\)\)|if \(!Shown\(x\)\) continue;/g) ?? []).length, 3)
  assert.match(read('Inside.cs'), /if \(!PcFiles\.Shown\(x\)\) continue;/)
})

test('the choice of a folder: no whole disk, not the home folder or above it, not where programs keep their own', () => {
  const why = guard.slice(guard.indexOf('public static string Why('), guard.indexOf('/// The full path if it is a plain file'))
  for (const part of ['SpecialFolder.UserProfile', 'In(own, dir)', 'SpecialFolder.ApplicationData', 'SpecialFolder.LocalApplicationData', ', home };', 'In(dir, k) || In(k, dir)', 'Path.GetPathRoot(dir)', 'Check(End(dir) + "x", new[] { dir })']) assert.ok(why.includes(part), part)
  const helper = read('Helper.cs')
  assert.match(helper, /var no = Folders\.Why\(d\.SelectedPath, link\.home\); if \(no != null\) \{ MessageBox\.Show\(this, no, "Forge Helper"\); return; \}/)
  assert.match(helper, /folders = s\.folders\.Where\(x => Folders\.Why\(x, home\) == null\)\.ToArray\(\)/, 'also one that was ticked before')
})

test('reading a window: a private one is refused first, and one list says which fields are secret', () => {
  const look = guard.slice(guard.indexOf('public object Look(int handle) {'), guard.indexOf('Item Find('))
  assert.match(look, /var items = Shown\(handle, out w, out p\);/)
  assert.match(look, /value = i\.secret \? "\(hidden\)" : i\.value/)
  assert.match(guard, /i\.secret && !string\.IsNullOrEmpty\(i\.value\) \? "\(hidden\)" : i\.value\);/)
  assert.match(guard, /i\.cell && !i\.secret && !i\.password/, 'a cell too')
  assert.match(guard, /return password \|\| \(cell \|\| Guard\.Holds\.Contains\(role\)\) && role != "document" && Watch\.Secret\.IsMatch\(name \+ " " \+ id\);/)
  assert.match(guard, /if \(PrivateWindow\.Is\(items\[0\]\.name\) \|\| PrivateWindow\.Is\(Win\.Title\(w\)\) \|\| items\.Any\(i => i\.password\)\) throw new Refused\("private-window"\);/)
  assert.equal((['Guard.cs', 'Watch.cs', 'Helper.cs', 'Files.cs'].map(read).join('\n').match(/aadhaar/g) ?? []).length, 1, 'one list')
  assert.match(guard, /if \(i\.password\) throw new Refused\("password-field"\);/, 'and nothing is typed into one, should it turn up later')
  // The guard is also built alone, and needs that list then too.
  assert.match(readFileSync('coworkers/windows/build.mjs', 'utf8'), /const PARTS = \[[^\]]*'Watch', 'Letter'\]/)
})

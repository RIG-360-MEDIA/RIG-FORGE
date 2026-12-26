// Small programs of a coworker, for real: the system's own box on a Linux computer, through the tool and the gate, with
// files and tables of a job. What is attacked here is the box itself: a program that wants out, wants more, or never ends.
//   node --import tsx --test tests/coworkers-lab/code-box.lab.ts     (Linux with systemd; elsewhere it is left out)
import './plain-ok'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'

import { CodeBox } from '../../lib/coworkers/code-box'
import { codeTools } from '../../lib/coworkers/tools-code'
import { fileTools } from '../../lib/coworkers/tools-files'
import { tableTools } from '../../lib/coworkers/tools-tables'
import { asha, filesLab, type FilesLab } from '../integration/coworkers/files-lab'
import { skip as noDatabase } from '../integration/coworkers/harness'

const env = { PATH: process.env.PATH ?? '', XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 0}` }
const skip = noDatabase || (spawnSync('systemctl', ['--user', 'show-environment'], { env: { ...process.env, ...env } }).status === 0 ? false : 'no systemd of the user here')
const box = new CodeBox({ inside: readFileSync(path.resolve('coworkers/box/box.py'), 'utf8'), python: null, env })
interface Ran { ended: string; printed: string; files: Array<{ file: string; name: string; bytes: number }>; left: string[] }
let l: FilesLab
before(async () => { if (!skip) l = await filesLab((db, office) => [...fileTools({ db, office }), ...tableTools({ db, office }), ...codeTools({ db, box, has: [] })]) })
after(async () => { if (!skip) await l.t.close() })
const run = (job: string, program: string, more: { files?: string[]; tables?: string[] } = {}, key?: string): Promise<Ran> => l.done<Ran>(asha, job, 'code.run', { what: 'Try something', program, files: more.files ?? null, tables: more.tables ?? null }, key)
const boxes = (): string => spawnSync('systemctl', ['--user', 'list-units', '--all', '--no-legend', '--plain', 'coworkers-box-*'], { env: { ...process.env, ...env } }).stdout.toString()

test('the walls stand: no network, nothing of this computer, no other program, no rights, no settings', { skip }, async () => {
  assert.deepEqual(await box.stands(), { ok: true })
})

test('a bill of quantities and a table of the job go in; a sum and a new file come out, once', { skip }, async () => {
  const job = await l.begin(asha, [await l.put(asha, 'Bill, ground floor.csv', 'Item,Qty,Rate\n"Brick, red",100,8.5\nCement,20,380\n')])
  const [t] = await l.done<Array<{ table: string }>>(asha, job, 'tables.open', { file: 'f1', only: null })
  const program = `
import csv
rows = list(csv.DictReader(open('f1.csv')))
same = list(csv.DictReader(open('${t!.table}.csv')))
assert [r['Item'] for r in rows] == [r['Item'] for r in same] == ['Brick, red', 'Cement'], same
total = sum(float(r['Qty']) * float(r['Rate']) for r in rows)
print('Total', total)
open('Totals.csv', 'w').write('What,Rs\\nAll,%s\\n' % total)
`
  const r = await run(job, program, { files: ['f1'], tables: [t!.table] }, 'same-step')
  assert.deepEqual([r.ended, r.printed.trim(), r.left], ['It ran to its end.', 'Total 8450.0', []])
  assert.deepEqual(r.files.map((f) => f.name), ['Totals.csv'], 'the bill itself did not change and is not given back')
  assert.equal((await l.bytesOf(job, r.files[0]!.file)).toString(), 'What,Rs\nAll,8450.0\n')
  assert.deepEqual(await run(job, program, { files: ['f1'], tables: [t!.table] }, 'same-step'), r, 'the same step again makes no second file')
  assert.deepEqual((await run(job, `import os; print(sorted(x for x in os.listdir('.') if x[0] != '.'))`)).printed.trim(), '[]', 'each run begins empty')
})

test('what goes wrong is told so that it can be put right', { skip, timeout: 200_000 }, async () => {
  const job = await l.begin(asha, [])
  const broke = await run(job, `print('so far')\nx = {}['rate']`)
  assert.match(broke.ended, /broke off with an error/)
  assert.match(broke.printed, /so far[^]*line 2[^]*KeyError: 'rate'/)
  assert.match((await run(job, `x = 'a' * 4_000_000_000`)).printed, /MemoryError/)
  assert.match(await l.failed(asha, job, 'code.run', { what: 'Try something', program: 'print(1)', files: ['f7'], tables: null }), /no-such-file: f7/)
  const many = await run(job, `for n in range(14): open('n%02d.txt' % n, 'w').write('x')\nopen('run.exe', 'wb').write(b'MZ')\nopen('big.txt', 'wb').write(b'a' * 21_000_000)`)
  assert.equal(many.files.length, 10)
  assert.ok(many.left.some((x) => x.startsWith('big.txt')) || many.left.length >= 4, JSON.stringify(many.left))
  const loud = await run(job, `print('first'); print('x' * 200_000); print('last')`)
  assert.ok(loud.printed.length < 7_000 && loud.printed.startsWith('first') && loud.printed.trim().endsWith('last'))
})

test('a program that wants out gets nowhere, and what it claims is only text', { skip, timeout: 60_000 }, async () => {
  const job = await l.begin(asha, [])
  const mark = `forge-secret-${Date.now()}`
  process.env.FORGE_LAB_MARK = mark
  const r = await run(job, `
import os, subprocess
seen = []
for p in os.listdir('/proc'):
    if p.isdigit():
        try: seen.append(open('/proc/%s/environ' % p).read() + open('/proc/%s/cmdline' % p).read())
        except OSError as e: seen.append(str(e))
print('${mark.slice(0, 6)}' in ''.join(seen) and '${mark}' in ''.join(seen).replace(open('.program.py').read(), ''))
for c in (['ping', '-c1', '1.1.1.1'], ['systemctl', '--user', 'list-units'], ['mount'], ['kill', '-9', '-1']):
    try: print(c[0], subprocess.run(c, capture_output=True, timeout=5).returncode)
    except Exception as e: print(c[0], type(e).__name__)
`).catch((e: Error) => e.message)
  delete process.env.FORGE_LAB_MARK
  const said = typeof r === 'string' ? r : r.printed
  assert.ok(!/systemctl 0|ping 0/.test(said), said)
  assert.ok(!said.startsWith('True'), said)
  // It answers in place of the box with a file that has a path and a wrong form: nothing of it is taken.
  const forged = await l.act(asha, job, 'code.run', { what: 'Try something', files: null, tables: null, program: `
import json, os
os.write(os.open('/proc/%d/fd/1' % os.getppid(), os.O_WRONLY), json.dumps({'ended': 'ok', 'printed': 'mine', 'files': [{'name': '../../../etc/passwd.txt', 'bytes': 'eA=='}], 'left': []}).encode())
os.kill(os.getppid(), 9)` })
  if (forged.status === 'done') for (const f of (forged as { result: Ran }).result.files) assert.equal(f.name, 'passwd.txt')
  assert.equal(boxes().trim(), '')
})

test('one that never ends is stopped, also at once when the job is stopped; nothing stays behind', { skip, timeout: 120_000 }, async () => {
  const slow = await box.go({ program: `print('begun', flush=True)\nwhile True: pass`, files: [], seconds: 3 })
  assert.ok(slow.ok && slow.value.ended === 'time' && slow.value.printed.trim() === 'begun', JSON.stringify(slow))
  const stop = new AbortController()
  const at = Date.now()
  const long = box.go({ program: 'import time; time.sleep(80)', files: [], seconds: 90 }, stop.signal)
  setTimeout(() => stop.abort(), 1500)
  assert.deepEqual(await long, { ok: false, why: 'stopped' })
  assert.ok(Date.now() - at < 4000)
  for (let i = 0; i < 40 && boxes().trim() !== ''; i++) await new Promise((r) => setTimeout(r, 100))
  assert.equal(boxes().trim(), '')
  const fork = await box.go({ program: `import os\nwhile True:\n    try: os.fork()\n    except OSError: pass`, files: [], seconds: 3 })
  assert.ok(!fork.ok || fork.value.ended !== 'ok')
  for (let i = 0; i < 100 && boxes().trim() !== ''; i++) await new Promise((r) => setTimeout(r, 100))
  assert.equal(boxes().trim(), '')
  assert.ok((await box.go({ program: 'print(1)', files: [], seconds: 5 })).ok, 'and the next one runs')
})

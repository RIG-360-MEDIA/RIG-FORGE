// The walls around small programs, as they are asked for. That they really stand is tried in tests/coworkers-lab/code-box.lab.ts.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { boxArgs, CodeBox } from '../../../lib/coworkers/code-box'
import { asCsv, nameInBox } from '../../../lib/coworkers/tools-code'

test('every wall is asked for, and nothing of this computer but Python is let in', () => {
  const args = boxArgs({ unit: 'coworkers-box-1', seconds: 90, python: '/home/me/box-python', inside: 'x' })
  for (const w of ['PrivateNetwork=yes', 'RestrictAddressFamilies=AF_UNIX', 'PrivateUsers=yes', 'NoNewPrivileges=yes', 'MemoryMax=1536M', 'MemorySwapMax=0', 'TasksMax=64', 'RuntimeMaxSec=110']) assert.ok(args.includes(w), w)
  const seen = args.find((a) => a.startsWith('BindReadOnlyPaths='))!.slice(18).split(' ').map((p) => p.replace(/^-/, ''))
  assert.deepEqual(seen, ['/usr', '/lib', '/lib64', '/bin', '/etc/ld.so.cache', '/etc/localtime', '/etc/alternatives', '/etc/fonts', '/home/me/box-python'])
  assert.ok(args.includes('/home/me/box-python/bin/python3') && args.includes('--bounding-set=-all') === false && args.some((a) => a.includes('none $d || exit 1; fi; done; echo 0 > /proc/sys/user/max_user_namespaces && exec') && a.includes('--bounding-set=-all --inh-caps=-all --no-new-privs')))
})

test('where the system has no such box it says so, and a stopped job starts none', async () => {
  const none = new CodeBox({ inside: 'x', python: null, env: { PATH: '/nowhere' } })
  assert.deepEqual(await none.go({ program: 'print(1)', files: [], seconds: 1 }), { ok: false, why: 'box-not-working' })
  assert.equal((await none.stands()).ok, false)
  assert.deepEqual(await none.go({ program: 'print(1)', files: [], seconds: 1 }, AbortSignal.abort()), { ok: false, why: 'stopped' })
})

test('a table as the program reads it, and the names of its files', () => {
  assert.equal(asCsv({ columns: ['Item', 'Rate'], rows: [{ at: 2, cells: ['Brick, "red"', 8.5] }, { at: 3, cells: [null, 'a\nb'] }] }), 'Item,Rate\n"Brick, ""red""",8.5\n,"a\nb"\n')
  assert.deepEqual([nameInBox('f1', 'Bill (last).XLSX'), nameInBox('f2', '../x'), nameInBox('f3', 'a.b c')], ['f1.xlsx', 'f2', 'f3'])
})

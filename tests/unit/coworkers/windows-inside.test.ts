// The part of Forge Helper that looks inside files is compiled and run only on Windows (tests/coworkers-lab/windows). What
// can be said from its text is checked here on every run.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const DIR = 'coworkers/windows'
const text = readFileSync(`${DIR}/Inside.cs`, 'utf8')
const code = text.replace(/\/\/.*$/gm, '').replace(/"(?:\\.|[^"\\])*"|@"[^"]*"/g, '""')

test('it can only read: no file is written, moved or deleted, no program started, nothing sent', () => {
  assert.deepEqual([...code.matchAll(/FileAccess\.(\w+)|FileMode\.(\w+)/g)].map((m) => m[0]), ['FileMode.Open', 'FileAccess.Read'])
  assert.doesNotMatch(code, /\b(?:File|Directory)\.(?:Write|Append|Create|Delete|Move|Copy|Replace|SetA)\w*|\.(?:Delete|MoveTo|CopyTo|ExtractTo\w*)\(|\bProcess|Http|Socket|Web(?:Client|Request)|DllImport/)
})

test('a document can neither point outside nor unpack without end, and only the ticked folders are open', () => {
  assert.equal((code.match(/XmlReader\.Create\(/g) ?? []).length, 1)
  assert.match(code, /DtdProcessing = DtdProcessing\.Prohibit, XmlResolver = null, MaxCharactersInDocument = MaxChars/)
  assert.match(code, /PcFiles\.Folder\(folder, folders\)/)
})

test('it is written for the compiler that comes with Windows, and every part is built in', () => {
  assert.doesNotMatch(code, /\$""|\?\.|\?\[|\bnameof\(|\bout var\b|=> throw|\bcatch\b[^{]*\bwhen\b|\?\?=/)
  const build = readFileSync(`${DIR}/build.mjs`, 'utf8')
  for (const f of readdirSync(DIR).filter((x) => x.endsWith('.cs'))) assert.ok(build.includes(f) || build.includes(`'${f.slice(0, -3)}'`), `${f} is not built`)
})

// The add-on is plain JavaScript, so the type check never sees it. A name that does not exist, or an import another file
// does not give, is found here and not first in a browser.
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'

/** Cannot find a name, with or without a guess what was meant; a file does not give this name; no such file. */
const NAMES = new Set([2304, 2552, 2305, 2724, 2307, 2614])

function unknownNames(files: string[]): string[] {
  const program = ts.createProgram(files, { allowJs: true, checkJs: true, noEmit: true, strict: false, skipLibCheck: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ['lib.esnext.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'], types: [] })
  return files.flatMap((f) => program.getSemanticDiagnostics(program.getSourceFile(f)))
    .filter((d) => NAMES.has(d.code))
    .map((d) => `${path.basename(d.file!.fileName)}:${d.file!.getLineAndCharacterOfPosition(d.start!).line + 1} ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`)
    // What Chrome itself gives an add-on.
    .filter((line) => !/'(?:chrome|clients|registration)'/.test(line))
}

test('every name in the add-on exists, and every import is really given by the other file', () => {
  const dir = path.resolve('coworkers/extension')
  const files = readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => path.join(dir, f))
  assert.ok(files.length >= 10)
  assert.deepEqual(unknownNames(files), [])
})

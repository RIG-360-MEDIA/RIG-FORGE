// Next makes the code small for the real server. Its tool puts a constant into a plain template string and can lose a
// backslash on the way: `\\b(?:${WORDS})` then holds a broken pattern, and no other test runs the built code.
// Here every text with a backslash is made small with the same tool and settings, and must come out the same.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

type Small = (src: string, o: object) => Promise<{ code: string }>
const PLACES = ['lib', 'app', 'components']
const filesIn = (dir: string): string[] => readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).map((f) => path.join(dir, f).split(path.sep).join('/'))

interface Outside { constants: Map<string, ts.Expression>; from: Map<string, { file: string; name: string }> }
const files = new Map<string, { file: ts.SourceFile; outside: Outside }>()
/** What stands outside every function: the tool knows these values, also those that come from another file. */
function open(name: string): { file: ts.SourceFile; outside: Outside } {
  const had = files.get(name)
  if (had) return had
  const file = ts.createSourceFile(name, readFileSync(name, 'utf8'), ts.ScriptTarget.Latest, true, name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const outside: Outside = { constants: new Map(), from: new Map() }
  for (const s of file.statements) {
    if (ts.isVariableStatement(s) && s.declarationList.flags & ts.NodeFlags.Const) for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name) && d.initializer) outside.constants.set(d.name.text, d.initializer)
    if (!ts.isImportDeclaration(s) || !s.importClause?.namedBindings || !ts.isNamedImports(s.importClause.namedBindings)) continue
    const spec = (s.moduleSpecifier as ts.StringLiteral).text
    const at = spec.startsWith('.') ? path.posix.join(path.posix.dirname(name), spec) : spec.startsWith('@/') ? spec.slice(2) : ''
    const found = at && [`${at}.ts`, `${at}.tsx`, `${at}/index.ts`].find((f) => existsSync(f))
    if (found) for (const e of s.importClause.namedBindings.elements) outside.from.set(e.name.text, { file: found, name: (e.propertyName ?? e.name).text })
  }
  const all = { file, outside }
  files.set(name, all)
  return all
}

const isRaw = (n: ts.Node, name: string): n is ts.TaggedTemplateExpression => {
  if (!ts.isTaggedTemplateExpression(n)) return false
  const tag = n.tag.getText()
  return tag === 'String.raw' || open(name).outside.constants.get(tag)?.getText() === 'String.raw'
}
const isText = (n: ts.Node, name: string): boolean =>
  ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n) || isRaw(n, name) || (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken && (isText(n.left, name) || isText(n.right, name)))

/** Writes a text so that it stands alone: constants with their real value, everything else as something only known later. */
function alone(n: ts.Expression, name: string, made: Map<string, string>, depth = 0): string {
  if (ts.isParenthesizedExpression(n)) return `(${alone(n.expression, name, made, depth)})`
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isNumericLiteral(n)) return n.getText()
  if (ts.isTemplateExpression(n)) return n.head.getText() + n.templateSpans.map((s) => alone(s.expression, name, made, depth) + s.literal.getText()).join('')
  if (isRaw(n, name)) return `String.raw${alone(n.template as ts.Expression, name, made, depth)}`
  if (isText(n, name) && ts.isBinaryExpression(n)) return `${alone(n.left, name, made, depth)} + ${alone(n.right, name, made, depth)}`
  if (!ts.isIdentifier(n) || depth > 8) return 'later'
  const { outside } = open(name)
  const other = outside.from.get(n.text)
  const [where, what] = other ? [other.file, other.name] : [name, n.text]
  const value = open(where).outside.constants.get(what)
  if (!value || !(isText(value, where) || ts.isNumericLiteral(value))) return 'later'
  const key = `${where.replace(/\W/g, '_')}_${what}`
  if (!made.has(key)) { const code = alone(value, where, made, depth + 1); made.set(key, `const ${key} = ${code}`) }
  return key
}

interface Text { at: string; made: Map<string, string>; code: string }
/** Every text with a backslash, also inside functions. */
function textsOf(name: string): Text[] {
  if (!readFileSync(name, 'utf8').includes('\\')) return []
  const { file } = open(name)
  const out: Text[] = []
  const visit = (n: ts.Node): void => {
    const whole = isText(n, name)
    if (whole && n.getText().includes('\\') && !ts.isImportDeclaration(n.parent) && !ts.isLiteralTypeNode(n.parent) && !ts.isJsxAttribute(n.parent)) {
      const made = new Map<string, string>()
      const code = alone(n as ts.Expression, name, made)
      out.push({ at: `${name}:${file.getLineAndCharacterOfPosition(n.getStart()).line + 1}`, made, code: `out.push(${code})` })
    }
    // A text inside something that is put in stands for itself too. What a tag holds is no text of its own.
    ts.forEachChild(isRaw(n, name) ? n.template : n, visit)
  }
  visit(file)
  return out
}

const inside = (texts: readonly Text[]): string => `(() => { ${[...new Map(texts.flatMap((t) => [...t.made])).values(), ...texts.map((t) => t.code)].join(';\n')} })()`
const run = (code: string): string[] => { const box = { out: [] as string[], later: 'later' }; vm.runInNewContext(code, box); return [...box.out] }

test('every text of the web app is the same after Next made the code small', async () => {
  const { minify } = (await import('next/dist/build/swc' as string)) as { minify: Small }
  const all = PLACES.flatMap(filesIn).flatMap(textsOf)
  assert.ok(all.length > 300, `only ${all.length} texts were found`)
  const broken: Array<{ at: string; source: string; built: string }> = []
  // A constant that is used once is put in, one that is used often may stay: so each text alone, and all of one file together.
  for (const code of [all.map((t) => inside([t])).join(';\n'), [...new Set(all.map((t) => t.at.split(':')[0]!))].map((f) => inside(all.filter((t) => t.at.startsWith(`${f}:`)))).join(';\n')]) {
    // The same call as in next/dist/build/webpack/plugins/terser-webpack-plugin.
    const small = await minify(code, { compress: true, mangle: true, output: { comments: false } })
    const [want, got] = [run(code), run(small.code)]
    assert.deepEqual([want.length, got.length], [all.length, all.length])
    all.forEach((t, i) => { if (want[i] !== got[i]) broken.push({ at: t.at, source: want[i]!, built: got[i]! }) })
  }
  assert.deepEqual(broken, [])
})

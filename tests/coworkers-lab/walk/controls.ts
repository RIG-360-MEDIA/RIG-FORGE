// Everything on the coworkers page a person can press, fill or drop something on, read from the page's own code. The
// walk must have used each of them at least once: a new button without a number makes the run fail.
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import ts from 'typescript'

export const PAGE_CODE = 'components/coworkers'
/** Stands among the files when the menu of Forge leads to the page. */
export const MENU = 'the menu of Forge'
const MENU_CODE = 'components/shared'
/** The page can show it, but only when the core gives it. */
export const LAST_DAY = 'the last day of a repeating job, from the core'
const CORE = 'lib/coworkers'
/** What a person does with it. */
export type Way = 'press' | 'fill' | 'submit' | 'drop' | 'paste' | 'enter' | 'draw' | 'escape'
export interface Control { file: string; line: number; column: number; tag: string; ways: Way[]; /** The code itself, to find it. */ text: string }

const PRESSED = new Set(['button', 'a', 'summary'])
const HANDLERS: Record<string, Way> = { onClick: 'press', onChange: 'fill', onSubmit: 'submit', onDrop: 'drop', onPaste: 'paste', onKeyDown: 'enter', onPointerDown: 'draw', onCancel: 'escape' }

export function controlsIn(file: string, code: string): Control[] {
  const tree = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: Control[] = []
  const look = (n: ts.Node): void => {
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const tag = n.tagName.getText(tree)
      const names = n.attributes.properties.flatMap((p) => (ts.isJsxAttribute(p) ? [p.name.getText(tree)] : []))
      const ways = [...new Set([...(PRESSED.has(tag) ? ['press' as const] : []), ...names.flatMap((x) => (Object.hasOwn(HANDLERS, x) ? [HANDLERS[x]!] : []))])]
      // A capital letter is a component of the page: what it draws stands in its own file.
      if (/^[a-z]/.test(tag) && ways.length > 0) {
        const at = tree.getLineAndCharacterOfPosition(n.getStart(tree))
        found.push({ file, line: at.line + 1, column: at.character + 1, tag, ways, text: n.getText(tree).replace(/\s+/g, ' ').slice(0, 120) })
      }
    }
    ts.forEachChild(n, look)
  }
  look(tree)
  return found
}

/** Words that stand in the code itself, so a button that carries them is one of a fixed set and not somebody's data. */
export function wordsIn(code: string): string[] {
  const tree = ts.createSourceFile('x.tsx', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  const look = (n: ts.Node): void => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) found.push(n.text.trim())
    else if (ts.isJsxText(n)) found.push(n.text.trim())
    ts.forEachChild(n, look)
  }
  look(tree)
  return found.filter((w) => w !== '')
}

export interface PageCode { files: ReadonlySet<string>; controls: readonly Control[]; words: ReadonlySet<string> }
export function pageCode(root = '.'): PageCode {
  const dir = path.resolve(root, PAGE_CODE)
  const files = readdirSync(dir).filter((f) => /\.tsx?$/.test(f)).sort()
  const code = files.map((f) => [f, readFileSync(path.join(dir, f), 'utf8')] as const)
  const menu = readdirSync(path.resolve(root, MENU_CODE)).filter((f) => f.endsWith('.tsx')).some((f) => readFileSync(path.resolve(root, MENU_CODE, f), 'utf8').includes('/dashboard/coworkers'))
  const lastDay = readdirSync(path.resolve(root, CORE)).filter((f) => f.endsWith('.ts')).some((f) => /\bendsOn\b/.test(readFileSync(path.resolve(root, CORE, f), 'utf8')))
  return { files: new Set([...files, ...(menu ? [MENU] : []), ...(lastDay ? [LAST_DAY] : [])]), controls: code.filter(([f]) => f.endsWith('.tsx')).flatMap(([f, c]) => controlsIn(f, c)), words: new Set(code.flatMap(([, c]) => wordsIn(c))) }
}

/** What the browser says about one element: `CoworkersDesk.tsx:140:12`, and its tag. */
export interface Place { at: string; tag: string }
const partsOf = (at: string): { file: string; line: number; column: number } | null => { const m = /([\w.-]+\.tsx):(\d+):(\d+)$/.exec(at); return m ? { file: m[1]!, line: Number(m[2]), column: Number(m[3]) } : null }

/** The control in the code that this element came from. Several can stand on one line: the nearest one is meant. */
export function controlAt(controls: readonly Control[], p: Place): Control | null {
  const at = partsOf(p.at)
  if (!at) return null
  const near = controls.filter((c) => c.file === at.file && c.line === at.line && c.tag === p.tag)
  return near.sort((a, b) => Math.abs(a.column - at.column) - Math.abs(b.column - at.column))[0] ?? null
}

const EVENT: Record<string, Way> = { click: 'press', input: 'fill', change: 'fill', submit: 'submit', drop: 'drop', paste: 'paste', keydown: 'enter', pointerdown: 'draw', cancel: 'escape' }
/** The control an event was meant for: the first one on the way up that listens to this kind of thing. */
export function usedBy(controls: readonly Control[], event: string, way: readonly Place[]): { control: Control; way: Way } | null {
  const w = EVENT[event]
  if (!w) return null
  for (const p of way) { const c = controlAt(controls, p); if (c?.ways.includes(w)) return { control: c, way: w } }
  return null
}

export const nameOf = (c: Control, way: Way): string => `${c.file}:${c.line} ${way} ${c.text}`

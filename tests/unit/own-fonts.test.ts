// The build must not need Google: its fonts are fetched during `next build`, and an answer Next.js cannot read stops a release.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const FOLDERS = ['app', 'components', 'lib', 'hooks', 'store']
const FONTS = join('app', 'fonts')

function sources(folder: string): string[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.(ts|tsx|js|jsx|mjs|css)$/.test(name) ? [path] : []
  })
}

test('no source file takes a font from Google', () => {
  const asking = FOLDERS.flatMap(sources).filter((path) => /next\/font\/google|fonts\.(googleapis|gstatic)\.com/.test(readFileSync(path, 'utf8')))
  assert.deepEqual(asking, [])
})

test('every font file that is named exists, and none lies there unused', () => {
  const named = readdirSync(FONTS)
    .filter((name) => name.endsWith('.ts'))
    .flatMap((name) => [...readFileSync(join(FONTS, name), 'utf8').matchAll(/\.\/files\/([\w-]+\.woff2)/g)].map((found) => found[1]))
  assert.deepEqual([...new Set(named)].sort(), readdirSync(join(FONTS, 'files')).sort())
})

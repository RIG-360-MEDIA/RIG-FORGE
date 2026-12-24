/**
 * The same guard and page code as in the person's own Chrome, put into the coworker's own browser: one set of rules for
 * both. Left out is the link to Forge: here commands come from this program only.
 */
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const FROM = path.resolve('coworkers/extension')
/** Nothing of the person's side belongs in here. */
const LEFT_OUT = ['background.js', 'connect.html', 'connect.js', 'link.js', 'watch.js']

export function copyAddOn(to: string, forgeHosts: readonly string[], from = FROM): string {
  const dir = path.join(to, 'add-on')
  cpSync(from, dir, { recursive: true, filter: (f) => !LEFT_OUT.includes(path.basename(f)) })
  writeFileSync(path.join(dir, 'config.js'), `export const FORGE_HOSTS = ${JSON.stringify(forgeHosts)}\n`)
  const manifest = JSON.parse(readFileSync(path.join(from, 'manifest.json'), 'utf8')) as Record<string, unknown>
  const { action: _popup, ...rest } = manifest
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ ...rest, name: 'Forge guard', background: { service_worker: 'own.js', type: 'module' } }))
  return dir
}

// Builds the Windows guard with the C# compiler that is part of Windows. `lab` allows test programs outside Program Files.
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import path from 'node:path'

const NET = 'C:\\Windows\\Microsoft.NET'
function part(name) {
  for (const gac of ['GAC_MSIL', 'GAC_64']) {
    const dir = path.join(NET, 'assembly', gac, name)
    try {
      return path.join(dir, readdirSync(dir)[0], `${name}.dll`)
    } catch {}
  }
  throw new Error(`missing Windows part ${name}`)
}
export function compile(source, out, { lab = false, window = false, parts = [] } = {}) {
  const r = spawnSync(path.join(NET, 'Framework64', 'v4.0.30319', 'csc.exe'), [
    '-nologo', '-optimize', '-warn:4', window ? '-target:winexe' : '-target:exe', ...(lab ? ['-define:LAB'] : []), `-out:${path.resolve(out)}`, ...parts.map((p) => `-r:${part(p)}`), '-r:System.Web.Extensions.dll', path.resolve(source),
  ], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(r.stdout + r.stderr)
}
export const buildGuard = (out, lab = false, source = 'coworkers/windows/Guard.cs') => compile(source, out, { lab, parts: ['UIAutomationClient', 'UIAutomationTypes', 'WindowsBase'] })
if (process.argv[1]?.endsWith('build.mjs')) buildGuard(process.argv[2] ?? 'Guard.exe')

// Builds the Windows guard with the C# compiler that is part of Windows. `lab` allows test programs outside Program Files.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'

const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe'

/** The text reader of Windows itself (Words.cs). These files are part of every Windows 10 and 11. */
const WINDOWS = [...['System.Runtime', 'System.Runtime.WindowsRuntime', 'System.Runtime.InteropServices.WindowsRuntime'].map((n) => `${path.dirname(CSC)}\\${n}.dll`), ...['Foundation', 'Media', 'Graphics', 'Globalization', 'Storage', 'Security'].map((n) => `C:\\Windows\\System32\\WinMetadata\\Windows.${n}.winmd`)]

export function compile(source, out, { lab = false, window = false, link = [], uses = [], main = null } = {}) {
  const args = ['-nologo', '-optimize', '-warn:4', '-platform:x64', window ? '-target:winexe' : '-target:exe', ...(lab ? ['-define:LAB'] : []), ...(main ? [`-main:${main}`] : []), `-out:${path.resolve(out)}`, ...link.map((l) => `-link:${path.resolve(l)}`), ...uses.map((l) => `-r:${path.resolve(l)}`), '-r:System.Web.Extensions.dll', '-r:System.IO.Compression.dll', ...[source].flat().map((s) => path.resolve(s))]
  const r = spawnSync(CSC, args, { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(r.stdout + r.stderr)
}

/** Copies of written-over files, whose turn it is, long work, pictures of a window, showing how (it has the list of secret fields). */
const PARTS = ['Copies', 'Present', 'Work', 'Picture', 'Words', 'Watch', 'Letter'].map((n) => process.env[`COWORKERS_${n.toUpperCase()}_SOURCE`] || `coworkers/windows/${n}.cs`)

export function buildGuard(out, lab = false, source = 'coworkers/windows/Guard.cs', helper = null) {
  const tmp = mkdtempSync(path.join(path.dirname(path.resolve(out)), 'build-'))
  try {
    compile('coworkers/windows/Interop.cs', path.join(tmp, 'Interop.exe'))
    execFileSync(path.join(tmp, 'Interop.exe'), [tmp])
    const link = [path.join(tmp, 'UIA.dll')]
    compile([source, ...PARTS], out, { lab, link, uses: WINDOWS, main: 'Guard' })
    if (helper) compile([source, process.env.COWORKERS_HELPER_SOURCE || 'coworkers/windows/Helper.cs', process.env.COWORKERS_FILES_SOURCE || 'coworkers/windows/Files.cs', process.env.COWORKERS_INSIDE_SOURCE || 'coworkers/windows/Inside.cs', process.env.COWORKERS_SIGNED_SOURCE || 'coworkers/windows/Signed.cs', ...PARTS], helper, { lab, link, uses: WINDOWS, main: 'Start', window: !lab })
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
if (process.argv[1]?.endsWith('build.mjs')) buildGuard(process.argv[2] ?? 'Guard.exe', false, undefined, process.argv[3] ?? null)

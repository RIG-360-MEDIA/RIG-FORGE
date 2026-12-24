/** How much memory one Chromium and all its parts use. Read from Linux itself; elsewhere it is not known. */
import { readdirSync, readFileSync } from 'node:fs'

interface Proc { pid: number; parent: number; line: string }

function all(): Proc[] {
  if (process.platform !== 'linux') return []
  return readdirSync('/proc').filter((d) => /^\d+$/.test(d)).flatMap((d) => {
    try {
      const stat = readFileSync(`/proc/${d}/stat`, 'utf8')
      return [{ pid: Number(d), parent: Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]), line: readFileSync(`/proc/${d}/cmdline`, 'utf8') }]
    } catch { return [] /* it ended while we looked */ }
  })
}

/** Chromium's processes for this profile folder, the first one and everything it started. */
export function partsOf(profile: string): number[] {
  const list = all()
  const mine = new Set(list.filter((p) => p.pid !== process.pid && p.line.split('\0').includes(`--user-data-dir=${profile}`)).map((p) => p.pid))
  for (let grew = mine.size > 0; grew;) {
    grew = false
    for (const p of list) if (!mine.has(p.pid) && mine.has(p.parent)) { mine.add(p.pid); grew = true }
  }
  return [...mine]
}

/** In MB, shared parts counted once where Linux tells. Null when it cannot be known here. */
export function memoryOf(profile: string): number | null {
  const pids = partsOf(profile)
  if (pids.length === 0) return null
  const kb = pids.reduce((n, pid) => {
    try {
      return n + Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))?.[1] ?? 0)
    } catch {
      try { return n + Number(/^VmRSS:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1] ?? 0) } catch { return n }
    }
  }, 0)
  return Math.round(kb / 1024)
}

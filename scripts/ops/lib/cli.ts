/** Small helpers shared by the ops CLIs: flags, JSONL, atomic writes, sha256. */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export function flags(argv = process.argv.slice(2)) {
  const opt = (name: string, dflt?: string): string | undefined => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : dflt)
  const need = (name: string): string => {
    const v = opt(name)
    if (!v) throw new Error(`--${name} is required`)
    return v
  }
  return { opt, need, has: (name: string) => argv.includes(`--${name}`) }
}

export function readJsonl<T>(file: string): T[] {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l, i) => {
    try {
      return JSON.parse(l) as T
    } catch {
      throw new Error(`${path.basename(file)} line ${i + 1}: not JSON`)
    }
  })
}

export function writeFileAtomic(file: string, body: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, body)
  fs.renameSync(tmp, file)
}

export const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')

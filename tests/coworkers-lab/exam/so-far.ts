// What is already done of an exam that takes more than one evening. Each finished task is one line in a file, written the
// moment it ends, so a stop, a power cut or a closed window costs only what was at work. A second start with the same
// program goes on from there; another program begins anew, because its numbers may not be mixed with the old ones.
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { clean } from './secret'

/** What must be the same for two starts to belong together. */
export interface Same { commit: string; program: string; worker: string; set: string }
interface Line { key: string; value: unknown }

const parsed = (line: string): unknown => { try { return JSON.parse(line) } catch { return null } }
const isLine = (v: unknown): v is Line => typeof v === 'object' && v !== null && typeof (v as Line).key === 'string' && 'value' in v

export class SoFar {
  private readonly got = new Map<string, unknown>()
  private constructor(readonly file: string, readonly told: string) {}

  static open(folder: string, same: Same, at: string): SoFar {
    if (!/^[0-9a-f]{7,40}$/.test(same.commit)) throw new Error('some files are not committed, so a second start could not know that it is the same program: commit them first')
    mkdirSync(folder, { recursive: true })
    const file = path.join(folder, `so-far-${`${same.worker}-${same.set}`.replace(/[^\w.-]+/g, '-')}.jsonl`)
    const [head, ...rest] = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []
    if (head !== undefined && head === JSON.stringify(same)) {
      const s = new SoFar(file, '')
      // The last line may be cut in half: that task is sat again, and the next line must not hang on to it.
      if (rest.at(-1) !== '') appendFileSync(file, '\n')
      for (const l of rest.map(parsed)) if (isLine(l)) s.got.set(l.key, l.value)
      return Object.assign(s, { told: `goes on where it stopped: ${s.got.size} answers are kept` })
    }
    const old = head === undefined ? null : `${file.slice(0, -'.jsonl'.length)}-until-${at.replace(/\D/g, '')}.jsonl`
    if (old) renameSync(file, old)
    writeFileSync(file, `${JSON.stringify(same)}\n`)
    return new SoFar(file, old ? 'begins anew, because the program has changed. The old answers are put aside' : 'begins')
  }

  get size(): number { return this.got.size }
  has(key: string): boolean { return this.got.has(key) }
  get<T>(key: string): T { return structuredClone(this.got.get(key)) as T }
  put(key: string, value: unknown): void {
    const line = clean(JSON.stringify({ key, value }))
    appendFileSync(this.file, `${line}\n`)
    this.got.set(key, (JSON.parse(line) as Line).value)
  }
  /** The whole exam is over: the answers go beside its result, and the next start is a new exam. */
  close(result: string): void { renameSync(this.file, `${result}-runs.jsonl`) }
}

export const keyOf = (what: unknown): string => createHash('sha256').update(JSON.stringify(what)).digest('hex').slice(0, 32)

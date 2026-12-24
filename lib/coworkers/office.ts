/**
 * Runs the program that opens and makes documents (coworkers/office/box.mjs), one fresh process for each piece of work.
 * It gets the bytes and nothing else: no settings, no keys, no database, and Node stops it from writing files, starting
 * programs or reading anything but its own code and fonts. It is ended when it takes too long.
 */
import { fork } from 'node:child_process'

import type { FileType } from './files'

export type Block =
  | { kind: 'heading'; level: 1 | 2 | 3; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'list'; numbered: boolean; items: string[] }
  | { kind: 'table'; rows: string[][] }
  | { kind: 'page-break' }
export type OfficeWork =
  /** `layout`: for a PDF, also what runs off a page or lies on top of other text. */
  | { do: 'read'; type: FileType; bytes: Uint8Array; layout?: true }
  | { do: 'tables'; type: 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'txt'; bytes: Uint8Array }
  | { do: 'make'; type: 'word' | 'excel' | 'slides' | 'pdf'; spec: unknown }
  | { do: 'pdf'; what: 'merge' | 'pages' | 'rotate' | 'mark' | 'fill'; files: Uint8Array[]; options: unknown }
  | { do: 'fields'; bytes: Uint8Array }
  | { do: 'compare'; a: string; b: string }
export interface OfficeConfig {
  /** Full path of box.mjs. */
  box: string
  /** The folder it may read: the code it needs, and the fonts. */
  readable: readonly string[]
  timeoutMs?: number
  memoryMb?: number
  /** How many may run at once. */
  atOnce?: number
}
/** `why` is a short fixed word from the box, never text out of the file. */
export type OfficeAnswer = { ok: true; value: Record<string, unknown> } | { ok: false; why: string }

export class Office {
  private running = 0
  private readonly waiting: Array<() => void> = []

  constructor(private readonly cfg: OfficeConfig) {}

  async open(work: OfficeWork, signal?: AbortSignal): Promise<OfficeAnswer> {
    while (this.running >= (this.cfg.atOnce ?? 2)) await new Promise<void>((r) => this.waiting.push(r))
    this.running += 1
    try {
      return await this.once(work, signal)
    } finally {
      this.running -= 1
      this.waiting.shift()?.()
    }
  }

  private once(work: OfficeWork, signal?: AbortSignal): Promise<OfficeAnswer> {
    return new Promise((done) => {
      const child = fork(this.cfg.box, [], {
        env: {} as NodeJS.ProcessEnv, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], serialization: 'advanced',
        execArgv: ['--permission', ...this.cfg.readable.map((p) => `--allow-fs-read=${p}`), `--max-old-space-size=${this.cfg.memoryMb ?? 512}`],
      })
      const end = (a: OfficeAnswer): void => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', stop)
        child.removeAllListeners()
        child.on('error', () => {})
        child.kill('SIGKILL')
        done(a)
      }
      const stop = (): void => end({ ok: false, why: 'stopped' })
      const timer = setTimeout(() => end({ ok: false, why: 'took-too-long' }), this.cfg.timeoutMs ?? 30_000)
      if (signal?.aborted) return stop()
      signal?.addEventListener('abort', stop, { once: true })
      let up = false
      // Before it says that it is ready, the program itself could not start. After that, the file was too much for it.
      const broke = (): void => end({ ok: false, why: up ? 'cannot-be-opened' : 'office-not-working' })
      child.on('message', (m) => { if (m === 'ready') up = true; else end(m as OfficeAnswer) })
      child.once('error', broke)
      child.once('exit', broke)
      child.send(work, (e) => { if (e) broke() })
    })
  }
}

/**
 * Runs the program that opens and makes documents (coworkers/office/box.mjs), one fresh process for each piece of work.
 * It gets the bytes and nothing else: no settings, no keys, no database, and Node stops it from writing files, starting
 * programs or reading anything but its own code and fonts. It is ended when it takes too long.
 */
import { fork } from 'node:child_process'

import type { BoxType } from './file-kinds'

export type Block =
  | { kind: 'heading'; level: 1 | 2 | 3; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'list'; numbered: boolean; items: string[] }
  | { kind: 'table'; rows: string[][] }
  | { kind: 'page-break' }
  /** `file`: the name of a picture that is handed over beside the blocks. */
  | { kind: 'picture'; file: string; caption: string; width: 'full' | 'half' }
export type OfficeWork =
  /** `layout`: for a PDF, also what runs off a page or lies on top of other text. */
  | { do: 'read'; type: BoxType; bytes: Uint8Array; layout?: true }
  | { do: 'tables'; type: BoxType; bytes: Uint8Array }
  | { do: 'make'; type: 'word' | 'excel' | 'slides' | 'pdf'; spec: unknown }
  | { do: 'pdf'; what: 'merge' | 'pages' | 'rotate' | 'mark' | 'fill'; files: Uint8Array[]; options: unknown }
  | { do: 'fields'; bytes: Uint8Array }
  | { do: 'compare'; a: string; b: string }
  /** The places of an Office file by name, and its blanks. */
  | { do: 'places'; kind: 'word' | 'sheet' | 'slides'; bytes: Uint8Array }
  /** Some places changed, the rest as it was. */
  | { do: 'change'; kind: 'word' | 'sheet' | 'slides'; bytes: Uint8Array; what: unknown }
  /** The picture of a scanned page, as a person sees it. */
  | { do: 'page'; bytes: Uint8Array; page: number; /** Only these lines of it that are pictures, by the numbers the reader gave them. */ lines?: number[] }
  /** What a person would see at once on opening it: cut off, unreadable, out of shape, empty pages. Names places, never words of the file. */
  | { do: 'look'; kind: 'word' | 'sheet' | 'slides'; bytes: Uint8Array }
  /** A picture the right way up, and no longer than `most` points on its long side. */
  | { do: 'picture'; bytes: Uint8Array; most?: number }
  /** Two to four pictures on one sheet, each with its number. */
  | { do: 'beside'; pictures: Uint8Array[] }
  /** A part of a picture, larger: from 0 to 1000 each way, or a square of `side` points around a place. */
  | { do: 'closeup'; bytes: Uint8Array; part: { x: number; y: number; w: number; h: number } | { x: number; y: number; side: number } }
  /** Comments and tracked changes of a Word file; and some of them settled. */
  | { do: 'remarks'; bytes: Uint8Array }
  | { do: 'settle'; bytes: Uint8Array; what: { accept: string[]; refuse: string[]; answers: Array<{ comment: string; text: string | null; close: boolean }>; remove: string[]; at: string } }
  /** The files in a ZIP file, `only` some of them or all. */
  | { do: 'unpack'; bytes: Uint8Array; only: string[] | null }
  /** Answers of formulas, written into a changed sheet. */
  | { do: 'answers'; bytes: Uint8Array; answers: unknown }
export interface OfficeConfig {
  /** Full path of box.mjs. */
  box: string
  /** The folder it may read: the code it needs, and the fonts. */
  readable: readonly string[]
  timeoutMs?: number
  memoryMb?: number
  /** How many may run at once. */
  atOnce?: number
  /** Pauses before it is started once more when it could not start. */
  againAfterMs?: readonly number[]
}
/** A computer that is short of memory for a moment cannot start a program. Nothing was done then, so another try does no harm. */
const AGAIN_AFTER_MS = [1000, 5000, 15_000]
/** `why` is a short fixed word from the box, never text out of the file. */
export type OfficeAnswer = { ok: true; value: Record<string, unknown> } | { ok: false; why: string }

const rest = (ms: number, signal?: AbortSignal): Promise<void> => new Promise((done) => { const end = (): void => { clearTimeout(t); signal?.removeEventListener('abort', end); done() }; const t = setTimeout(end, ms); signal?.addEventListener('abort', end, { once: true }) })

export class Office {
  private running = 0
  private readonly waiting: Array<() => void> = []

  constructor(private readonly cfg: OfficeConfig) {}

  async open(work: OfficeWork, signal?: AbortSignal): Promise<OfficeAnswer> {
    while (this.running >= (this.cfg.atOnce ?? 2)) await new Promise<void>((r) => this.waiting.push(r))
    this.running += 1
    try {
      for (const pause of this.cfg.againAfterMs ?? AGAIN_AFTER_MS) {
        const said = await this.once(work, signal)
        if (said.ok || said.why !== 'office-not-working' || signal?.aborted) return said
        await rest(pause, signal)
      }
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

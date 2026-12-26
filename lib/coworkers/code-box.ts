/**
 * Runs a small program that a coworker wrote, on the computer of the worker, inside walls of the system itself: a box made
 * afresh for each run that sees nothing of this computer but Python, has no network of any kind, no other program in sight,
 * no rights, a fixed share of memory and time, and is gone at the end with all that was in it. What goes in are the program
 * and copies of files of the job; what comes out is text and files, and all of it counts as written by a stranger.
 */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'

import { z } from 'zod'

export interface BoxFile { name: string; bytes: Buffer }
export interface BoxWork { program: string; files: readonly BoxFile[]; seconds: number }
export interface BoxRan { ended: 'ok' | 'error' | 'time'; printed: string; files: BoxFile[]; /** Too many or too large to bring along. */ left: string[] }
export type BoxAnswer = { ok: true; value: BoxRan } | { ok: false; why: 'box-not-working' | 'stopped' | 'too-much-memory' }
export interface CodeBoxConfig {
  /** The text of coworkers/box/box.py. */
  inside: string
  /** A Python folder of our own with more in it, such as one for spreadsheets. Without it the Python of the system. */
  python: string | null
  /** Only what is needed to ask the system for a box. Nothing of it is seen inside. */
  env: Readonly<Record<string, string>>
  atOnce?: number
}

const MEMORY_MB = 1536
const PROGRAM_MB = 1024
const START_MS = 15_000
const KILLED = 128 + 9
const MOST_BACK = 320 * 1024 * 1024

const back = z.object({
  ended: z.enum(['ok', 'error', 'time']), printed: z.string().max(60_000),
  files: z.array(z.object({ name: z.string().min(1).max(200), bytes: z.string() })).max(10), left: z.array(z.string().max(200)).max(20),
})

/** The walls. `unit`: the name under which the system knows this box, to stop it. */
export function boxArgs(o: { unit: string; seconds: number; python: string | null; inside: string }): string[] {
  const set = {
    // An empty computer: only what is named here is there at all.
    TemporaryFileSystem: '/:ro /work:size=700M,mode=0777', BindReadOnlyPaths: `/usr -/lib -/lib64 -/bin -/etc/ld.so.cache -/etc/localtime -/etc/alternatives -/etc/fonts${o.python ? ` ${o.python}` : ''}`,
    MountAPIVFS: 'yes', PrivateDevices: 'yes', PrivateIPC: 'yes', PrivateUsers: 'yes',
    PrivateNetwork: 'yes', RestrictAddressFamilies: 'AF_UNIX', NoNewPrivileges: 'yes',
    SystemCallFilter: '~@debug @keyring @module @raw-io @reboot @swap @clock io_uring_setup bpf perf_event_open userfaultfd',
    MemoryMax: `${MEMORY_MB}M`, MemorySwapMax: '0', TasksMax: '64', CPUQuota: '200%', CPUWeight: '20', IOSchedulingClass: 'idle', OOMPolicy: 'kill',
    RuntimeMaxSec: String(o.seconds + 20),
  }
  return [
    '--user', '--pipe', '--wait', '--collect', '--quiet', '--expand-environment=no', `--unit=${o.unit}`, ...Object.entries(set).flatMap(([k, v]) => ['-p', `${k}=${v}`]),
    '/usr/bin/env', '-i', 'PATH=/usr/bin:/bin',
    // A list of programs of its own: nothing outside can be seen or stopped. Then what the system tells about itself is covered, no walls can be built inside, and all rights go.
    '/usr/bin/unshare', '--user', '--map-root-user', '--pid', '--ipc', '--mount', '--fork', '--kill-child', '--mount-proc',
    '/bin/sh', '-c', 'for d in /sys /run; do if [ -d $d ]; then mount -t tmpfs -o ro,size=4k none $d || exit 1; fi; done; echo 0 > /proc/sys/user/max_user_namespaces && exec /usr/bin/setpriv --bounding-set=-all --inh-caps=-all --no-new-privs "$1" -I -c "$2"', 'box',
    o.python ? `${o.python}/bin/python3` : '/usr/bin/python3', o.inside,
  ]
}

export class CodeBox {
  private running = 0
  private readonly waiting: Array<() => void> = []
  constructor(private readonly cfg: CodeBoxConfig) {}

  async go(work: BoxWork, signal?: AbortSignal): Promise<BoxAnswer> {
    while (this.running >= (this.cfg.atOnce ?? 2)) await new Promise<void>((r) => this.waiting.push(r))
    this.running += 1
    try { return await this.once(work, signal) } finally { this.running -= 1; this.waiting.shift()?.() }
  }

  /** Tries the walls from inside. The tool is offered only when every one of them stands. */
  async stands(): Promise<{ ok: true } | { ok: false; why: string }> {
    const r = await this.go({ program: TRY_WALLS, files: [], seconds: 20 })
    if (!r.ok) return { ok: false, why: r.why }
    return r.value.ended === 'ok' && r.value.printed.trim() === 'all walls stand' ? { ok: true } : { ok: false, why: r.value.printed.slice(0, 300) }
  }

  private once(work: BoxWork, signal?: AbortSignal): Promise<BoxAnswer> {
    if (signal?.aborted) return Promise.resolve({ ok: false, why: 'stopped' })
    return new Promise((done) => {
      const unit = `coworkers-box-${randomUUID()}`
      const child = spawn('systemd-run', boxArgs({ unit, seconds: work.seconds, python: this.cfg.python, inside: this.cfg.inside }), { env: { ...this.cfg.env } as unknown as NodeJS.ProcessEnv, stdio: ['pipe', 'pipe', 'ignore'] })
      const got: Buffer[] = []
      let size = 0
      let over = false
      const end = (a: BoxAnswer): void => {
        if (over) return
        over = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', stop)
        done(a)
      }
      /** Ending what we started is not enough: the box itself belongs to the system. */
      const close = (a: BoxAnswer): void => {
        spawn('systemctl', ['--user', 'kill', '--signal=SIGKILL', unit], { env: { ...this.cfg.env } as unknown as NodeJS.ProcessEnv, stdio: 'ignore' }).on('error', () => {})
        end(a)
      }
      const stop = (): void => close({ ok: false, why: 'stopped' })
      const timer = setTimeout(() => close({ ok: false, why: 'box-not-working' }), START_MS + work.seconds * 1000 + 20_000)
      signal?.addEventListener('abort', stop, { once: true })
      child.on('error', () => end({ ok: false, why: 'box-not-working' }))
      child.stdin.on('error', () => {})
      child.stdout.on('data', (b: Buffer) => { size += b.length; if (size > MOST_BACK) close({ ok: false, why: 'too-much-memory' }); else got.push(b) })
      child.on('close', (code) => {
        const text = Buffer.concat(got).toString('utf8')
        // Killed without a word: the only limit it can still run into is memory.
        if (text === '') return end({ ok: false, why: code === KILLED ? 'too-much-memory' : 'box-not-working' })
        let said: unknown
        try { said = JSON.parse(text) } catch { said = null }
        const r = back.safeParse(said)
        end(r.success ? { ok: true, value: { ...r.data, files: r.data.files.map((f) => ({ name: f.name, bytes: Buffer.from(f.bytes, 'base64') })) } } : { ok: false, why: 'box-not-working' })
      })
      child.stdin.end(JSON.stringify({ program: work.program, seconds: work.seconds, memoryMb: PROGRAM_MB, files: work.files.map((f) => ({ name: f.name, bytes: f.bytes.toString('base64') })) }))
    })
  }
}

/** Every line that is printed is a wall with a hole. */
const TRY_WALLS = `
import os, socket, subprocess
bad = []
for family in (socket.AF_INET, socket.AF_INET6, 40, 16):
    try:
        socket.socket(family, 3 if family == 16 else socket.SOCK_STREAM); bad.append('network %d' % family)
    except OSError: pass
for place in ('/home', '/root', '/mnt', '/var', '/tmp', '/init', '/opt', '/srv', '/media'):
    if os.path.exists(place): bad.append('sees ' + place)
if os.path.isdir('/run') and os.listdir('/run'): bad.append('sees /run')
try:
    if os.listdir('/sys'): bad.append('sees /sys')
except OSError: pass
for place in ('/usr/x', '/x', '/etc/x', '/proc/sys/kernel/core_pattern'):
    try:
        open(place, 'w').write('x'); bad.append('writes ' + place)
    except OSError: pass
if len([p for p in os.listdir('/proc') if p.isdigit()]) > 2: bad.append('sees other programs')
rights = [l.split()[1] for l in open('/proc/self/status') if l.startswith('Cap')]
if any(int(r, 16) for r in rights): bad.append('has rights')
if subprocess.call(['/usr/bin/unshare', '--user', 'true'], stderr=subprocess.DEVNULL) == 0: bad.append('builds walls of its own')
if set(os.environ) - {'PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_CTYPE', 'PWD', 'PYTHONDONTWRITEBYTECODE', 'MPLBACKEND', 'MPLCONFIGDIR'}: bad.append('sees settings')
print('; '.join(bad) or 'all walls stand')
`

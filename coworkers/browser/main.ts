/**
 * Starts the coworkers' own browser: `node --import tsx coworkers/browser/main.ts <settings file>`, from the project folder.
 * Settings and walls are explained in coworkers/browser/README.md. Stops cleanly on SIGTERM or SIGINT.
 */
import { startBrowserProgram } from './server'
import { readSettingsFile } from './settings'

/** One line each, for the log of the machine. Never what a page or a command holds. */
const log = (what: string, more: Record<string, unknown> = {}): void => { process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), what, ...more })}\n`) }

/** The place in our own files where it broke, never the message. */
const placeOf = (e: unknown): string | undefined => /\((?:.*[\\/])?((?:lib|coworkers)[\\/][\w\\/.-]+:\d+)/.exec(e instanceof Error ? e.stack ?? '' : '')?.[1]

async function main(): Promise<void> {
  const read = process.argv[2] ? readSettingsFile(process.argv[2]) : { ok: false as const, problems: ['give the settings file as the first word after the program'] }
  if (!read.ok) {
    for (const p of read.problems) log('cannot start', { problem: p })
    process.exitCode = 1
    return
  }
  const program = await startBrowserProgram(read.settings, { onError: (part, e) => log('problem', { part, kind: e instanceof Error ? e.name : 'unknown', at: placeOf(e) }) })
  if (!read.settings.sandbox) log("Chromium's own walls are off: this must run in a container of its own")
  log('started', { port: program.port, browsers: read.settings.limits.browsers })
  let stopping = false
  for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => { if (stopping) return; stopping = true; log('stopping'); void program.stop().then(() => { log('stopped'); process.exit(0) }) })
}

main().catch((e: unknown) => { log('crashed', { kind: e instanceof Error ? e.name : 'unknown', code: (e as { code?: unknown }).code }); process.exit(1) })

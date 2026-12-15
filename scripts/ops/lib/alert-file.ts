/**
 * Alert files: the one hand-off from a measurement job to the alert channel
 * (plan D-13; ST0.11.01 HOW c "temporary channel until D-13: a file").
 *
 * A job writes `<FORGE_OPS_DIR>/alerts/<id>.json`:
 *   { "id": "AL-24", "ok": false, "severity": "crit", "msg": "...", "at": ISO, "maxAgeH": 26 }
 * forge_monitor.py on t8 reads every file each run and sends it through the
 * existing RIG Telegram channel with its dedupe / re-alert / recovered logic.
 * A file older than maxAgeH is itself reported (the job stopped reporting).
 * Writes are atomic (temp file + rename), so the monitor never reads half.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export type Severity = 'crit' | 'warn'

export interface AlertFile {
  id: string
  ok: boolean
  severity: Severity
  msg: string
  at: string
  maxAgeH: number
}

export function alertsDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(env.FORGE_OPS_DIR || path.join(os.homedir(), 'forge-ops'), 'alerts')
}

export function writeAlertFile(a: Omit<AlertFile, 'at'> & { at?: string }, dir = alertsDir()): string {
  if (!/^AL-\d{2}[A-Za-z0-9-]*$/.test(a.id)) throw new Error(`bad alert id ${a.id}`)
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `${a.id}.json`)
  const tmp = `${file}.${process.pid}.tmp`
  const body: AlertFile = { ...a, msg: a.msg.slice(0, 600), at: a.at ?? new Date().toISOString() }
  fs.writeFileSync(tmp, JSON.stringify(body) + '\n')
  fs.renameSync(tmp, file)
  return file
}

/** The browser program's one settings file (JSON). Checked before it starts; a wrong one stops it with the setting's name. */
import { createPublicKey } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { z } from 'zod'

const publicKey = z.string().refine((v) => {
  try { return createPublicKey({ key: Buffer.from(v, 'base64'), format: 'der', type: 'spki' }).asymmetricKeyDetails?.namedCurve === 'prime256v1' } catch { return false }
}, 'must be the public half of a P-256 key (SPKI, base64)')
const whole = (from: number, to: number, usual: number) => z.number().int().min(from).max(to).default(usual)

export const settingsShape = z.strictObject({
  /** Where it listens. */
  address: z.string().min(1).default('127.0.0.1'),
  port: whole(0, 65535, 7070),
  /** Files with a certificate and its key. Needed when it listens to other machines, unless that network is only ours. */
  certificate: z.strictObject({ cert: z.string().min(1), key: z.string().min(1) }).nullable().default(null),
  onlyOurNetwork: z.boolean().default(false),
  /** Public halves only: this program holds no secret. */
  workerKey: publicKey,
  webKey: publicKey,
  /** Forge's own addresses. No page here may ever reach them. */
  forgeHosts: z.array(z.string().min(1)).min(1),
  /** Where the passing profiles stand. Emptied at the start and when a browser closes. */
  folder: z.string().min(1),
  /** Chromium's own walls. Only off inside a container that has walls of its own. */
  sandbox: z.boolean().default(true),
  /** Chromium stands in a network of its own, with nothing in it but the way to the filter. Only off inside a container whose network has walls. */
  ownNetwork: z.boolean().default(process.platform === 'linux'),
  timeZone: z.string().default('Asia/Kolkata'),
  language: z.string().default('en-IN'),
  limits: z.strictObject({
    browsers: whole(1, 100, 4),
    memoryMb: whole(200, 16_000, 1200),
    idleMinutes: whole(1, 240, 10),
    hours: whole(1, 24, 4),
    connections: whole(4, 1000, 150),
    dataMb: whole(1, 20_000, 1000),
    commandSeconds: whole(5, 110, 80),
  }).prefault({}),
})
export type BrowserSettings = z.infer<typeof settingsShape>

const isHere = (address: string): boolean => ['127.0.0.1', '::1', 'localhost'].includes(address)

export function checkSettings(raw: unknown): { ok: true; settings: BrowserSettings } | { ok: false; problems: string[] } {
  const p = settingsShape.safeParse(raw)
  if (!p.success) return { ok: false, problems: p.error.issues.map((i) => `${i.path.map(String).join('.') || 'the file'}: ${i.message}`) }
  const s = p.data
  const problems = [
    !isHere(s.address) && !s.certificate && !s.onlyOurNetwork ? 'certificate: needed when other machines may connect. Or say "onlyOurNetwork": true when nobody else is on that network' : '',
    s.ownNetwork && process.platform !== 'linux' ? 'ownNetwork: only Linux can give a program a network of its own' : '',
    s.workerKey === s.webKey ? 'webKey: must be another key than workerKey, or the web app could give commands' : '',
  ].filter(Boolean)
  return problems.length > 0 ? { ok: false, problems } : { ok: true, settings: s }
}

export function readSettingsFile(file: string): { ok: true; settings: BrowserSettings } | { ok: false; problems: string[] } {
  let raw: unknown
  try { raw = JSON.parse(readFileSync(file, 'utf8')) } catch { return { ok: false, problems: ['the settings file cannot be read as JSON'] } }
  return checkSettings(raw)
}

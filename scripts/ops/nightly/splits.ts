/**
 * Split manifests for the nightly and weekly measurement runners (plan
 * ST0.11.01, ST7.01.01 SUB c, ST7.01.03 SUB a; tests T7-S3).
 *
 * The runners hold no decryption key and accept only builder-side splits:
 * manifests of class `dev` or `val` (BY-DEV, BY-VAL, NAS-DEV). A manifest of
 * class `holdout`, a holdout-named split (BY-HOLD-*, RES-*, FRESH, NAS-HOLD,
 * MON-PROD) or an age-encrypted file is a HARD error, never a skip: monitoring
 * must not be able to touch a tranche even by mistake. NAS-VAL is run only at
 * its own guard gate (N7), never nightly.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export interface SplitManifest {
  split: string
  class: string
  /** JSONL file with one item per line, relative to the manifest. */
  file: string
  items: number
  sha256: string
}

export class HoldoutRefused extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'HoldoutRefused'
  }
}

const HOLDOUT_NAME = /(^|[^A-Z])(HOLD|RES-\d|FRESH|MON-PROD)/i
const AGE_MAGIC = 'age-encryption.org/'

/** The splits a nightly run may take, in run order (ST7.01.01 SUB c). */
export const NIGHTLY_SPLITS = ['BY-DEV', 'BY-VAL', 'NAS-DEV'] as const

/** Throws HoldoutRefused for anything a builder-side runner must never read. */
export function assertBuilderSplit(m: Pick<SplitManifest, 'split' | 'class' | 'file'>, opts: { allowNasVal?: boolean } = {}): void {
  const cls = String(m.class ?? '').toLowerCase()
  if (cls === 'holdout') throw new HoldoutRefused(`split ${m.split}: manifest class "holdout" is refused (the runner holds no key; holdout runs only in forge-holdout)`)
  if (HOLDOUT_NAME.test(m.split)) throw new HoldoutRefused(`split ${m.split}: holdout-named split refused`)
  if (/\.age$/i.test(m.file)) throw new HoldoutRefused(`split ${m.split}: encrypted file ${m.file} refused (no key on this host)`)
  if (cls !== 'dev' && cls !== 'val') throw new HoldoutRefused(`split ${m.split}: unknown manifest class "${m.class}" (only dev and val run here)`)
  if (/^NAS-VAL$/i.test(m.split) && !opts.allowNasVal) throw new HoldoutRefused('split NAS-VAL runs only at its guard gate, never nightly')
}

export interface LoadedSplit {
  manifest: SplitManifest
  itemsPath: string
  lines: string[]
}

/** Reads a manifest and its items; checks class, encryption, size and checksum. */
export function loadSplit(manifestPath: string, opts: { allowNasVal?: boolean } = {}): LoadedSplit {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as SplitManifest
  assertBuilderSplit(manifest, opts)
  const itemsPath = path.resolve(path.dirname(manifestPath), manifest.file)
  const raw = fs.readFileSync(itemsPath)
  if (raw.subarray(0, AGE_MAGIC.length).toString('utf8') === AGE_MAGIC) {
    throw new HoldoutRefused(`split ${manifest.split}: ${manifest.file} is age-encrypted (no key on this host)`)
  }
  const sha = createHash('sha256').update(raw).digest('hex')
  if (manifest.sha256 && sha !== manifest.sha256) throw new Error(`split ${manifest.split}: sha256 ${sha} differs from manifest ${manifest.sha256}`)
  const lines = raw.toString('utf8').split(/\r?\n/).filter((l) => l.trim())
  if (lines.length !== manifest.items) throw new Error(`split ${manifest.split}: ${lines.length} items, manifest says ${manifest.items}`)
  return { manifest, itemsPath, lines }
}

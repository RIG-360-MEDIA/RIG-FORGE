/**
 * The add-on for a person's own Chrome as one file to download, made for this Forge: it knows Forge's own addresses, so it
 * joins no other place and keeps coworkers off Forge itself. The code comes from this installation, never from outside.
 */
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'

import JSZip from 'jszip'

const FROM = path.resolve('coworkers/extension')
/** Belongs to the coworker's own browser only. */
const LEFT_OUT = ['own.js']
/** One time for every file, so the same version gives the same bytes. */
const DATE = new Date('2026-01-01T00:00:00Z')

const hostsOf = (origins: readonly string[]): string[] => [...new Set(origins.filter((o) => URL.canParse(o)).map((o) => new URL(o).hostname))]

/** Null when this Forge does not know its own address: such an add-on would refuse to work. */
export async function addOnFile(origins: readonly string[], from = FROM): Promise<Uint8Array | null> {
  const hosts = hostsOf(origins)
  if (hosts.length === 0) return null
  const zip = new JSZip()
  for (const name of (await readdir(from)).sort()) {
    if (LEFT_OUT.includes(name)) continue
    zip.file(name, name === 'config.js' ? `export const FORGE_HOSTS = ${JSON.stringify(hosts)}\n` : await readFile(path.join(from, name)), { date: DATE })
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}

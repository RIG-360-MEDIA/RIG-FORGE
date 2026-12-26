// Makes the throwaway copy of the add-on that a browser test loads. The test's way in exists only in this copy.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import JSZip from 'jszip'

import { addOnFile } from '../../lib/coworkers/add-on-file'

/** The add-on as a person gets it: the file from Forge's page, unpacked. */
export async function unpackAddOn(to: string, forgeHost: string): Promise<string> {
  const ext = path.join(to, 'forge-coworkers')
  mkdirSync(ext)
  const zip = await JSZip.loadAsync((await addOnFile([`https://${forgeHost}`]))!)
  for (const f of Object.values(zip.files)) writeFileSync(path.join(ext, path.basename(f.name)), await f.async('nodebuffer'))
  return ext
}

export function copyAddOn(to: string, background: string | null, forgeHost: string): string {
  const ext = path.join(to, 'add-on')
  cpSync(path.resolve('coworkers/extension'), ext, { recursive: true })
  if (background !== null) writeFileSync(path.join(ext, 'background.js'), background)
  writeFileSync(path.join(ext, 'config.js'), `export const FORGE_HOSTS = ['${forgeHost}']`)
  // Set only by scripts/coworkers/guard-breaks.mjs: breaks one part on purpose, to see that a test notices.
  const spoil = process.env.COWORKERS_LAB_BREAK
  if (spoil) {
    const [file, from, into] = JSON.parse(spoil) as [string, string, string]
    const at = path.join(ext, file)
    const src = readFileSync(at, 'utf8').replace(/\r\n/g, '\n')
    if (!src.includes(from)) throw new Error(`nothing to break: ${from}`)
    writeFileSync(at, src.replace(from, () => into))
  }
  return ext
}

/** A short mark of the program that is running, made from its own files, so nobody has to remember to raise a number. */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

/** What the model is told and what a coworker may do all stands in this folder. */
const FOLDER = 'lib/coworkers'

export function programVersion(folder = path.resolve(FOLDER)): string {
  const hash = createHash('sha256')
  // Line ends differ between Windows and the server, the program does not.
  for (const f of readdirSync(folder).filter((x) => x.endsWith('.ts')).sort()) hash.update(`${f}\n${readFileSync(path.join(folder, f), 'utf8').replace(/\r\n/g, '\n')}\n`)
  return hash.digest('hex').slice(0, 12)
}

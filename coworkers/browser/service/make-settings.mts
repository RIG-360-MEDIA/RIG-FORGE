/**
 * Makes the settings of the coworkers' own browser once, with a fresh key for the web app:
 *   node --import tsx coworkers/browser/service/make-settings.mts <folder> <Forge's own name> <file with the worker's settings>
 * Writes <folder>/browser.json (only public halves) and <folder>/browser-web-key.txt (the private half, for
 * COWORKERS_BROWSER_WEB_KEY in the web app; delete it here afterwards). Never prints a key, never writes over what is there.
 */
import { generateKeyPairSync, type KeyObject } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { checkSettings } from '../settings'

const [folder, forge, workerFile] = process.argv.slice(2)
const stop = (why: string): never => { console.error(why); process.exit(1) }
if (!folder || !forge || !workerFile) stop('give the folder, the name of Forge such as forge.example.com, and the file with the worker\'s settings')
const [settings, webKey] = [path.join(folder!, 'browser.json'), path.join(folder!, 'browser-web-key.txt')]
for (const f of [settings, webKey]) if (existsSync(f)) stop(`${f} is there already; nothing was changed`)
// The worker's public half stands in its settings; the private one is never read here.
const line = readFileSync(workerFile!, 'utf8').split(/\r?\n/).find((l) => l.startsWith('COWORKERS_COMMAND_KEY='))
const workerKey = (line ?? stop('the worker\'s settings hold no COWORKERS_COMMAND_KEY')).slice('COWORKERS_COMMAND_KEY='.length).trim().replace(/^(["'])(.*)\1$/, '$2')
const half = (k: KeyObject, type: 'spki' | 'pkcs8'): string => (k.export({ format: 'der', type } as never) as unknown as Buffer).toString('base64')
const web = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const made = { port: 7070, workerKey, webKey: half(web.publicKey, 'spki'), forgeHosts: [forge!], folder: path.join(path.resolve(folder!), 'browser-folders') }
const checked = checkSettings(made)
if (!checked.ok) stop(checked.problems.join('\n'))
writeFileSync(settings, `${JSON.stringify(made, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
writeFileSync(webKey, half(web.privateKey, 'pkcs8'), { mode: 0o600, flag: 'wx' })
console.log(`made ${settings} and ${webKey}`)

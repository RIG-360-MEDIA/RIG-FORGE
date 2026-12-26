/**
 * Starts the coworkers worker: `node --import tsx coworkers/worker/main.ts`, from the project folder.
 * Settings are named in coworkers/worker/README.md. It stops cleanly on SIGTERM or SIGINT: running steps finish,
 * and any job cut short is picked up again by the next worker. `--after-restore`: say it once, when an older copy of the
 * database was put back. The worker notices that by itself too.
 */
import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import * as React from 'react'

import type { Book } from '../../lib/coworkers/book'
import { walkBrowserLine } from '../../lib/coworkers/browser-line'
import { CodeBox } from '../../lib/coworkers/code-box'
import { Office } from '../../lib/coworkers/office'
import { listOwnModels, ownModels } from '../../lib/coworkers/own-model-list'
import { readSettings } from '../../lib/coworkers/worker-settings'
import { fileBook } from './book-file'
import { programVersion } from './version'

/** One line each, for the server's log. The kind of error only: messages can hold the content of a job. */
const log = (what: string, more: Record<string, unknown> = {}): void => { process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), what, ...more })}\n`) }

const ownVersion = async (): Promise<string> => String((JSON.parse(await readFile(path.resolve('package.json'), 'utf8')) as { version?: unknown }).version ?? 'unknown')

/** Where in our own program it broke. Never what the error says: private words may stand in it. */
const placeOf = (e: unknown): string | undefined => /\((?:.*[\\/])?((?:lib|coworkers)[\\/][\w\\/.-]+:\d+)/.exec(e instanceof Error ? e.stack ?? '' : '')?.[1]

/** What a coworker may count on in its small programs. Only what is really there is told. */
const USEFUL = ['numpy', 'pandas', 'openpyxl', 'matplotlib', 'PIL', 'docx', 'pypdf', 'shapely', 'ezdxf']
/** The box for small programs, or null. Its walls are tried from inside first: with a hole in one of them the tool is not there. */
async function codeBox(python: string | null): Promise<{ box: CodeBox; has: string[] } | null> {
  const env = Object.fromEntries(['PATH', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])))
  const box = new CodeBox({ inside: await readFile(path.resolve('coworkers/box/box.py'), 'utf8'), python, env })
  const walls = await box.stands()
  if (!walls.ok) { log('problem', { part: 'the box for small programs', why: walls.why }); return null }
  const there = await box.go({ program: `import importlib.util as u\nprint(' '.join(n for n in ${JSON.stringify(USEFUL)} if u.find_spec(n)))`, files: [], seconds: 20 })
  return { box, has: there.ok ? there.value.printed.trim().split(/\s+/).filter((n) => USEFUL.includes(n)) : [] }
}

/** The program for documents, and what it may read. A folder may be a link: then the place it leads to counts too, or the program could never start. */
async function officeParts(): Promise<{ box: string; readable: string[] }> {
  const folders = await Promise.all(['coworkers/office', 'node_modules', 'lib/fonts'].map(async (p) => [path.resolve(p), await realpath(p)]))
  return { box: path.resolve('coworkers/office/box.mjs'), readable: [...new Set(folders.flat())].map((p) => path.join(p, '*')) }
}
/** Tried once at the start. Without it no PDF can be read and no file made, and nobody would hear of it before the first job. */
async function officeWorks(parts: { box: string; readable: readonly string[] }): Promise<boolean> {
  const office = new Office({ ...parts, againAfterMs: [2000] })
  for (const type of ['word', 'pdf'] as const) {
    const made = await office.open({ do: 'make', type, spec: { title: 'Start', letterhead: null, blocks: [{ kind: 'text', text: 'Start' }] } })
    if (!made.ok) { log('problem', { part: 'the program for documents', why: made.why }); return false }
  }
  return true
}

async function main(): Promise<void> {
  const read = readSettings(process.env)
  if (!read.ok) {
    for (const p of read.problems) log('cannot start', { problem: p })
    process.exitCode = 1
    return
  }
  const s = read.settings
  const book = await fileBook(s.bookDir).catch((): Book | null => null)
  if (!book) {
    log('cannot start', { problem: 'COWORKERS_BOOK_DIR is not a folder that is there. Make it once, or connect its disk again' })
    process.exitCode = 1
    return
  }
  // Forge's proposal page is written for Next's builder, which adds React by itself.
  Object.assign(globalThis, { React })
  const [{ prisma }, { assemble }, { prismaCoworkerDb }, { forgeDoor }, { makeGoogleDoor }, { openAiStyleCaller, sizeReader }, { outboundFetch }, { searxng }, { searchInTurn }, { rememberedSearch }, { speechFrom }, { modelKeys }] = await Promise.all([
    import('../../lib/db'), import('../../lib/coworkers/assemble'), import('../../lib/coworkers/db'), import('../../lib/coworkers/forge'), import('../../lib/coworkers/google'),
    import('../../lib/coworkers/model-client'), import('../../lib/coworkers/outbound'), import('../../lib/coworkers/tools-web'), import('../../lib/coworkers/search-turn'), import('../../lib/coworkers/search-kept'), import('../../lib/coworkers/speech'), import('../../lib/coworkers/model-keys'),
  ])
  // The number of the release, and a mark of the program itself: a number somebody forgot to raise would hide a change.
  const version = `${(process.env.COWORKERS_VERSION || await ownVersion()).slice(0, 40)} ${programVersion()}`
  // First: without a model on the list nobody can start a job.
  const own = ownModels(process.env)
  for (const p of own.problems) log('own model left out', { problem: p })
  const listed = await listOwnModels(prismaCoworkerDb(prisma as never), own.models).catch((e: unknown) => { log('problem', { part: 'own models', kind: e instanceof Error ? e.name : 'unknown' }); return [] })
  if (listed.length > 0) log('own models on the list', { models: listed })
  const keyFor = modelKeys({ db: prismaCoworkerDb(prisma as never), ofRig: s.modelKey })
  const office = await officeParts()
  const documents = await officeWorks(office)
  const crew = assemble({
    version,
    db: prismaCoworkerDb(prisma as never), orgIds: s.orgIds, keys: s.keys, commandKey: s.commandKey, forgeHosts: s.forgeHosts, atOnce: s.atOnce, modelPlaces: s.modelPlaces,
    call: openAiStyleCaller({ keyFor }), sizeOf: sizeReader({ keyFor }),
    // Our own machines sit on inside addresses. Any answer at all means that the machine is there.
    ping: async (m) => { const key = m.keyRef ? s.modelKey(m.keyRef) : null; return (await outboundFetch(`${m.address.replace(/\/+$/, '')}/models`, { timeoutMs: 5000, maxRedirects: 0, maxBytes: 4 * 1024 * 1024, headers: key ? { authorization: `Bearer ${key}` } : {} }, { allowAddress: () => true })).status < 500 },
    ownBrowser: s.browserUrl, signInSecret: s.signInSecret,
    // Our own search service may sit on an inside address; pages may not.
    search: rememberedSearch(searchInTurn([s.searchUrl, s.searchUrl2].filter((u) => u !== null).map((u) => searxng(u, (a, o) => outboundFetch(a, o, { allowAddress: () => true }))), { onFail: (which, e) => log('problem', { part: `search service ${which}`, kind: e instanceof Error ? e.name : 'unknown' }) })),
    copiesUrl: s.copiesUrl, code: s.codeBox && await codeBox(s.codeBox.python),
    fetcher: (u, o) => outboundFetch(u, o), forge: forgeDoor, google: makeGoogleDoor({ wholeMail: s.wholeMail }), microsoft: s.microsoft, autodesk: s.autodesk,
    office, speech: speechFrom(process.env),
    book, afterRestore: process.argv.includes('--after-restore'), onRestored: (r) => log('an older copy was put right', { ...r }),
    onError: (part, e) => log('problem', { part, kind: e instanceof Error ? e.name : 'unknown', code: (e as { code?: unknown }).code, at: placeOf(e) }),
  })
  const line = new AbortController()
  for (const sig of ['SIGTERM', 'SIGINT'] as const) process.once(sig, () => { log('stopping'); line.abort(); crew.stop() })
  if (s.browserLine && s.browserUrl) {
    void walkBrowserLine({ fetcher: fetch, forge: s.browserLine, browser: s.browserUrl, commandKey: s.commandKey, signal: line.signal, onError: (e) => log('problem', { part: 'the line to the browser', kind: e instanceof Error ? e.name : 'unknown', code: (e as { code?: unknown }).code }) })
  }
  log('started', { version, firms: s.orgIds.length, atOnce: s.atOnce, tools: crew.registry.list().length, search: s.searchUrl !== null, searchToo: s.searchUrl2 !== null, copies: s.copiesUrl !== null, autodesk: s.autodesk !== null, ownBrowser: s.browserUrl !== null, documents })
  await crew.run()
  line.abort()
  await prisma.$disconnect()
  log('stopped')
}

main().catch((e: unknown) => { log('crashed', { kind: e instanceof Error ? e.name : 'unknown' }); process.exit(1) })

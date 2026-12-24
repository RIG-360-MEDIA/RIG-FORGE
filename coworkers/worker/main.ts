/**
 * Starts the coworkers worker: `node --import tsx coworkers/worker/main.ts`, from the project folder.
 * Settings are named in coworkers/worker/README.md. It stops cleanly on SIGTERM or SIGINT: running steps finish,
 * and any job cut short is picked up again by the next worker.
 */
import path from 'node:path'
import * as React from 'react'

import { readSettings } from '../../lib/coworkers/worker-settings'

/** One line each, for the server's log. The kind of error only: messages can hold the content of a job. */
const log = (what: string, more: Record<string, unknown> = {}): void => { process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), what, ...more })}\n`) }

async function main(): Promise<void> {
  const read = readSettings(process.env)
  if (!read.ok) {
    for (const p of read.problems) log('cannot start', { problem: p })
    process.exitCode = 1
    return
  }
  const s = read.settings
  // Forge's proposal page is written for Next's builder, which adds React by itself.
  Object.assign(globalThis, { React })
  const [{ prisma }, { assemble }, { prismaCoworkerDb }, { forgeDoor }, { makeGoogleDoor }, { openAiStyleCaller, sizeReader }, { outboundFetch }, { searxng }, { searchInTurn }, { speechFrom }, { modelKeys }] = await Promise.all([
    import('../../lib/db'), import('../../lib/coworkers/assemble'), import('../../lib/coworkers/db'), import('../../lib/coworkers/forge'), import('../../lib/coworkers/google'),
    import('../../lib/coworkers/model-client'), import('../../lib/coworkers/outbound'), import('../../lib/coworkers/tools-web'), import('../../lib/coworkers/search-turn'), import('../../lib/coworkers/speech'), import('../../lib/coworkers/model-keys'),
  ])
  const keyFor = modelKeys({ db: prismaCoworkerDb(prisma as never), ofRig: s.modelKey })
  const crew = assemble({
    db: prismaCoworkerDb(prisma as never), orgIds: s.orgIds, keys: s.keys, commandKey: s.commandKey, forgeHosts: s.forgeHosts, atOnce: s.atOnce, modelPlaces: s.modelPlaces,
    call: openAiStyleCaller({ keyFor }), sizeOf: sizeReader({ keyFor }),
    // Our own search service may sit on an inside address; pages may not.
    search: searchInTurn([s.searchUrl, s.searchUrl2].filter((u) => u !== null).map((u) => searxng(u, (a, o) => outboundFetch(a, o, { allowAddress: () => true }))), { onFail: (which, e) => log('problem', { part: `search service ${which}`, kind: e instanceof Error ? e.name : 'unknown' }) }),
    copiesUrl: s.copiesUrl,
    fetcher: (u, o) => outboundFetch(u, o), forge: forgeDoor, google: makeGoogleDoor({ wholeMail: s.wholeMail }),
    office: { box: path.resolve('coworkers/office/box.mjs'), readable: ['coworkers/office', 'node_modules', 'lib/fonts'].map((p) => path.resolve(p, '*')) }, speech: speechFrom(process.env),
    onError: (part, e) => log('problem', { part, kind: e instanceof Error ? e.name : 'unknown', code: (e as { code?: unknown }).code }),
  })
  for (const sig of ['SIGTERM', 'SIGINT'] as const) process.once(sig, () => { log('stopping'); crew.stop() })
  log('started', { firms: s.orgIds.length, atOnce: s.atOnce, tools: crew.registry.list().length, search: s.searchUrl !== null, searchToo: s.searchUrl2 !== null, copies: s.copiesUrl !== null })
  await crew.run()
  await prisma.$disconnect()
  log('stopped')
}

main().catch((e: unknown) => { log('crashed', { kind: e instanceof Error ? e.name : 'unknown' }); process.exit(1) })

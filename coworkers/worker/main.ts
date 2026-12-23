/**
 * Starts the coworkers worker: `node --import tsx coworkers/worker/main.ts`, from the project folder.
 * Settings are named in coworkers/worker/README.md. It stops cleanly on SIGTERM or SIGINT: running steps finish,
 * and any job cut short is picked up again by the next worker.
 */
import path from 'node:path'
import * as React from 'react'

import { readSettings } from '../../lib/coworkers/worker-settings'
import { programVersion } from './version'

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
  const [{ prisma }, { assemble }, { prismaCoworkerDb }, { forgeDoor }, { makeGoogleDoor }, { openAiStyleCaller, sizeReader }, { outboundFetch }, { searxng }, { NotDoneError }, { speechFrom }] = await Promise.all([
    import('../../lib/db'), import('../../lib/coworkers/assemble'), import('../../lib/coworkers/db'), import('../../lib/coworkers/forge'), import('../../lib/coworkers/google'),
    import('../../lib/coworkers/model-client'), import('../../lib/coworkers/outbound'), import('../../lib/coworkers/tools-web'), import('../../lib/coworkers/tools'), import('../../lib/coworkers/speech'),
  ])
  const version = programVersion()
  // The keys in the settings are RIG's. A model that a firm added by itself never gets one of them, whatever name it gives.
  const keyFor = async (ref: string, m: { organizationId: string }): Promise<string | null> => (m.organizationId === '*' ? s.modelKey(ref) : null)
  const crew = assemble({
    version,
    db: prismaCoworkerDb(prisma as never), orgIds: s.orgIds, keys: s.keys, commandKey: s.commandKey, forgeHosts: s.forgeHosts, atOnce: s.atOnce, modelPlaces: s.modelPlaces,
    call: openAiStyleCaller({ keyFor }), sizeOf: sizeReader({ keyFor }),
    // Our own search service may sit on an inside address; pages may not.
    search: s.searchUrl ? searxng(s.searchUrl, (u, o) => outboundFetch(u, o, { allowAddress: () => true })) : async () => { throw new NotDoneError('search-not-set-up') },
    fetcher: (u, o) => outboundFetch(u, o), forge: forgeDoor, google: makeGoogleDoor({ wholeMail: s.wholeMail }),
    office: { box: path.resolve('coworkers/office/box.mjs'), readable: ['coworkers/office', 'node_modules', 'lib/fonts'].map((p) => path.resolve(p, '*')) }, speech: speechFrom(process.env),
    onError: (part, e) => log('problem', { part, kind: e instanceof Error ? e.name : 'unknown', code: (e as { code?: unknown }).code }),
  })
  for (const sig of ['SIGTERM', 'SIGINT'] as const) process.once(sig, () => { log('stopping'); crew.stop() })
  log('started', { version, firms: s.orgIds.length, atOnce: s.atOnce, tools: crew.registry.list().length, search: s.searchUrl !== null })
  await crew.run()
  await prisma.$disconnect()
  log('stopped')
}

main().catch((e: unknown) => { log('crashed', { kind: e instanceof Error ? e.name : 'unknown' }); process.exit(1) })

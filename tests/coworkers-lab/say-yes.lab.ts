// Says yes for the made-up test person to what waits in a running lab job: say-yes.lab.ts <port> <database>
import { PrismaClient } from '@prisma/client'

import { Approvals } from '../../lib/coworkers/approvals'
import { prismaCoworkerDb } from '../../lib/coworkers/db'

async function main(): Promise<void> {
  const [port, name] = process.argv.slice(2)
  const p = new PrismaClient({ datasourceUrl: `postgresql://forge_test@127.0.0.1:${Number(port)}/${name}?connection_limit=1` })
  const a = new Approvals({ db: prismaCoworkerDb(p), verifyAssertion: async () => true })
  const rows = await p.$queryRawUnsafe<Array<{ id: string; hash: string; summary: string }>>(`SELECT "id","hash","summary" FROM "CoworkerAction" WHERE "status" = 'waiting' AND "tool" = 'web'`)
  for (const r of rows) {
    const s = await a.beginStepUp('firm-a', 'asha', [{ id: r.id, hash: r.hash }])
    console.log(r.summary, JSON.stringify(await a.approve('firm-a', 'asha', [{ id: r.id, hash: r.hash }], { stepUpId: s.stepUpId, assertion: 'test' } as never)))
  }
  await p.$disconnect()
}
void main()

// On the owner's computer the real settings of Forge lie beside the program: the live database and other keys. The database
// client loads such a file by itself. An exam may never have them, so it looks once and refuses to begin.
import { PrismaClient } from '@prisma/client'

import { WrongSetting } from './own'

/** Names only, and only how many: what stands in them is nobody's business here. */
export async function noOtherSettings(databaseUrl: string, env: Record<string, string | undefined> = process.env, make: (url: string) => { $disconnect: () => Promise<void> } = (url) => new PrismaClient({ datasourceUrl: url })): Promise<void> {
  const mine = new Set(Object.keys(env))
  await make(databaseUrl).$disconnect()
  const came = Object.keys(env).filter((k) => !mine.has(k))
  for (const k of came) delete env[k]
  if (came.length > 0) throw new WrongSetting(`the database client loaded ${came.length} settings of the real program. Start the exam from a copy without them, with packages whose client looks for none`)
}

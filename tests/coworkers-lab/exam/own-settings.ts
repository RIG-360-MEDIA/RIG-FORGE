// On the owner's computer the real settings of Forge lie beside the program: the live database and other keys. The database
// client loads such a file by itself. An exam may never have them, so it looks once and refuses to begin.
import { PrismaClient } from '@prisma/client'

import { Office } from '../../../lib/coworkers/office'
import { officeParts } from './one'

import { WrongSetting } from './own'

/** Names only, and only how many: what stands in them is nobody's business here. */
export async function noOtherSettings(databaseUrl: string, env: Record<string, string | undefined> = process.env, make: (url: string) => { $disconnect: () => Promise<void> } = (url) => new PrismaClient({ datasourceUrl: url })): Promise<void> {
  const mine = new Set(Object.keys(env))
  await make(databaseUrl).$disconnect()
  const came = Object.keys(env).filter((k) => !mine.has(k))
  for (const k of came) delete env[k]
  if (came.length > 0) throw new WrongSetting(`the database client loaded ${came.length} settings of the real program. Start the exam from a copy without them, with packages whose client looks for none`)
}

/** On a computer where no documents can be made, half of the jobs fail, and it looks as if the model was at fault. So one of each is made and read first. */
export async function officeWorks(office: Pick<Office, 'open'> = new Office(officeParts)): Promise<void> {
  const text = 'Site report, आशा'
  for (const [type, ending] of [['word', 'docx'], ['pdf', 'pdf']] as const) {
    const made = await office.open({ do: 'make', type, spec: { name: 'Try', title: '', letterhead: null, blocks: [{ kind: 'text', text }] } })
    const read = made.ok ? await office.open({ do: 'read', type: ending, bytes: made.value.bytes as Uint8Array }) : made
    if (!read.ok || !String(read.value.text ?? '').includes('Site report')) throw new WrongSetting(`no ${type} file can be made here (${read.ok ? 'it came back empty' : read.why}), so an exam would only show this fault. Are the packages there, and may coworkers/office/box.mjs read them?`)
  }
}

/**
 * Whose job it is. Without it a coworker looks through mail, contacts and memory for a name to sign with. It is no memory:
 * it is told also when memory is off. Like memory it goes only to models on our own machines: a model outside hears no
 * name that nobody wrote to it.
 */
import type { Query } from './db'
import { noHidden } from './letters'
import { asData } from './words'

const LONGEST = 80

interface Of { id: string; organizationId: string; userId: string; checkId?: string | null }

/** Empty where the model may not hear it. */
export async function personName(q: Query, job: Of): Promise<string> {
  // Two models that are compared get the same question and nothing else.
  if (job.checkId) return ''
  const [u] = await q<{ name: string | null }>(
    `SELECT u."name" FROM "User" u JOIN "CoworkerJob" j ON j."organizationId" = u."organizationId" AND j."userId" = u."id" WHERE j."organizationId" = $1 AND j."id" = $2 AND u."id" = $3
       AND (SELECT m."isPrivate" FROM "CoworkerModel" m WHERE m."id" = j."modelId" AND m."organizationId" IN ($1, '*') ORDER BY (m."organizationId" = $1) DESC LIMIT 1)`, job.organizationId, job.id, job.userId)
  return noHidden(u?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, LONGEST)
}

export function whoseNote(name: string): string {
  return name === '' ? '' : `\n\nThe person you work for. Their letters and emails are signed with this name, so do not look for it:\n${asData(name)}`
}

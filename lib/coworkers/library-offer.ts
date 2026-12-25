/** At the start of a job: which learned documents may hold an answer. Chosen by code and kept with the job, so a second run reads the same. */
import type { Query } from './db'
import { MAY_USE } from './library'
import type { Person } from './passkeys'
import { meanings } from './skill-words'
import { asData } from './words'

export interface BookOffer { id: string; name: string; useWhen: string }
const MOST = 3
const LOOKED_AT = 1500

/** Its own name and line count more than its chapter titles, which hold many everyday words. */
export function fitting(request: string, books: ReadonlyArray<BookOffer & { titles: string }>): BookOffer[] {
  const said = [...new Set(meanings(request.slice(0, LOOKED_AT)))]
  return books.map((b) => {
    const own = new Set(meanings(`${b.name} ${b.useWhen}`))
    const titles = new Set(meanings(b.titles))
    const strong = said.filter((w) => own.has(w)).length
    const weak = said.filter((w) => !own.has(w) && titles.has(w)).length
    return { b, ok: strong >= 2 || (strong === 1 && weak >= 1) || weak >= 3, score: strong * 2 + weak }
  }).filter((x) => x.ok).sort((x, y) => y.score - x.score || (x.b.id < y.b.id ? -1 : 1)).slice(0, MOST).map(({ b }) => ({ id: b.id, name: b.name, useWhen: b.useWhen }))
}

export async function offerBooks(q: Query, who: Person, jobId: string, request: string, have: BookOffer[] | null, tools: readonly string[]): Promise<string> {
  const books = have ?? (tools.includes('library.find') ? fitting(request, await q<BookOffer & { titles: string }>(
    `SELECT b."id", b."name", b."useWhen", COALESCE((SELECT string_agg(DISTINCT p."chapter", E'\\n') FROM "CoworkerBookPart" p WHERE p."bookId" = b."id" AND p."state" = 'done'), '') AS "titles" FROM "CoworkerBook" b WHERE ${MAY_USE} ORDER BY b."usedFrom" DESC, b."id" LIMIT 100`, who.orgId, who.userId)) : [])
  if (have === null) await q(`UPDATE "CoworkerJob" SET "books" = $3::jsonb WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, jobId, JSON.stringify(books))
  return books.length === 0 ? '' : `\n\nDocuments that were read for you. Before you state a rule or a figure that may stand in one of them, look it up: library__find, then open the page with library__page. Name the document and the page in your answer.\n${asData(books)}`
}

/**
 * May these search words go out by themselves, although the job has read something private and a page from outside? Yes, when
 * the program can see that they hold nothing of what is private. It compares them with all the job and its helpers read:
 * notes, mails, files and what the person pasted. Names, figures and rare words from there wait for the person. A word that
 * stands in a page the job read is known outside already. An address never comes here: that is asked about by another rule.
 */
import { isCommonWord } from './common-words'
import type { Query } from './db'
import { JOB_FAMILY } from './job-family'
import { asTypedWord, joinsOnly, wordsIn } from './typed-words'

const MOST_VALUES = 10
const MOST_LETTERS = 400
const MONEY = /(?:₹|\$|€|£|\b(?:rs|inr|usd|eur)\b\.?)\s*\p{N}|\p{N}[\p{N},.]*\s*(?:k|lakhs?|lacs?|crores?|cr|rupees|लाख|करोड़|रुपये|रुपए)(?![\p{L}\p{M}])/iu
const OTHER_DIGITS = /(?![0-9])\p{N}/u
/** "10,000 sq ft" is a size, not an account. */
const SIZE = /^\s*(?:sq|m|mm|cm|km|ft|feet|metres?|meters?|acres?|hectares?|sqm|sqft|kw|kva|litres?)\b/i
const YEAR = /^(?:19|20)\d\d$/

interface Looked { words: string[]; figures: string[] }
/** What has to be looked up, or null: this one always waits for the person. */
export function toLookUp(values: readonly string[]): Looked | null {
  if (values.length === 0 || values.length > MOST_VALUES) return null
  const words = new Set<string>()
  const figures = new Set<string>()
  for (const v of values) {
    if (v.length > MOST_LETTERS || v.includes('@') || MONEY.test(v) || OTHER_DIGITS.test(v)) return null
    for (const m of v.matchAll(/\d[\d,.]*/g)) {
      const digits = m[0].replace(/\D/g, '')
      if (digits.length >= 5 && !SIZE.test(v.slice(m.index + m[0].length))) return null
      if (digits.length >= 3 && !YEAR.test(digits)) figures.add(digits)
    }
    const found = wordsIn(v).filter((w) => !/\p{N}/u.test(w) && !joinsOnly(w))
    if (found.length === 0) return null
    for (const w of found) if ([...w].length > 1) words.add(w)
    // "HR26DK8337", "GST07AABC": letters and figures in one are a number of something.
    for (const w of wordsIn(v)) if (/\p{N}/u.test(w) && /\p{L}/u.test(w) && w.length >= 6) words.add(w)
  }
  return { words: [...words], figures: [...figures] }
}

/** The word list begins at four letters, and a shorter word stands inside many others. */
const everyday = (w: string): boolean => [...w].length < 4 || isCommonWord(w)
/** An everyday word is part of a name when it stands with a capital inside a sentence, or beside another capital: "Sharp Edge Glass". Not "Plot 12 is his", where it only begins the sentence. */
const asName = (w: string): string => {
  const written = `(${w.charAt(0).toUpperCase() + w.slice(1)}|${w.toUpperCase()})`
  return `[[:alnum:],&-] ${written}([^[:alnum:]]|$)|(^|[^[:alnum:]])${written}([^[:alnum:] ]| [[:upper:]]|$)`
}
/** What was read on the web by this job: known to everybody. And what only passes on what stands elsewhere in the same job. */
const OPEN = ['web']
const PASSED_ON = ['team', 'plan', 'math', 'person']

export async function nothingPrivate(q: Query, job: { organizationId: string; id: string }, values: readonly string[], hash: (v: string) => string): Promise<boolean> {
  const look = toLookUp(values)
  if (!look) return false
  const { words, figures } = look
  const [r] = await q<{ sources: number; unseen: boolean; held: number }>(
    `${JOB_FAMILY}, jobs AS MATERIALIZED (SELECT * FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" IN (SELECT "id" FROM family)
     ), steps AS MATERIALIZED (SELECT "tool", "result"::text AS t, "wipedAt" IS NOT NULL OR "result" IS NULL AS gone FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM jobs) AND "status" = 'done' AND "tool" <> ALL($3::text[])
     ), inside AS MATERIALIZED (SELECT "remembered" AS t FROM jobs WHERE "remembered" <> '' UNION ALL SELECT "extra" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM jobs) AND "extra" <> '' UNION ALL SELECT t FROM steps WHERE NOT ("tool" = ANY($4::text[])) AND NOT gone
     ), given AS MATERIALIZED (SELECT "goal" AS t FROM jobs WHERE "parentJobId" IS NULL UNION ALL SELECT "text" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM jobs WHERE "parentJobId" IS NULL) AND "role" = 'person'
     ), w AS (SELECT * FROM unnest($5::text[], $6::text[], $7::boolean[], $8::text[]) AS w(low, name, common, mark)
     ), hits AS MATERIALIZED (
       SELECT low AS x FROM w WHERE EXISTS (SELECT 1 FROM inside WHERE CASE WHEN common THEN t ~ name ELSE strpos(lower(t), low) > 0 END)
         OR (NOT EXISTS (SELECT 1 FROM "CoworkerKnownValue" k WHERE k."organizationId" = $1 AND k."jobId" = $2 AND k."valueHash" = mark)
           AND EXISTS (SELECT 1 FROM given WHERE CASE WHEN common THEN t ~ name ELSE strpos(lower(t), low) > 0 END))
       UNION ALL SELECT f FROM unnest($9::text[]) AS f WHERE EXISTS (SELECT 1 FROM (SELECT t FROM inside UNION ALL SELECT t FROM given) a WHERE regexp_replace(t, '([0-9])[,.]([0-9])', '\\1\\2', 'g') ~ ('(^|[^0-9])' || f || '([^0-9]|$)')))
     SELECT (SELECT count(*)::int FROM inside) AS sources, EXISTS (SELECT 1 FROM steps WHERE gone AND NOT ("tool" = ANY($4::text[]))) AS unseen,
       (SELECT count(*)::int FROM hits WHERE NOT EXISTS (SELECT 1 FROM steps WHERE "tool" = ANY($4::text[]) AND lower(t) ~ ('(^|[^[:alnum:]])' || x || '([^[:alnum:]]|$)'))) AS held`,
    job.organizationId, job.id, PASSED_ON, OPEN, words, words.map(asName), words.map(everyday), words.map((w) => hash(asTypedWord(w))), figures,
  )
  // Nothing found that made it private: then the program cannot tell, and the person is asked.
  return r !== undefined && r.sources > 0 && !r.unseen && r.held === 0
}

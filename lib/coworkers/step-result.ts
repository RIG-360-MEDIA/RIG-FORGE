/** "See what came back": the start of what one step gave, for the person whose job it is. */
import type { CoworkerDb } from './db'
import type { Person } from './passkeys'
import { cutText } from './record'
import { readable } from './words'

const SHOWN = 2000
export interface StepResult { text: string; more: boolean; hidden: boolean }

const KEY = /-----BEGIN[^]*?(?:-----END[^-]*-----|$)|\b(?:sk|pk|ghp|gho|xox[abp]|AKIA|AIza|ya29)[-_A-Za-z0-9.]{12,}|\beyJ[\w-]+\.[\w-]+(?:\.[\w-]+)?/g
/** The word stays, what follows it goes: "password: [hidden]". */
const CODE = /((?:pass\s?word|passcode|passwd|\bpwd\b|\bm?pin\b(?!\s?code)|\botp\b|\bcvv\b|\bone[- ]time code\b|\bverification code\b|\bsecret\b|\btoken\b|\bapi[- _]?key\b|पासवर्ड|ओटीपी)["']?\s*(?:is|=|:|-|है)?\s*["']?)(?=\S*[\d!@#$%^&*_=+])[^\s"',;]{3,}/giu

export function withoutCodes(text: string): string {
  return text.replace(KEY, '[hidden]').replace(CODE, '$1[hidden]')
}

/** Null when there is no such step, or it belongs to someone else: the page cannot tell which. */
export async function stepResult(db: CoworkerDb, who: Person, stepId: string): Promise<StepResult | null> {
  return db.tx(async (q) => {
    const [a] = await q<{ result: unknown }>(
      `SELECT a."result" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId" WHERE a."organizationId" = $1 AND a."id" = $2 AND j."userId" = $3 AND a."result" IS NOT NULL`, who.orgId, stepId, who.userId)
    if (!a) return null
    const full = readable(a.result)
    // Cleaned before it is cut, or half a key could be left at the end.
    const clean = withoutCodes(cutText(full, SHOWN * 4))
    return { text: cutText(clean, SHOWN), more: full.length > SHOWN * 4 || clean.length > SHOWN, hidden: clean !== cutText(full, SHOWN * 4) }
  })
}

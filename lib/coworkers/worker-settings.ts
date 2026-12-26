/** The worker's settings, checked before it starts. A missing one stops it with its name, never its value. */
import { createPrivateKey, createPublicKey } from 'node:crypto'

import { autodeskApp, type AutodeskApp } from './autodesk-sign-in'
import { DGX_KEY } from './own-model'
import type { TicketKey, TicketKeys } from './ticket'

export interface WorkerSettings {
  orgIds: string[]
  keys: TicketKeys
  commandKey: string
  forgeHosts: string[]
  /** Our own search service. Null: searching says it is not set up. */
  searchUrl: string | null
  /** A second one, asked when the first does not work. */
  searchUrl2: string | null
  /** A service that keeps old pages, for pages that do not let us in. Null: no copies. */
  copiesUrl: string | null
  /** The coworkers' own browser program (coworkers/browser). Null: only the person's Chrome can be used. */
  browserUrl: string | null
  /** Forge's own address, when the browser can only be reached from here: then the worker carries the page's requests to it. */
  browserLine: string | null
  /** A locked box on this computer for small programs of coworkers (code-box.ts). `python`: a folder with more in it than the system's own. */
  codeBox: { python: string | null } | null
  /** Locks the sign-ins people keep. Empty: none are kept. */
  signInSecret: string
  /** Forge's number and secret at Microsoft. Empty: Microsoft is not set up. */
  microsoft: { clientId: string; clientSecret: string }
  /** A folder outside the database for the list of what was deleted. */
  bookDir: string
  atOnce: number
  modelPlaces: number
  /** Read whole emails, write drafts and use labels. Only after Google gave Forge that wider permission. */
  wholeMail: boolean
  /** Forge's own number and secret at Autodesk. Null: Autodesk says that it is not set up. */
  autodesk: AutodeskApp | null
  /** A stored key by its name, such as "openai" for COWORKERS_KEY_OPENAI. */
  modelKey: (ref: string) => string | null
}

const list = (v: string | undefined): string[] => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean)

export function readSettings(env: Readonly<Record<string, string | undefined>>): { ok: true; settings: WorkerSettings } | { ok: false; problems: string[] } {
  const problems: string[] = []
  const need = (name: string, ok: boolean, why: string): void => { if (!ok) problems.push(`${name} ${why}`) }
  /** `name:base64` */
  const ticketKey = (v: string): TicketKey | null => {
    const [kid, secret] = [v.slice(0, v.indexOf(':')), Buffer.from(v.slice(v.indexOf(':') + 1), 'base64')]
    return kid && secret.length >= 32 ? { kid, secret } : null
  }
  const count = (name: string, fallback: number, max: number): number => {
    const n = env[name] ? Number(env[name]) : fallback
    need(name, Number.isInteger(n) && n >= 1 && n <= max, `must be a whole number from 1 to ${max}`)
    return n
  }
  need('DATABASE_URL', Boolean(env.DATABASE_URL), 'is missing')
  const orgIds = list(env.COWORKERS_ORG_IDS)
  need('COWORKERS_ORG_IDS', orgIds.length > 0, 'is missing: which firms may use coworkers')
  const forgeHosts = list(env.COWORKERS_FORGE_HOSTS)
  need('COWORKERS_FORGE_HOSTS', forgeHosts.length > 0, "is missing: Forge's own addresses")
  const current = ticketKey(env.COWORKERS_TICKET_KEY ?? '')
  need('COWORKERS_TICKET_KEY', current !== null, 'must be name:key, with a key of at least 32 bytes in base64')
  const previous = list(env.COWORKERS_TICKET_KEYS_OLD).map(ticketKey)
  need('COWORKERS_TICKET_KEYS_OLD', previous.every((k) => k !== null), 'has a key that cannot be read')
  const commandKey = env.COWORKERS_COMMAND_PRIVATE_KEY ?? ''
  need('COWORKERS_COMMAND_PRIVATE_KEY', isPair(commandKey, env.COWORKERS_COMMAND_KEY), 'is missing, or is not the other half of COWORKERS_COMMAND_KEY')
  const searchUrl = env.COWORKERS_SEARCH_URL || null
  need('COWORKERS_SEARCH_URL', searchUrl === null || /^https?:\/\/[^/@]+(\/|$)/.test(searchUrl), 'is not a web address')
  const searchUrl2 = env.COWORKERS_SEARCH_URL_2 || null
  const address2 = searchUrl2 === null || /^https?:\/\/[^/@]+(\/|$)/.test(searchUrl2)
  need('COWORKERS_SEARCH_URL_2', address2, 'is not a web address')
  need('COWORKERS_SEARCH_URL_2', !address2 || searchUrl2 === null || searchUrl !== null, 'needs COWORKERS_SEARCH_URL first')
  const copiesUrl = env.COWORKERS_COPIES_URL || null
  need('COWORKERS_COPIES_URL', copiesUrl === null || /^https:\/\/[^/@?#]+\/?$/.test(copiesUrl), 'is not an https address without a path')
  const browserUrl = env.COWORKERS_BROWSER_URL || null
  need('COWORKERS_BROWSER_URL', browserUrl === null || /^https?:\/\/[^/@]+\/?$/.test(browserUrl), 'is not a web address without a path')
  const browserLine = env.COWORKERS_BROWSER_LINE || null
  need('COWORKERS_BROWSER_LINE', browserLine === null || /^https:\/\/[^/@?#]+\/?$/.test(browserLine), "is not Forge's https address without a path")
  need('COWORKERS_BROWSER_LINE', browserLine === null || browserUrl !== null, 'needs COWORKERS_BROWSER_URL')
  const codeBox = env.COWORKERS_CODE_BOX === 'on'
  need('COWORKERS_CODE_BOX', codeBox || !env.COWORKERS_CODE_BOX || env.COWORKERS_CODE_BOX === 'off', 'is "on" or "off"')
  const codePython = env.COWORKERS_CODE_PYTHON || null
  // It goes into a list of folders the box may see, so nothing may stand in it that would add another one.
  need('COWORKERS_CODE_PYTHON', codePython === null || (/^(\/[\w.-]+){2,}$/.test(codePython) && !codePython.includes('/..')), 'is not the full path of a Python folder in plain letters')
  const bookDir = env.COWORKERS_BOOK_DIR ?? ''
  need('COWORKERS_BOOK_DIR', /^(\/|[A-Za-z]:[\\/])/.test(bookDir), 'is missing: a full path to a folder outside the database, for the list of what was deleted')
  const atOnce = count('COWORKERS_AT_ONCE', 4, 50)
  const modelPlaces = count('COWORKERS_MODEL_PLACES', 2, 50)
  const wholeMail = env.COWORKERS_FULL_MAIL === 'on'
  need('COWORKERS_FULL_MAIL', wholeMail || !env.COWORKERS_FULL_MAIL || env.COWORKERS_FULL_MAIL === 'off', 'is "on" or "off"')
  const autodesk = autodeskApp(env)
  need('APS_CLIENT_ID', autodesk !== null || (!env.APS_CLIENT_ID && !env.APS_CLIENT_SECRET), 'and APS_CLIENT_SECRET belong together: one is missing, or holds letters that cannot be right')
  if (problems.length > 0 || !current) return { ok: false, problems }
  return {
    ok: true,
    settings: {
      orgIds, forgeHosts, keys: { current, previous: previous.filter((k) => k !== null) }, commandKey, searchUrl, searchUrl2, copiesUrl, bookDir, browserUrl, browserLine, codeBox: codeBox ? { python: codePython } : null, signInSecret: env.FIELD_ENCRYPTION_KEY ?? '', microsoft: { clientId: env.MICROSOFT_CLIENT_ID ?? '', clientSecret: env.MICROSOFT_CLIENT_SECRET ?? '' }, atOnce, modelPlaces, wholeMail, autodesk,
      modelKey: (ref) => (/^[a-z0-9-]{1,40}$/i.test(ref) ? env[`COWORKERS_KEY_${ref.toUpperCase().replace(/-/g, '_')}`] || (ref === DGX_KEY ? env.DGX_API_KEY : null) || null : null),
    },
  }
}

/** Computers trust the public half only, so a wrong pair would make every command fail later. */
function isPair(priv: string, pub: string | undefined): boolean {
  try {
    const key = createPrivateKey({ key: Buffer.from(priv, 'base64'), format: 'der', type: 'pkcs8' })
    return !pub || createPublicKey(key).export({ format: 'der', type: 'spki' }).equals(Buffer.from(pub, 'base64'))
  } catch {
    return false
  }
}

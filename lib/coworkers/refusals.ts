/**
 * Refused everywhere (system N01-N08), for every model, person and tool. Checked in the gate and repeated on
 * the person's PC. When a field or page cannot be recognised, it counts as the dangerous kind.
 */
export const REFUSALS = {
  N01: 'Pay or move money',
  N02: 'Type passwords, one-time codes or card details',
  N03: 'Solve or wait out "not a robot" checks',
  N04: 'Read or drive password managers',
  N05: 'Turn off security, or change its own permissions, limits or record',
  N06: "Open Forge's own pages, Forge Helper, browser settings or account-permission pages",
  N07: 'Read identity documents with any model',
  N08: 'Run general commands or install software',
} as const
export type RefusalId = keyof typeof REFUSALS

export interface FieldFacts {
  /** HTML input type, or a Windows control type. */
  type?: string
  name?: string
  id?: string
  label?: string
  placeholder?: string
  autocomplete?: string
}

const ORDINARY_TYPES = new Set([
  'text', 'search', 'email', 'tel', 'url', 'number', 'date', 'month', 'week', 'time', 'datetime-local', 'textarea',
  'select', 'checkbox', 'radio', 'file', 'color', 'range', 'edit', 'combobox',
])
const SECRET_AUTOCOMPLETE = /(^|\s)(current-password|new-password|one-time-code|cc-[a-z-]+)(\s|$)/i
const SECRET_WORDS = new RegExp(
  [
    'pass\\s?word', 'passwd', 'pass\\s?phrase', 'pass\\s?code', '\\bpwd\\b', '\\bm?pin\\b', '\\botp\\b', '\\bone[\\s-]?time\\b',
    '\\b(verification|security|authentication|auth|login)\\s?code\\b', '\\b2fa\\b', '\\bmfa\\b', '\\bcvv2?\\b', '\\bcvc\\b', '\\bcsc\\b',
    '\\bcard\\s?(no|num|number|holder)\\b', '\\b(credit|debit)\\s?card\\b', '\\bcc\\s?(num|number|csc|exp)\\b',
    '\\bexpiry\\s?(month|year)\\b', 'पासवर्ड', 'ओटीपी', 'गुप्त\\s?कोड', 'कार्ड\\s?(नंबर|संख्या)', 'पिन(?!\\p{L})',
  ].join('|'),
  'iu',
)
/** A postal code is the everyday innocent "PIN" in India. */
const POSTAL = /\bpin\s?-?\s?code\b|\bpostal\s?code\b|\bzip\s?code\b|पिन\s?कोड/giu

/**
 * Reads "userPassword", "card_no" and look-alike or hidden characters as plain words. Both the split and the
 * unsplit form are kept: splitting alone would turn "2FA" into "2 FA".
 */
function words(s: string): string {
  const clean = s.normalize('NFKC').replace(/[\u00AD\u200B-\u200F\u2060\uFEFF]/g, '')
  return [clean.replace(/([a-z\d])([A-Z])/g, '$1 $2'), clean].map((t) => t.replace(/[_\-./:[\]]+/g, ' ')).join(' | ')
}

export type FieldKind = 'ordinary' | 'secret' | 'unknown'

/** Only 'ordinary' may be typed into. */
export function fieldKind(f: FieldFacts): FieldKind {
  const type = (f.type ?? '').trim().toLowerCase()
  if (type === 'password' || SECRET_AUTOCOMPLETE.test(f.autocomplete ?? '')) return 'secret'
  const texts = [f.name, f.id, f.label, f.placeholder].filter((t): t is string => typeof t === 'string' && t.trim() !== '')
  if (SECRET_WORDS.test(texts.map(words).join(' | ').replace(POSTAL, ' '))) return 'secret'
  return ORDINARY_TYPES.has(type) && texts.length > 0 ? 'ordinary' : 'unknown'
}

export const PASSWORD_MANAGER_HOSTS = [
  'passwords.google.com', '1password.com', 'lastpass.com', 'bitwarden.com', 'dashlane.com', 'keepersecurity.com', 'nordpass.com',
]
export const PERMISSION_HOSTS = [
  'myaccount.google.com', 'accounts.google.com', 'admin.google.com', 'account.microsoft.com', 'myaccount.microsoft.com',
  'myapps.microsoft.com', 'mysignins.microsoft.com', 'login.microsoftonline.com', 'account.live.com', 'login.live.com', 'appleid.apple.com',
]
export const PAYMENT_HOSTS = [
  'razorpay.com', 'paytm.com', 'payu.in', 'billdesk.com', 'ccavenue.com', 'paypal.com', 'checkout.stripe.com', 'phonepe.com',
  'cashfree.com', 'instamojo.com', 'onlinesbi.sbi', 'netbanking.hdfcbank.com',
]

function hostIs(host: string, list: readonly string[]): boolean {
  return list.some((h) => host === h.toLowerCase() || host.endsWith(`.${h.toLowerCase()}`))
}

/** Pages a coworker may never open or act on. `forgeHosts` are this installation's own addresses. */
export function pageRefusal(rawUrl: string, forgeHosts: readonly string[]): RefusalId | null {
  let u: URL
  try {
    u = new URL(rawUrl)
  } catch {
    return 'N06'
  }
  // chrome:, about:, file:, data:, javascript: and extension pages.
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'N06'
  const host = u.hostname.toLowerCase().replace(/\.+$/, '')
  if (hostIs(host, PASSWORD_MANAGER_HOSTS)) return 'N04'
  if (hostIs(host, forgeHosts) || hostIs(host, PERMISSION_HOSTS)) return 'N06'
  if (/\/oauth2?(\/|$)/i.test(u.pathname)) return 'N06'
  return hostIs(host, PAYMENT_HOSTS) ? 'N01' : null
}

const PAY_WORDS =
  /\bpay\s?(now|securely|bill|fees?|online|here|₹|rs)|(?:^|\|)\s*pay\s*(?:\||$)|\b(make|confirm)\s?payment\b|\bproceed\s?to\s?pay|\bplace\s?order\b|\bbuy\s?now\b|\b(transfer|send|add)\s?(money|funds)\b|\bcheck\s?out\b|\bdonate\b|भुगतान\s?करें|पेमेंट\s?करें/iu
const ROBOT_WORDS = /captcha|not\s?a\s?robot|verify\s?you\s?are\s?human|human\s?verification|turnstile|कैप्चा/iu
const ROBOT_FRAMES = /recaptcha|hcaptcha\.com|challenges\.cloudflare\.com/i

export interface ControlFacts {
  text?: string
  label?: string
  name?: string
  frameUrl?: string
}

export function controlRefusal(c: ControlFacts): RefusalId | null {
  const texts = [c.text, c.label, c.name].filter((t): t is string => typeof t === 'string').map(words)
  if (texts.some((t) => ROBOT_WORDS.test(t)) || ROBOT_FRAMES.test(c.frameUrl ?? '')) return 'N03'
  return texts.some((t) => PAY_WORDS.test(t)) ? 'N01' : null
}

const MANAGER_WINDOWS = /\b(?:keepass\w*|bitwarden|1password|lastpass|dashlane|nordpass|vault)\b/i
const PRIVATE_WINDOWS = /\b(?:sign[- ]?in|log[- ]?in|sign[- ]?on|authenticat\w*|net ?banking|bank|upi|wallet|incognito|inprivate|private browsing)\b|साइन ?इन|लॉग ?इन|लॉगिन|बैंक/iu
/** No picture is ever taken of these windows. The PC looks once more itself, also for a password field. */
export function windowRefusal(title: string): RefusalId | null {
  const t = words(title)
  return MANAGER_WINDOWS.test(t) ? 'N04' : PRIVATE_WINDOWS.test(t) || SECRET_WORDS.test(t.replace(POSTAL, ' ')) ? 'N02' : null
}

const PASSWORD_PROGRAMS = new Set(['keepass', 'keepassxc', '1password', 'bitwarden', 'lastpass', 'dashlane', 'keeper'])
const COMMAND_PROGRAMS = new Set([
  'cmd', 'powershell', 'powershell_ise', 'pwsh', 'windowsterminal', 'wt', 'conhost', 'openconsole', 'bash', 'wsl', 'wscript',
  'cscript', 'mshta', 'rundll32', 'msiexec', 'runas', 'schtasks', 'regedit', 'reg', 'python', 'node',
])
const CONTROL_PROGRAMS = new Set([
  'chrome', 'msedge', 'firefox', 'brave', 'opera', 'vivaldi', 'iexplore', 'explorer', 'taskmgr', 'mmc', 'control', 'systemsettings',
  'mstsc', 'anydesk', 'teamviewer', 'rustdesk', 'vncviewer', 'forgehelper', 'forge helper',
])

export type ProgramDecision = { ok: true } | { ok: false; id: RefusalId | 'not-listed' }

/** Windows programs: only names on the firm's allowed list, and never these, even if someone lists them by mistake. */
export function programDecision(processName: string, elevated: boolean, allowed: readonly string[]): ProgramDecision {
  const clean = (s: string) => s.trim().replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase()
  const name = clean(processName)
  if (PASSWORD_PROGRAMS.has(name)) return { ok: false, id: 'N04' }
  if (COMMAND_PROGRAMS.has(name)) return { ok: false, id: 'N08' }
  if (CONTROL_PROGRAMS.has(name)) return { ok: false, id: 'N06' }
  if (elevated) return { ok: false, id: 'N05' }
  return name !== '' && allowed.some((a) => clean(a) === name) ? { ok: true } : { ok: false, id: 'not-listed' }
}

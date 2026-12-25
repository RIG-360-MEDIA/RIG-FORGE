/**
 * Files with keys and passwords stay closed on the person's PC, also in a folder they ticked: a coworker never reads,
 * lists, finds, copies, moves or writes them. The helper on the PC has the same rules (Folders.Closed in Guard.cs, and a test
 * holds the two together). They are asked here as well, so a helper that was not updated cannot be led to such a file.
 */
import { NotDoneError } from './tools'

export const KEPT_CLOSED = 'kept-closed'
/** `every`: each name in a path. `ending` and `named`: the file itself. `place`: where a browser keeps a profile. */
export const CLOSED = {
  every: String.raw`^(\..*|appdata|id_(rsa|dsa|ecdsa|ed25519)(_sk)?([^a-z0-9].*)?)$`,
  ending: String.raw`\.(pem|key|pfx|p12|p8|pkcs12|kdbx?|ppk|jks|keystore|ovpn|psafe3|env)([._ -]?(bak|old|orig|save|copy|backup|txt|tmp|[0-9]+))*$`,
  named: String.raw`^(login data( for account)?(-journal)?|logins\.json|key[34]\.db|(cookies|signons|formhistory)\.sqlite|client_secret.*\.json|service[_-]?account.*\.json|(.*[_-])?(credentials?|secrets?|accesskeys|rootkey)\.(json|ya?ml|xml|ini|txt|csv|toml|cfg|conf|properties|db)|(passwords?|.*[ _-]passwords|\u092A\u093E\u0938\u0935\u0930\u094D\u0921)\.(txt|csv|tsv|xlsx?|docx?|json|md|rtf|ods|odt))$`,
  place: String.raw`\\(user data\\(default|guest profile|system profile|profile [0-9]+)|firefox\\profiles)(\\|$)`,
} as const
const [every, ending, named, place] = [CLOSED.every, CLOSED.ending, CLOSED.named, CLOSED.place].map((r) => new RegExp(r, 'i')) as [RegExp, RegExp, RegExp, RegExp]

/** `folder`: the path is a folder, so its last name is no file name. */
export function isClosed(path: string, folder = false): boolean {
  // Windows takes both kinds of stroke, and drops dots and spaces at the end of a name.
  const names = path.replaceAll('/', '\\').split('\\').map((n) => n.replace(/[. ]+$/, ''))
  const last = folder ? '' : names.at(-1)!
  return names.some((n) => every.test(n)) || ending.test(last) || named.test(last) || place.test(names.join('\\'))
}

const FILES = new Set(['path', 'paths', 'from', 'to', 'file'])
const isRow = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
/** Every path in a command for the PC, however deep it stands. */
function anyClosed(v: unknown, key: string): boolean {
  if (typeof v === 'string') return key === 'folder' ? isClosed(v, true) : key === 'text' ? /^\s*"?[a-z]:[\\/]/i.test(v) && isClosed(v.trim().replaceAll('"', '')) : FILES.has(key) && isClosed(v)
  if (Array.isArray(v)) return v.some((x) => anyClosed(x, key))
  return isRow(v) && Object.entries(v).some(([k, x]) => anyClosed(x, k))
}
/** Asked before a command goes out. What is typed counts when it is a path: it may be meant for a "Save as" window. */
export function mustBeOpen(args: unknown): void {
  if (anyClosed(args, '')) throw new NotDoneError(KEPT_CLOSED)
}

const LISTS: readonly string[] = ['pc.list', 'pc.search', 'pc.inside', 'pc.kept']
const openRow = (r: unknown): boolean => !(isRow(r) && typeof r.path === 'string' && isClosed(r.path))
/** What a list from the PC may show. Not one word of a closed file goes further, nor that it is there. */
export function onlyOpen(what: string, result: unknown): unknown {
  if (!LISTS.includes(what) || !isRow(result)) return result
  const { files, folders, copies } = result
  return {
    ...result,
    ...(Array.isArray(files) ? { files: files.filter(openRow) } : {}), ...(Array.isArray(copies) ? { copies: copies.filter(openRow) } : {}),
    ...(Array.isArray(folders) ? { folders: folders.filter((f) => !(typeof f === 'string' && isClosed(f, true))) } : {}),
  }
}

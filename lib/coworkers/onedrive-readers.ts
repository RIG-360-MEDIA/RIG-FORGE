/**
 * Who else can read what lies in a folder of OneDrive or SharePoint, for the card. Writing where a guest, or anybody who
 * has a link, can read is a send. What Microsoft does not show counts as "outside", never as "nobody".
 * learn.microsoft.com/graph/api/driveitem-list-permissions: somebody who does not own the item is only shown their own right.
 * learn.microsoft.com/graph/api/resources/permission: links, invitations and people stand side by side; inherited ones too.
 */
import { records, text, within } from './graph'
import { noHidden } from './letters'

export interface Readers { outside: boolean; /** One line for the card. Null: only the person. */ says: string | null }
type Raw = Record<string, unknown>
const MOST = 8

/** Guests carry this in their sign-in name; "c:0(.s|true" is everybody, also from outside. */
const GUEST = /#ext#|urn(?::|%3a)spo(?::|%3a)(?:guest|anon)/i
const EVERYBODY = /^c:0\(\.s\|true$/i
const domainOf = (address: string): string => address.toLowerCase().split('@')[1] ?? ''

interface Someone { name: string; address: string; outside: boolean }
function peopleIn(set: Raw, own: string): Someone[] {
  return ['user', 'group', 'siteUser', 'siteGroup'].flatMap((k) => {
    const [i, person] = [within(set[k]), k === 'user' || k === 'siteUser']
    const login = text(i.loginName)
    const address = (text(i.email) || (person ? login.split('|').at(-1)! : '')).toLowerCase()
    const name = noHidden(text(i.displayName) || address).replace(/\s+/g, ' ').trim().slice(0, 60)
    if (!name && !address && !login) return []
    const elsewhere = person && address.includes('@') && domainOf(address) !== domainOf(own)
    return [{ name: name || 'someone without a name', address, outside: GUEST.test(`${login} ${address}`) || EVERYBODY.test(login) || elsewhere }]
  })
}

export const UNKNOWN: Readers = { outside: true, says: 'Others may be able to read this. Microsoft does not say who.' }
const linkOf = (r: Raw): string | null => {
  if (r.link === undefined || r.link === null) return null
  const scope = text(within(r.link).scope)
  if (scope === 'users' || scope === 'existingAccess') return null
  return scope === 'organization' ? 'everybody in the company who has the link' : 'anybody who has the link'
}

/** `shared`: Microsoft's own mark on the item. `library`: it lies in SharePoint, where others are always at home. */
export function readersOf(rights: readonly Raw[], at: { account: string | null; shared: boolean; library: boolean; more: boolean }): Readers {
  const own = (at.account ?? '').toLowerCase()
  const names = new Map<string, boolean>()
  let [mine, owner] = [false, false]
  for (const r of rights) {
    // The older fields say the same with less in it, so they only count when the newer ones are missing.
    const newer = [...(r.grantedToV2 ? [within(r.grantedToV2)] : []), ...records(r.grantedToIdentitiesV2)]
    const invited = text(within(r.invitation).email)
    for (const set of [...(newer.length > 0 ? newer : [within(r.grantedTo), ...records(r.grantedToIdentities)]), ...(invited ? [{ user: { email: invited } }] : [])]) {
      const people = peopleIn(set, own)
      if (own && people.some((p) => p.address === own)) { mine = true; owner ||= Array.isArray(r.roles) && r.roles.includes('owner'); continue }
      for (const p of people) names.set(p.name, (names.get(p.name) ?? false) || p.outside)
    }
  }
  const links = [...new Set(rights.map(linkOf).filter((l) => l !== null))]
  const all = [...links, ...names.keys()]
  // Whoever does not own it is shown only a part, so a guest may read along unseen.
  const unseen = at.more || (!owner && (at.shared || mine))
  if (all.length === 0) return unseen || at.library ? UNKNOWN : { outside: false, says: null }
  const outside = links.length > 0 || unseen || [...names.values()].some(Boolean)
  const who = `${all.slice(0, MOST).join(', ')}${all.length > MOST ? ` and ${all.length - MOST} more` : ''}`
  return { outside, says: `${outside ? 'People outside your company may read this' : 'Others can read this'}: ${who}.${owner ? '' : ' Microsoft may not show everybody.'}` }
}

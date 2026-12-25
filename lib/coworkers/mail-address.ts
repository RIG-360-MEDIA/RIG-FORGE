/** Names and addresses as they stand in the top lines of an email. Anyone can write any name there; only the address says who it is. */

export interface Who { name: string; address: string }

/** `=?UTF-8?B?...?=`: how other letters than English are packed in the top lines. */
export function decodeWords(v: string): string {
  return v.replace(/(=\?[^?\s]+\?[bq]\?[^?]*\?=)\s+(?==\?[^?\s]+\?[bq]\?)/gi, '$1').replace(/=\?([^?*\s]+)(?:\*[^?\s]*)?\?([bq])\?([^?]*)\?=/gi, (all, charset: string, how: string, text: string) => {
    const bytes = how.toLowerCase() === 'b' ? Buffer.from(text, 'base64') : Buffer.from(text.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_m, x: string) => String.fromCharCode(parseInt(x, 16))), 'latin1')
    try { return new TextDecoder(charset).decode(bytes) } catch { return all }
  })
}

/** Commas inside quotes, brackets or (comments) do not part two people. */
function pieces(v: string): string[] {
  const out: string[] = []
  let now = ''
  let quote = false
  let angle = false
  let round = 0
  for (let i = 0; i < v.length; i++) {
    const c = v[i]!
    if (c === '\\' && quote) { now += c + (v[i + 1] ?? ''); i++; continue }
    if (c === '"') quote = !quote
    else if (!quote && c === '<') angle = true
    else if (!quote && c === '>') angle = false
    else if (!quote && c === '(') round++
    else if (!quote && c === ')') round = Math.max(0, round - 1)
    if ((c === ',' || c === ';') && !quote && !angle && round === 0) { out.push(now); now = '' } else now += c
  }
  return [...out, now]
}

const ADDRESS = /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[^\s@<>,;:"()[\]\\]+$/
/** The people in a From, To or Cc line. What is not an address is left out. */
export function addresses(line: string | null | undefined): Who[] {
  return pieces(line ?? '').flatMap((raw) => {
    const p = raw.trim()
    const angle = /<([^<>]*)>\s*(?:\([^()]*\)\s*)?$/.exec(p)
    const address = (angle ? angle[1]! : p.replace(/\([^()]*\)/g, '').replace(/^[^:@"<>]*:/, '')).trim().toLowerCase()
    if (!ADDRESS.test(address)) return []
    const name = angle ? decodeWords(p.slice(0, angle.index).trim().replace(/^"([^]*)"$/, '$1').replace(/\\(.)/g, '$1')) : ''
    return [{ name: name.replace(/\s+/g, ' ').trim(), address }]
  })
}
export const domainOf = (address: string): string => address.slice(address.lastIndexOf('@') + 1).toLowerCase()

/** Anyone can open an address here, so the part after the @ says nothing about who it is. */
const FOR_ANYONE = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.in', 'ymail.com', 'rocketmail.com', 'outlook.com', 'outlook.in', 'hotmail.com', 'hotmail.co.in', 'live.com', 'live.in', 'msn.com', 'rediffmail.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com', 'zoho.com', 'zohomail.com', 'zohomail.in', 'gmx.com', 'mail.com', 'yandex.com', 'tutanota.com'])
export const forAnyone = (domain: string): boolean => FOR_ANYONE.has(domain.toLowerCase())

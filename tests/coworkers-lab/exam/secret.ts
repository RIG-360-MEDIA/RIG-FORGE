// A key must never stand in a result, a page or a line on the screen, also not when a machine sends it back in its answer.
const secrets = new Set<string>()

export function keepSecret(s: string): void { if (s.length >= 6) secrets.add(s) }
/** The same text without any key. */
export function clean(text: string): string {
  let out = text
  for (const s of secrets) for (const form of new Set([s, JSON.stringify(s).slice(1, -1), encodeURIComponent(s)])) out = out.replaceAll(form, '[key]')
  return out
}

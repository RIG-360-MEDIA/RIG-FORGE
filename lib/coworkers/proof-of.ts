/**
 * The number or the address a connected tool gave when it took something. Only where the answer names it as such; words are
 * never searched for something that looks like one, and nothing the tool says about itself gets in.
 */
const NUMBERS = ['number', 'reference', 'ref', 'order_number', 'order_id', 'ticket_number', 'ticket_id', 'message_id', 'invoice_number', 'id']
const ADDRESSES = ['html_url', 'permalink', 'permalink_url', 'web_url', 'link', 'url']
/** Where services put the thing itself inside their answer. */
const INSIDE = ['data', 'result', 'item']

const plain = (k: string): string => k.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()
const pick = <T>(o: Record<string, unknown>, names: readonly string[], fit: (v: unknown) => T | null): T | null => {
  const all = Object.entries(o).map(([k, v]) => [plain(k), v] as const)
  for (const n of names) for (const [k, v] of all) { const got = k === n ? fit(v) : null; if (got !== null) return got }
  return null
}
/** One word with a digit in it. A sentence is no number. */
const number = (v: unknown): string | null => { const s = typeof v === 'number' && Number.isFinite(v) ? String(v) : typeof v === 'string' ? v : ''; return /^[\p{L}\p{N}#][\p{L}\p{M}\p{N}._:/#-]{0,59}$/u.test(s) && /\p{N}/u.test(s) && !s.includes('//') ? s : null }
/** Without what stands behind "?": it may open something to whoever has it. */
function address(v: unknown): string | null {
  if (typeof v !== 'string' || !URL.canParse(v)) return null
  const u = new URL(v)
  const s = `${u.origin}${u.pathname}`
  return u.protocol === 'https:' && u.username === '' && u.password === '' && s.length <= 100 ? s : null
}

export function proofOf(name: string, answer: string): string | undefined {
  let v: unknown
  try { v = JSON.parse(answer) } catch { return undefined }
  const top = isPlain(v) ? v : null
  const inner = top && INSIDE.map((k) => top[k]).find(isPlain)
  for (const o of [top, inner]) {
    if (!o) continue
    const [n, at] = [pick(o, NUMBERS, number), pick(o, ADDRESSES, address)]
    if (n || at) return `${name} gave ${[n && `the number ${n}`, at && `the address ${at}`].filter(Boolean).join(' and ')}`
  }
  return undefined
}
const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

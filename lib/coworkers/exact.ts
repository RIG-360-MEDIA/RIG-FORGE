/** Adding and multiplying money without the small losses of computer numbers: 0.1 + 0.2 is 0.3 here, over any number of rows. */
interface Exact { n: bigint; /** Digits after the point. */ d: number }
const TEN = BigInt(10)

function exact(x: number): Exact {
  const s = Math.abs(x) >= 1e21 || (x !== 0 && Math.abs(x) < 1e-6) ? x.toFixed(20) : String(x)
  const [whole, part = ''] = s.split('.') as [string, string?]
  return { n: BigInt(whole + part), d: part.length }
}
const same = (a: Exact, d: number): bigint => a.n * TEN ** BigInt(d - a.d)
const back = (e: Exact): number => { const s = String(e.n < BigInt(0) ? -e.n : e.n).padStart(e.d + 1, '0'); return Number(`${e.n < BigInt(0) ? '-' : ''}${s.slice(0, s.length - e.d)}${e.d > 0 ? `.${s.slice(-e.d)}` : ''}`) }

export function exactSum(all: readonly number[]): number {
  const parts = all.filter(Number.isFinite).map(exact)
  const d = parts.reduce((m, p) => Math.max(m, p.d), 0)
  return back({ n: parts.reduce((s, p) => s + same(p, d), BigInt(0)), d })
}
export const exactTimes = (a: number, b: number): number => { const [x, y] = [exact(a), exact(b)]; return back({ n: x.n * y.n, d: x.d + y.d }) }
export const exactLess = (a: number, b: number): number => exactSum([a, -b])
/** Half a paisa goes up, also where the computer number is a hair below it. */
export function rounded(x: number, places: number): number {
  // So large that there is nothing behind the point.
  if (Math.abs(x) >= 1e15) return x
  const [n, e = '0'] = String(Math.abs(x)).split('e') as [string, string?]
  const up = Math.round(Number(`${n}e${Number(e) + places}`))
  const r = Number(`${up}e-${places}`)
  return x < 0 && r !== 0 ? -r : r
}

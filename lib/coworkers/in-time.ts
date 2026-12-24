/** Waits for something at most so long. What it waited for may still go on, but nobody hangs on it. */
export async function inTime<X>(p: Promise<X>, ms: number, why = 'too slow'): Promise<X> {
  let t: ReturnType<typeof setTimeout> | undefined
  try { return await Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error(why)), Math.max(0, ms)) })]) } finally { clearTimeout(t) }
}

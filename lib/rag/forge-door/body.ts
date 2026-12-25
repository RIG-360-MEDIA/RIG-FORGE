/** A request body of at most `most` bytes; null when it is longer. Reading stops there: nothing longer is ever held. */
export async function readCapped(request: Request, most: number): Promise<Buffer | null> {
  if (Number(request.headers.get('content-length') ?? 0) > most) return null
  const reader = request.body?.getReader()
  if (!reader) return Buffer.alloc(0)
  const pieces: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(pieces)
    total += value.byteLength
    if (total > most) {
      await reader.cancel().catch(() => {})
      return null
    }
    pieces.push(value)
  }
}

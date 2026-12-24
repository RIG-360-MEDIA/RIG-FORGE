import { deflateSync } from 'node:zlib'

const sumOf = (b: Buffer): number => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1 } return ~c >>> 0 }
/** A small drawing: walls on white, 640 by 420. */
export function drawing(): Buffer {
  const [w, h] = [640, 420]
  const rows = Array.from({ length: h }, (_y, y) => Buffer.from([0, ...Array.from({ length: w }, (_x, x) => ([60, 580].some((v) => Math.abs(x - v) < 5) && y > 50 && y < 370) || ([55, 365, 210].some((v) => Math.abs(y - v) < 5) && x > 55 && x < 585) ? 40 : 250)]))
  const part = (kind: string, data: Buffer): Buffer => { const body = Buffer.concat([Buffer.from(kind), data]); const n = Buffer.alloc(4); n.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(sumOf(body)); return Buffer.concat([n, body, c]) }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(Buffer.concat(rows))), part('IEND', Buffer.alloc(0))])
}

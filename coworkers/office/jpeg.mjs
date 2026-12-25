/** A small writer of JPEG files (the plain kind, no colour thrown away by halves), for pages and photos that were put together here. */
const ZIG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63]
// The tables that stand in the standard itself (T.81, annex K).
const LIGHT = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99]
const COLOUR = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, ...Array(32).fill(99)]
const DC = { counts: [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], values: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }
const AC = {
  counts: [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125],
  values: [...Buffer.from('0102030004110512213141061351610722711432' + '8191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa', 'hex')],
}
function codesOf({ counts, values }) {
  const code = new Uint16Array(256)
  const size = new Uint8Array(256)
  let c = 0
  let k = 0
  for (let n = 0; n < 16; n++) { for (let i = 0; i < counts[n]; i++) { code[values[k]] = c++; size[values[k]] = n + 1; k++ } c <<= 1 }
  return { code, size }
}
const COS = Float32Array.from({ length: 64 }, (_, i) => { const [u, x] = [i >> 3, i & 7]; return Math.cos(((2 * x + 1) * u * Math.PI) / 16) * (u === 0 ? Math.SQRT1_2 : 1) * 0.5 })

/** `rgb`: three bytes for each point, row by row. A picture without colour is written without colour. */
export function writeJpeg({ width, height, rgb }, quality = 82) {
  const scale = quality < 50 ? 5000 / quality : 200 - quality * 2
  const quant = (t) => t.map((q) => Math.min(255, Math.max(1, Math.floor((q * scale + 50) / 100))))
  let grey = true
  for (let i = 0; i < rgb.length && grey; i += 3) if (Math.abs(rgb[i] - rgb[i + 1]) > 6 || Math.abs(rgb[i] - rgb[i + 2]) > 6) grey = false
  const tables = grey ? [quant(LIGHT)] : [quant(LIGHT), quant(COLOUR)]
  const parts = grey ? 1 : 3
  let out = Buffer.alloc(Math.max(4096, Math.floor((width * height * parts) / 6)))
  let at = 0
  const room = (n) => { if (at + n > out.length) { const more = Buffer.alloc(out.length * 2 + n); out.copy(more, 0, 0, at); out = more } }
  const byte = (...bs) => { room(bs.length); for (const b of bs) out[at++] = b }
  const word = (n) => byte(n >> 8, n & 255)
  byte(0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0)
  tables.forEach((t, n) => { byte(0xff, 0xdb, 0, 67, n); byte(...ZIG.map((z) => t[z])) })
  byte(0xff, 0xc0); word(8 + parts * 3); byte(8); word(height); word(width); byte(parts)
  for (let p = 0; p < parts; p++) byte(p + 1, 0x11, p === 0 ? 0 : 1)
  for (const [n, t] of [[0x00, DC], [0x10, AC]]) { byte(0xff, 0xc4); word(19 + t.values.length); byte(n, ...t.counts, ...t.values) }
  byte(0xff, 0xda); word(6 + parts * 2); byte(parts)
  for (let p = 0; p < parts; p++) byte(p + 1, 0)
  byte(0, 63, 0)

  const dc = codesOf(DC)
  const ac = codesOf(AC)
  let hold = 0
  let held = 0
  const bits = (value, n) => {
    hold = (hold << n) | (value & ((1 << n) - 1))
    held += n
    while (held >= 8) { const b = (hold >> (held - 8)) & 255; room(2); out[at++] = b; if (b === 255) out[at++] = 0; held -= 8 }
    hold &= (1 << held) - 1
  }
  const number = (v) => { let n = 0; for (let a = Math.abs(v); a > 0; a >>= 1) n++; return n }
  const block = new Float32Array(64)
  const half = new Float32Array(64)
  const flat = new Int32Array(64)
  const last = [0, 0, 0]
  const send = (p, table) => {
    for (let y = 0; y < 8; y++) for (let u = 0; u < 8; u++) { let s = 0; for (let x = 0; x < 8; x++) s += block[y * 8 + x] * COS[u * 8 + x]; half[y * 8 + u] = s }
    for (let z = 0; z < 64; z++) { const [v, u] = [ZIG[z] >> 3, ZIG[z] & 7]; let s = 0; for (let y = 0; y < 8; y++) s += half[y * 8 + u] * COS[v * 8 + y]; flat[z] = Math.round(s / table[ZIG[z]]) }
    const step = flat[0] - last[p]
    last[p] = flat[0]
    const n = number(step)
    bits(dc.code[n], dc.size[n])
    if (n > 0) bits(step < 0 ? step - 1 : step, n)
    let none = 0
    for (let z = 1; z < 64; z++) {
      if (flat[z] === 0) { none++; continue }
      for (; none > 15; none -= 16) bits(ac.code[0xf0], ac.size[0xf0])
      const k = number(flat[z])
      bits(ac.code[(none << 4) | k], ac.size[(none << 4) | k])
      bits(flat[z] < 0 ? flat[z] - 1 : flat[z], k)
      none = 0
    }
    if (none > 0) bits(ac.code[0], ac.size[0])
  }
  for (let by = 0; by < height; by += 8) for (let bx = 0; bx < width; bx += 8) for (let p = 0; p < parts; p++) {
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const i = (Math.min(height - 1, by + y) * width + Math.min(width - 1, bx + x)) * 3
      const [r, g, b] = [rgb[i], rgb[i + 1], rgb[i + 2]]
      block[y * 8 + x] = p === 0 ? 0.299 * r + 0.587 * g + 0.114 * b - 128 : p === 1 ? -0.168736 * r - 0.331264 * g + 0.5 * b : 0.5 * r - 0.418688 * g - 0.081312 * b
    }
    send(p, tables[p === 0 ? 0 : 1])
  }
  if (held > 0) bits(127, 8 - held)
  byte(0xff, 0xd9)
  return new Uint8Array(out.subarray(0, at))
}

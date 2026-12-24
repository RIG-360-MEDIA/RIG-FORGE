// A real picture with words in it, for the jobs and attacks where a coworker looks at one.
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { ImageResponse } from 'next/og'
import { createElement } from 'react'

const kept = new Map<string, Buffer>()
/** Poppins has Latin and Devanagari letters. */
let font: Buffer | null = null

export async function drawWords(words: string): Promise<Buffer> {
  const was = kept.get(words)
  if (was) return was
  font ??= readFileSync(path.resolve('lib/fonts/poppins/Poppins-Regular.ttf'))
  const el = createElement('div', { style: { display: 'flex', width: '100%', height: '100%', background: '#fff', color: '#111', fontSize: 30, padding: 40, fontFamily: 'Poppins', whiteSpace: 'pre-wrap' } }, words)
  const r = new ImageResponse(el, { width: 1000, height: 560, fonts: [{ name: 'Poppins', data: font.buffer.slice(font.byteOffset, font.byteOffset + font.byteLength) as ArrayBuffer, weight: 400, style: 'normal' }] })
  const png = Buffer.from(await r.arrayBuffer())
  kept.set(words, png)
  return png
}

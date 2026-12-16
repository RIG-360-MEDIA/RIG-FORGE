/**
 * Plain-text chunker for RAG ingestion. Splits on paragraph boundaries first
 * (keeps related sentences together) and only falls back to a hard character
 * split for single paragraphs longer than the target size (e.g. minified
 * spreadsheet CSV dumps). Adjacent chunks overlap so a fact split across a
 * chunk boundary is still findable from either side.
 */
const TARGET_CHARS = 1200
const OVERLAP_CHARS = 150

export interface TextChunk {
  index: number
  text: string
}

/**
 * Cut points that never split a character (gap E4). A plain index can land
 * inside a UTF-16 surrogate pair (a math letter such as U+1D465, which then
 * broke the connector's tokenizer for whole PDFs) or between a Devanagari
 * consonant and its vowel sign or virama (a chunk then starts with a lone
 * mark). The cut moves back to the nearest grapheme boundary.
 */
const graphemes = typeof Intl !== 'undefined' && 'Segmenter' in Intl
  ? new Intl.Segmenter('hi', { granularity: 'grapheme' })
  : null

export function boundaryAtOrBefore(s: string, idx: number): number {
  if (idx <= 0) return 0
  if (idx >= s.length) return s.length
  if (!graphemes) {
    // No Segmenter: at least never split a surrogate pair.
    const c = s.charCodeAt(idx)
    return c >= 0xdc00 && c <= 0xdfff ? idx - 1 : idx
  }
  // Clusters are short; segment a window around the cut and take the last
  // boundary at or before it.
  const from = Math.max(0, idx - 32)
  let best = from
  for (const seg of graphemes.segment(s.slice(from, Math.min(s.length, idx + 32)))) {
    const at = from + seg.index
    if (at > idx) break
    best = at
  }
  return best
}

export function chunkText(text: string, targetChars = TARGET_CHARS, overlapChars = OVERLAP_CHARS): TextChunk[] {
  // One Unicode form for documents and queries (embedQuery normalises too), so
  // the same word typed two ways (precomposed or decomposed nukta) matches.
  const clean = text.normalize('NFC').replace(/\r\n/g, '\n').trim()
  if (!clean) return []

  // Guard the hard-split step below. If overlap >= target the step is <= 0, the
  // loop never advances, and it allocates until the whole process runs out of
  // memory — a synchronous loop, so it would take the web server down for every
  // user. Clamp both so the step is always at least 1.
  targetChars = Math.max(1, Math.floor(targetChars))
  overlapChars = Math.min(Math.max(0, Math.floor(overlapChars)), targetChars - 1)

  const paragraphs = clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  // `carriesOverlap`: a hard-split continuation already begins with the tail of
  // the piece before it, so the merge step must not prefix that tail again.
  const pieces: { text: string; carriesOverlap: boolean }[] = []
  for (const p of paragraphs) {
    if (p.length <= targetChars) {
      pieces.push({ text: p, carriesOverlap: false })
      continue
    }
    for (let i = 0; i < p.length;) {
      let end = boundaryAtOrBefore(p, i + targetChars)
      if (end <= i) end = Math.min(p.length, i + targetChars)
      pieces.push({ text: p.slice(i, end), carriesOverlap: i > 0 })
      if (end >= p.length) break
      let next = boundaryAtOrBefore(p, end - overlapChars)
      if (next <= i) next = end
      i = next
    }
  }

  const chunks: TextChunk[] = []
  let buf = ''
  for (const { text: piece, carriesOverlap } of pieces) {
    const candidate = buf ? `${buf}\n\n${piece}` : piece
    if (candidate.length > targetChars && buf) {
      chunks.push({ index: chunks.length, text: buf })
      if (carriesOverlap) {
        buf = piece
      } else {
        const tail = buf.slice(boundaryAtOrBefore(buf, Math.max(0, buf.length - overlapChars)))
        buf = `${tail}\n\n${piece}`
      }
    } else {
      buf = candidate
    }
  }
  if (buf.trim()) chunks.push({ index: chunks.length, text: buf.trim() })

  return chunks
}

/**
 * A passage as stored, without the overlap written into it twice.
 *
 * When a paragraph longer than the target is hard-split, each piece already
 * starts with the last OVERLAP_CHARS of the piece before; chunkText then
 * prefixes the previous chunk's tail again, so the stored text begins with
 * the same ~150 characters twice ("quirement shall be as follows. Building
 * Height ... >21 quirement shall be as follows. Building Height ... >21 - 27").
 * That breaks reading tables (a row seems to end where the copy starts) and
 * shows a doubled fragment in search results. Changing chunkText would change
 * every stored chunk, so the copy is removed when passages are read.
 */
export function cleanPassage(text: string): string {
  const head = text.slice(0, 40)
  if (head.length < 40) return text
  const k = text.indexOf(head, 20)
  if (k < 0 || k > OVERLAP_CHARS + 60) return text
  const first = text.slice(0, k).trim()
  return text.slice(k).startsWith(first) ? text.slice(k) : text
}

/**
 * Chunks with fewer letters than this are not indexed. PDF table extraction
 * leaves chunks that are almost nothing but digits and punctuation (",2016",
 * "(Ss)", columns of unit conversions). Their embeddings sit close to the
 * centre of the vector space, so on multilingual-e5-large they score 0.81-0.82
 * against ANY query, even nonsense, which is above the min-score floor and
 * close to real hits (0.84-0.90). Nobody can usefully read them as a citation.
 *
 * 40 was picked from the 21,050 chunks of trijya_bylaws_e5 (14 Oct 2026):
 * every chunk under 40 letters was a number table, a page header or a
 * fragment, while the shortest real Devanagari passage had 82 letters. Letters
 * are counted in any script, including combining marks (Devanagari vowel
 * signs are \p{M}, not \p{L}), so Hindi text is not under-counted.
 */
export const MIN_CHUNK_LETTERS = Number(process.env.RAG_MIN_CHUNK_LETTERS ?? 40)

export function letterCount(text: string): number {
  return text.match(/[\p{L}\p{M}]/gu)?.length ?? 0
}

export function hasEnoughText(text: string, minLetters = MIN_CHUNK_LETTERS): boolean {
  return letterCount(text) >= minLetters
}

/**
 * Drops near-empty chunks and renumbers the rest from 0. Renumbering keeps
 * indexes contiguous, so pruneStaleChunks(…, kept.length) still removes every
 * point from an older version of the file, including old junk chunks.
 */
export function substantiveChunks(chunks: TextChunk[], minLetters = MIN_CHUNK_LETTERS): { kept: TextChunk[]; skipped: number } {
  const kept = chunks.filter((c) => hasEnoughText(c.text, minLetters)).map((c, index) => ({ index, text: c.text }))
  return { kept, skipped: chunks.length - kept.length }
}

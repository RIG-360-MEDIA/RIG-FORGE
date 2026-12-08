/**
 * The last step of the provider fallback (gap F14): when no language model
 * answers (every provider's breaker is open, or every provider failed), a
 * document question still gets the passages it would have been answered from,
 * quoted exactly, each numbered [n] so the usual citation footer and source
 * links work. No synthesis: nothing here is written by a model, so it cannot
 * state a figure the documents do not print.
 */
import type { RagPassage, RagRetrieval } from './answer'

/** How many passages to quote, and how much of each. */
const MAX_PASSAGES = 4
const MAX_QUOTE_CHARS = 600

function quoteOf(p: Pick<RagPassage, 'text' | 'matchedRow' | 'values'>): string {
  // The matched table row is the most specific evidence; else the passage start.
  const raw = (p.matchedRow?.trim() || p.values?.trim() || p.text.trim()).replace(/\r/g, '')
  const cut = raw.length > MAX_QUOTE_CHARS ? raw.slice(0, MAX_QUOTE_CHARS).replace(/\s+\S*$/, '') + ' …' : raw
  return cut
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => `> ${l}`)
    .join('\n')
}

/**
 * Markdown for a retrieval-only answer: a plain note that no answer could be
 * written, then the top passages as numbered quotes with their document.
 * Hindi note when the question is in Devanagari.
 */
export function retrievalOnlyAnswer(r: Pick<RagRetrieval, 'passages' | 'source' | 'allMatched' | 'requirement'>, question = ''): string {
  const passages = r.passages.slice(0, MAX_PASSAGES)
  const hindi = /\p{Script=Devanagari}/u.test(question)
  if (passages.length === 0) {
    return hindi
      ? 'अभी उत्तर नहीं लिखा जा सका, और कोई मिलता-जुलता अंश नहीं मिला। कुछ देर बाद फिर से पूछें।'
      : 'An answer could not be written just now, and no matching passage was found. Please try again in a few minutes.'
  }
  const note = hindi
    ? 'अभी उत्तर लिखने वाली सेवा उपलब्ध नहीं है, इसलिए नीचे वे अंश जस के तस दिए हैं जिनसे उत्तर लिखा जाता। किसी आँकड़े पर भरोसा करने से पहले स्रोत खोलकर देख लें।'
    : 'The answer writer is unavailable right now, so here are the passages the answer would be written from, quoted exactly. Open the source to check a figure before relying on it.'
  const partial = !r.allMatched && r.requirement
    ? (hindi ? `\n\nध्यान दें: कोई भी अंश "${r.requirement}" पूरी तरह से नहीं दिखाता; ये केवल सबसे नज़दीकी हैं।` : `\n\nNote: no passage covers ${r.requirement} completely; these are only the closest.`)
    : ''
  const blocks = passages.map((p, i) => {
    const where = [p.fileName, p.section].filter(Boolean).join(', ')
    return `[${i + 1}] **${where.replace(/[*_`[\]]/g, '')}**\n${quoteOf(p)}`
  })
  return `${note}${partial}\n\n${blocks.join('\n\n')}`
}

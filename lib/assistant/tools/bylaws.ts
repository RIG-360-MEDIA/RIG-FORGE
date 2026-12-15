/**
 * Forgie bylaws tool — searches the separate Trijya bylaws RAG index (own
 * Qdrant collection, own ingestion pipeline — see lib/rag/index-bylaws-file.ts
 * and app/api/nas/bylaws/reindex). Kept independent from nas_semantic_search
 * so bylaws answers are never diluted by unrelated drawings/specs/misc files.
 */
import { wrapUntrusted } from '@/lib/security/untrusted'
import { tool, type ToolSet } from 'ai'
import { z } from 'zod'

import { isNasEnabled } from '@/lib/nas/client'
import { getOrgId } from '@/lib/tenant-context'
import { isBylawsIndexingEnabled } from '@/lib/rag/index-bylaws-file'
import { embedQuery } from '@/lib/rag/embeddings'
import { SearchIndexUnavailableError, searchChunksConstrained, BYLAWS_COLLECTION } from '@/lib/rag/qdrant'
import { describeConstraints, isConstrained } from '@/lib/rag/query-match'
import { primeFlagOverrides } from '@/lib/config/runtime-flags'
import { retrieve } from '@/lib/rag/answer'
import { retrievalV2Enabled } from '@/lib/rag/v2/settings'

export function buildBylawsTools(): ToolSet {
  return {
    bylaws_search: tool({
      description:
        'Search Trijya\'s bylaws and building codes (local bylaws, NBC, Hindi government orders) by meaning, e.g. "setback for a 200 sq m residential plot" or "FAR for a 2000 sq m plot". Pass the user\'s whole question, including any plot area. Every passage returned mentions each regulation topic in the question and, when a plot area is given, covers that area, in a table for the use named (residential, commercial, hospital, ...); `matchedRow` is the table row that applies, `section` its clause and `values` the row read against its column labels. Separate from general NAS file search.',
      inputSchema: z.object({
        query: z.string().describe('A question or phrase describing the bylaw topic, e.g. "maximum building height in residential zones".'),
        // Gap A11: bounded; a model asking for 10,000 passages gets 12.
        limit: z.number().int().min(1).max(12).optional().describe('Max passages to return (default 6, at most 12).'),
      }),
      execute: async ({ query, limit }) => {
        if (!isNasEnabled()) return { error: 'Bylaws search is not available' }
        if (!isBylawsIndexingEnabled()) return { error: 'Bylaws search is not configured for this deployment.' }
        try {
          // B1 (S1.06): with RAG_RETRIEVAL_V2 on, search through retrieval v2 exactly as the
          // Bylaws answer path does (retrieve(); kill-switch override > env > config/flags.json,
          // overrides read first). Off: today's v1 search below, unchanged.
          await primeFlagOverrides()
          if (retrievalV2Enabled()) {
            const r = await retrieve('bylaws', query, limit ?? 6)
            if (r.passages.length === 0) {
              return { query, matches: [], hint: r.languageNotice ? `${r.languageNotice} Tell the user exactly this.` : 'No bylaws passage matched this question. Say so; do not answer from general knowledge.' }
            }
            return {
              query,
              ...(r.requirement && {
                note: r.allMatched
                  ? `Every passage below covers ${r.requirement}. Answer from the matchedRow and excerpt, and cite the document.`
                  : `No passage covers ${r.requirement} together. These are only the closest passages: say that the exact rule was not found, and do not infer a figure for that plot size.`,
              }),
              matches: r.passages.map((p) => ({
                server: p.server, path: p.path, fileName: p.fileName,
                score: Math.round(p.score * 1000) / 1000, matchType: 'hybrid' as const, excerpt: wrapUntrusted(p.text, p.fileName),
                ...(p.matchedRow ? { matchedRow: p.matchedRow } : {}),
                ...(p.section ? { section: p.section } : {}),
                ...(p.values ? { values: p.values } : {}),
              })),
            }
          }
          const vector = await embedQuery(query)
          const { hits, constraints, allMatched, languageNotice } = await searchChunksConstrained(getOrgId(), vector, query, limit ?? 6, BYLAWS_COLLECTION)
          if (hits.length === 0) {
            return { query, matches: [], hint: languageNotice ? `${languageNotice} Tell the user exactly this.` : 'No bylaws passage matched this question. Say so; do not answer from general knowledge.' }
          }
          const requirement = isConstrained(constraints) ? describeConstraints(constraints) : null
          return {
            query,
            ...(requirement && {
              note: allMatched
                ? `Every passage below covers ${requirement}. Answer from the matchedRow and excerpt, and cite the document.`
                : `No passage covers ${requirement} together. These are only the closest passages: say that the exact rule was not found, and do not infer a figure for that plot size.`,
            }),
            matches: hits.map((h) => ({
              server: h.server, path: h.path, fileName: h.fileName,
              score: Math.round(h.score * 1000) / 1000, matchType: h.matchType, excerpt: wrapUntrusted(h.text, h.fileName),
              ...('matchedRow' in h && h.matchedRow ? { matchedRow: h.matchedRow } : {}),
              ...('section' in h && h.section ? { section: h.section } : {}),
              ...('values' in h && h.values ? { values: h.values } : {}),
            })),
          }
        } catch (e) {
          // Gap A11: the detail goes to the log; the model and user get a plain message.
          console.error('[bylaws_search]', e instanceof Error ? e.message : e)
          return { error: e instanceof SearchIndexUnavailableError ? 'Bylaws search is unavailable right now.' : 'Bylaws search failed. Try again in a moment.' }
        }
      },
    }),
  }
}

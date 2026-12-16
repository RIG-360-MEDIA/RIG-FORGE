import { type NextRequest } from 'next/server'

import { getTokenFromCookies } from '@/lib/auth'
import { verifyActiveToken } from '@/lib/authz'
import { rateLimitResponse } from '@/lib/security/rate-limit-response'
import { errorResponse } from '@/lib/api-helpers'
import { isNasEnabled } from '@/lib/nas/client'
import { getOrgId } from '@/lib/tenant-context'
import { getOrgIdentity } from '@/lib/org-branding'
import { isAssistantEnabled } from '@/lib/llm/provider'
import { isBylawsIndexingEnabled } from '@/lib/rag/index-bylaws-file'
import { type RagRetrieval, answerNeverNotFound, answerReferences, bylawsStates, downloadUrl, retrieve, widerRetrieval } from '@/lib/rag/answer'
import { citationsOn } from '@/lib/rag/citations/flag'
import { citedPayload } from '@/lib/rag/citations/finalize'
import { NOT_FOUND_MARKER } from '@/lib/rag/citations/not-found'
import { logRagQuery } from '@/lib/rag/query-log'
import { retrievalOnlyAnswer } from '@/lib/rag/retrieval-only'

export const runtime = 'nodejs'

// POST /api/nas/bylaws/answer — the Bylaws and Central tabs. Searches the bylaws index with
// the whole question (same search as /api/nas/bylaws/search), then writes an
// answer from the passages found. NDJSON, one frame per line:
//
//   {"type":"matches","requirement":...,"allMatched":...,"matches":[...]}   first
//   {"type":"notfound"}                                                    the passages do not answer (gap D2)
//   {"type":"status","text":"..."}                                         what is happening before text arrives
//   {"type":"text","delta":"..."}                                          the answer (cross-checked), as it is written
//   {"type":"sources","sources":[{n,fileName,section,quote,pdfUrl,sourceUrl}]}  the documents it cited
//   {"type":"done","provider":...,"model":...,"queryLogId":...}            last (queryLogId for feedback)
//
// RAG_CITATIONS=1 (lib/rag/citations; default off, then none of this changes): the answer is held until it is
// checked, and then ONE of
//   {"type":"citations","citations":[{n,file,edition,page,pageEnd,pageLabel,quote,score,pdfUrl}]}   after the text
//   {"type":"not_found","reason":...,"text":...,"suggestion":...,"searched":{documents,states,scope}}  instead of the text
//
// When neither this search nor a wider second one answers the question, the
// reply says so and what was searched ("notfound" frame first); it is never
// written from general knowledge. Without an LLM (ASSISTANT_ENABLED off) only
// matches + done are sent.
export async function POST(request: NextRequest): Promise<Response> {
  const startedAt = Date.now()
  const token = getTokenFromCookies(request)
  if (!token) return errorResponse('Authentication required', 401)
  const rlClaims = await verifyActiveToken(token)
  if (!rlClaims) return errorResponse('Invalid or expired session', 401)
  const limited = await rateLimitResponse(rlClaims.userId, 'rag-answer')
  if (limited) return limited
  if (!isNasEnabled()) return errorResponse('Bylaws search is not available', 403)
  if (!isBylawsIndexingEnabled()) return errorResponse('Bylaws search is not configured for this deployment', 503)

  const body = await request.json().catch(() => null)
  const query = typeof body?.query === 'string' ? body.query.trim() : ''
  if (!query) return errorResponse('query is required', 400)
  if (query.length > 1000) return errorResponse('query must not exceed 1000 characters', 400)
  // Which documents (lib/rag/regions.ts), never mixed:
  // - area "central" (the Central tab): the central documents only;
  // - state (the Bylaws tab's State dropdown): that state's own documents
  //   only, no central ones, no BIS model copies;
  // - neither (the Bylaws tab, "All states"): every state's, no central ones.
  if (body?.area !== undefined && body.area !== 'central') return errorResponse('area must be "central"', 400)
  const area = body?.area === 'central' ? ('central' as const) : undefined
  const state = !area && typeof body?.state === 'string' && body.state.trim() ? body.state.trim() : undefined

  let retrieval
  try {
    if (state && !(await bylawsStates()).includes(state)) return errorResponse('No bylaws are indexed for that state', 400)
    retrieval = await retrieve('bylaws', query, 8, state ? { state } : { area: area ?? 'all-states' })
  } catch (error) {
    // Detail server-side only: Qdrant/embedding errors can include internal URLs.
    console.error('[POST /api/nas/bylaws/answer]', error)
    logRagQuery({ organizationId: getOrgId(), userId: rlClaims.userId, route: 'bylaws_tab', source: 'bylaws', question: query, outcome: 'unavailable' })
    // Gap F12: an outage is shown as one clear state, not a 500.
    return errorResponse('Bylaws search is unavailable right now (the office search server is not answering). Please try again in a few minutes.', 503)
  }
  const orgId = getOrgId()

  const encoder = new TextEncoder()
  const cite = citationsOn()
  const minScore = Number(process.env.RAG_CITATIONS_MIN_SCORE ?? process.env.RAG_MIN_SCORE ?? 0)
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (frame: object) => controller.enqueue(encoder.encode(JSON.stringify(frame) + '\n'))
      // With citations the answer is not shown until it has been checked against its passages.
      let held = ''
      const emitText = (delta: string) => { if (cite) held += delta; else write({ type: 'text', delta }) }
      try {
        write({ type: 'matches', ...matchesFrame(retrieval) })
        let meta = null
        let queryLogId: string | null = null
        if (isAssistantEnabled()) {
          const brand = await getOrgIdentity(orgId)
          const out = await answerNeverNotFound({
            first: retrieval,
            second: widerRetrieval(retrieval),
            question: query,
            history: [],
            orgName: brand.appName,
            emit: emitText,
            // The wider search's passages, which its answer's citations refer to.
            onSecond: (r) => write({ type: 'matches', ...matchesFrame(r) }),
            onNotFound: () => { if (!cite) write({ type: 'notfound' }) },
            // "Reading the bylaws…", "Cross-checking the answer against the latest bylaws…".
            onStatus: (text) => write({ type: 'status', text }),
          })
          meta = out.meta
          // Written from the documents: the ones it cited, with their exact
          // lines, clause and page. Never sent for an answer written without them.
          let cited = 0
          let citedOutcome: 'answered' | 'not_found' | null = null
          const decision = cite && (out.text.trim() || out.notFound)
            ? citedPayload({ question: query, draft: out.notFound ? NOT_FOUND_MARKER : held || out.text, retrieval: out.retrieval ?? retrieval, minScore, pageMap: null })
            : null
          if (decision?.outcome === 'not_found') {
            citedOutcome = 'not_found'
            write({ type: 'not_found', reason: decision.reason, text: decision.text, suggestion: decision.suggestion, searched: decision.searched })
          } else if (decision?.outcome === 'answered') {
            citedOutcome = 'answered'
            cited = decision.citations.length
            write({ type: 'text', delta: decision.text })
            write({ type: 'citations', citations: decision.citations.map((c) => ({ ...c, pdfUrl: `${downloadUrl({ server: out.retrieval!.passages[c.n - 1]!.server, path: c.path })}${c.page ? `#page=${c.page}` : ''}` })) })
            write({ type: 'sources', sources: answerReferences(out.text, out.retrieval!.passages, 'bylaws') })
          } else if (out.retrieval && out.text.trim()) {
            const sources = answerReferences(out.text, out.retrieval.passages, 'bylaws')
            cited = sources.length
            write({ type: 'sources', sources })
          } else if (out.retrieval && !out.notFound) {
            // Gap F14, last fallback: no provider answered. The passages,
            // quoted with citations, instead of no answer.
            const text = retrievalOnlyAnswer(out.retrieval, query)
            write({ type: 'text', delta: text })
            write({ type: 'sources', sources: answerReferences(text, out.retrieval.passages, 'bylaws') })
          }
          queryLogId = logRagQuery({
            organizationId: orgId, userId: rlClaims.userId, route: 'bylaws_tab', source: 'bylaws', question: query,
            outcome: out.notFound || citedOutcome === 'not_found' ? 'not_found' : out.text.trim() ? 'answered' : 'no_provider',
            retrieval: out.retrieval ?? retrieval, cited, provider: meta?.provider ?? null, model: meta?.model ?? null,
            latencyMs: Date.now() - startedAt,
          })
        }
        // queryLogId: the answer's RagQueryLog row, for thumbs up/down (gap G4).
        write({ type: 'done', provider: meta?.provider ?? null, model: meta?.model ?? null, queryLogId })
      } catch (error) {
        console.error('[POST /api/nas/bylaws/answer] stream:', error)
        try { write({ type: 'error', error: 'Could not write an answer. The passages above are still from the bylaws.' }) } catch { /* closed */ }
      } finally {
        try { controller.close() } catch { /* idempotent */ }
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  })
}

function matchesFrame(r: RagRetrieval) {
  return {
    requirement: r.requirement,
    allMatched: r.allMatched,
    state: r.state ?? null,
    area: r.area ?? null,
    matches: r.passages.map((p) => ({ ...p, score: Math.round(p.score * 1000) / 1000, excerpt: p.text, text: undefined })),
  }
}

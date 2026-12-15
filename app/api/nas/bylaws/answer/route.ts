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
import { type RagRetrieval, answerNeverNotFound, answerReferences, bylawsStates, retrieve, widerRetrieval } from '@/lib/rag/answer'
import { logRagQuery } from '@/lib/rag/query-log'
import { retrievalOnlyAnswer } from '@/lib/rag/retrieval-only'
import { startRequestTrace } from '@/lib/rag/trace-sink-pg'
import { gateEvalTraffic, type EvalContext } from '@/lib/eval-traffic/gate'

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
  // The raw body: a signed eval request's signature covers its exact bytes.
  const raw = await request.text().catch(() => '')
  // Eval traffic (plan 03 I-10): verified after the normal rate limit; fails closed.
  const gate = await gateEvalTraffic({ headers: request.headers, body: raw, userId: rlClaims.userId, route: 'bylaws_tab' })
  if ('response' in gate) return gate.response
  const ev: EvalContext | null = gate.eval
  const early = async (res: Response) => {
    await ev?.finish({ responseBytes: 0, answerText: '', docIds: [] })
    return res
  }
  if (!isNasEnabled()) return early(errorResponse('Bylaws search is not available', 403))
  if (!isBylawsIndexingEnabled()) return early(errorResponse('Bylaws search is not configured for this deployment', 503))

  const body = (() => { try { return JSON.parse(raw) } catch { return null } })()
  const query = typeof body?.query === 'string' ? body.query.trim() : ''
  if (!query) return early(errorResponse('query is required', 400))
  if (query.length > 1000) return early(errorResponse('query must not exceed 1000 characters', 400))
  // Which documents (lib/rag/regions.ts), never mixed:
  // - area "central" (the Central tab): the central documents only;
  // - state (the Bylaws tab's State dropdown): that state's own documents
  //   only, no central ones, no BIS model copies;
  // - neither (the Bylaws tab, "All states"): every state's, no central ones.
  if (body?.area !== undefined && body.area !== 'central') return early(errorResponse('area must be "central"', 400))
  const area = body?.area === 'central' ? ('central' as const) : undefined
  const state = !area && typeof body?.state === 'string' && body.state.trim() ? body.state.trim() : undefined

  // Per-stage trace (plan S0.08): a no-op unless RAG_TRACE=1. No answer shelf on this route yet.
  const rt = startRequestTrace({ runId: ev?.runId ?? null })
  rt.event('route', { route: 'bylaws_tab', source: 'bylaws', class: null })
  rt.event('shelf', { served: false, entryId: null, bypassed: !!ev })
  const evalFields = ev ? ev.logFields(query) : null
  let retrieval
  try {
    if (state && !(await bylawsStates()).includes(state)) return early(errorResponse('No bylaws are indexed for that state', 400))
    retrieval = await rt.run(() => retrieve('bylaws', query, 8, state ? { state } : { area: area ?? 'all-states' }))
  } catch (error) {
    // Detail server-side only: Qdrant/embedding errors can include internal URLs.
    console.error('[POST /api/nas/bylaws/answer]', error)
    const logId = logRagQuery({ organizationId: getOrgId(), userId: rlClaims.userId, route: 'bylaws_tab', source: 'bylaws', question: query, outcome: 'unavailable', eval: evalFields })
    rt.event('answer', { disposition: 'unavailable', cited: null })
    rt.finish(logId, getOrgId())
    // Gap F12: an outage is shown as one clear state, not a 500.
    return early(errorResponse('Bylaws search is unavailable right now (the office search server is not answering). Please try again in a few minutes.', 503))
  }
  const orgId = getOrgId()

  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let responseBytes = 0
      let answerText = ''
      const write = (frame: object) => {
        const bytes = encoder.encode(JSON.stringify(frame) + '\n')
        responseBytes += bytes.length
        controller.enqueue(bytes)
      }
      try {
        write({ type: 'matches', ...matchesFrame(retrieval) })
        let meta = null
        let queryLogId: string | null = null
        if (isAssistantEnabled()) {
          const brand = await getOrgIdentity(orgId)
          const out = await rt.run(() => answerNeverNotFound({
            first: retrieval,
            second: widerRetrieval(retrieval),
            question: query,
            history: [],
            orgName: brand.appName,
            emit: (delta) => write({ type: 'text', delta }),
            // The wider search's passages, which its answer's citations refer to.
            onSecond: (r) => write({ type: 'matches', ...matchesFrame(r) }),
            onNotFound: () => write({ type: 'notfound' }),
            // "Reading the bylaws…", "Cross-checking the answer against the latest bylaws…".
            onStatus: (text) => write({ type: 'status', text }),
          }))
          meta = out.meta
          answerText = out.text
          // Written from the documents: the ones it cited, with their exact
          // lines, clause and page. Never sent for an answer written without them.
          let cited = 0
          if (out.retrieval && out.text.trim()) {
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
            outcome: out.notFound ? 'not_found' : out.text.trim() ? 'answered' : 'no_provider',
            retrieval: out.retrieval ?? retrieval, cited, provider: meta?.provider ?? null, model: meta?.model ?? null,
            latencyMs: Date.now() - startedAt, eval: evalFields,
          })
          rt.event('generation', { provider: meta?.provider ?? null, model: meta?.model ?? null, ms: Date.now() - startedAt, retries: null })
          rt.event('answer', { disposition: out.notFound ? 'not_found' : out.text.trim() ? 'answered' : 'no_provider', cited })
          rt.finish(queryLogId, orgId)
        }
        // queryLogId: the answer's RagQueryLog row, for thumbs up/down (gap G4).
        write({ type: 'done', provider: meta?.provider ?? null, model: meta?.model ?? null, queryLogId })
      } catch (error) {
        console.error('[POST /api/nas/bylaws/answer] stream:', error)
        try { write({ type: 'error', error: 'Could not write an answer. The passages above are still from the bylaws.' }) } catch { /* closed */ }
      } finally {
        try { controller.close() } catch { /* idempotent */ }
        // The accepted eval request's audit row: sizes, answer hash, documents returned.
        await ev?.finish({ responseBytes, answerText, docIds: retrieval.passages.map((p) => `${p.path}#${p.chunkIndex}`) })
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

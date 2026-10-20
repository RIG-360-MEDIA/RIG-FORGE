'use client'

import { useEffect, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { FileText } from 'lucide-react'
import type { ChatMessage } from '@/store/assistantStore'
import ActionCard from './ActionCard'

/**
 * One chat turn. The two sides are deliberately unalike:
 *  - the user's message is a compact dark bubble on the right;
 *  - Forgie's reply is a full-width raised card (the only block in the chat
 *    with the lime left rule), labelled FORGIE, with 15px body text. Any
 *    "**Sources**" footer the document answers append is lifted out of the
 *    answer into its own sunken list, and [n] citations become small pills
 *    that link to the same numbered source.
 */
export default function Message({
  msg,
  conversationId,
  streaming = false,
}: {
  msg: ChatMessage
  conversationId: string | null
  /** True while this reply is still being generated. */
  streaming?: boolean
}) {
  if (msg.role === 'user') {
    return (
      <div className="flex justify-end">
        <p className="max-w-[85%] px-3.5 py-2 text-sm leading-relaxed rounded-2xl rounded-br-md bg-[#1A1A1A] text-white dark:bg-[#EDEDEA] dark:text-[#1A1A1A] whitespace-pre-wrap break-words">
          <span className="sr-only">You: </span>
          {msg.content}
        </p>
      </div>
    )
  }

  const hasActions = !!msg.pendingActions && msg.pendingActions.length > 0
  const empty = msg.content.trim().length === 0
  // A failed request leaves an empty reply behind; the error card says what happened.
  if (empty && !streaming && !hasActions) return null

  const { body, sources } = splitSources(fixNarrowSpaces(msg.content))
  const sourceUrls = new Map(sources.map((s) => [s.n, s.url]))

  return (
    <div className="flex flex-col gap-2">
      {(!empty || streaming) && (
        <article
          aria-label="Forgie's reply"
          aria-busy={streaming}
          className="rounded-xl border border-border-default border-l-[3px] border-l-accent bg-surface-raised shadow-sm"
        >
          <p className="px-4 pt-3 font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted" aria-hidden="true">
            Forgie
          </p>
          <div className="px-4 pt-1 pb-3.5">
            {empty ? (
              <Thinking />
            ) : (
              <div className={ANSWER_PROSE}>
                <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents(sourceUrls)}>
                  {withCitationLinks(normaliseBullets(body))}
                </ReactMarkdown>
              </div>
            )}
          </div>

          {sources.length > 0 && (
            <footer className="border-t border-border-default bg-surface-highlight rounded-br-xl px-4 py-3">
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted mb-2">Sources</p>
              <ol className="flex flex-col gap-1.5">
                {sources.map((s, i) => (
                  <li key={`${s.n}-${i}`} className="flex items-start gap-2 text-[13px] leading-snug text-text-secondary">
                    {s.n !== null && <CitePill n={s.n} />}
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {s.url ? (
                        <a
                          href={s.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-start gap-1 text-text-primary font-medium underline decoration-border-strong underline-offset-2 hover:text-accent-ink hover:decoration-current transition-colors"
                        >
                          <FileText className="h-3.5 w-3.5 mt-0.5 shrink-0 text-text-muted" aria-hidden="true" />
                          <span>{s.label}</span>
                        </a>
                      ) : (
                        <span className="text-text-primary">{s.label}</span>
                      )}
                      {s.detail && <span className="block text-text-muted mt-0.5">{s.detail}</span>}
                    </span>
                  </li>
                ))}
              </ol>
            </footer>
          )}
        </article>
      )}

      {/* Provider/cache/fallback meta is intentionally NOT shown to users —
          which LLM served the reply is an internal detail. (Still tracked in
          the DB + admin usage dashboard at /dashboard/assistant.) */}

      {/* Inline confirmation cards for any proposed write actions */}
      {hasActions && (
        <div className="flex flex-col gap-1.5">
          {msg.pendingActions!.map((action) => (
            <ActionCard
              key={action.actionId}
              messageId={msg.id}
              action={action}
              conversationId={conversationId}
            />
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Answer typography ───────────────────────────────────────────────────────
// 15px body with a real hierarchy inside the 380px dock. dark:prose-invert
// because the typography plugin's fixed greys (#374151 body text, table rules)
// are near-invisible on dark surfaces; the token overrides keep both themes right.

const ANSWER_PROSE = [
  'prose max-w-none dark:prose-invert break-words text-[15px] leading-relaxed text-text-primary',
  'prose-p:my-2 [&>:first-child]:mt-0 [&>:last-child]:mb-0',
  'prose-headings:text-text-primary prose-headings:font-semibold prose-headings:mt-4 prose-headings:mb-1.5',
  'prose-h1:text-lg prose-h2:text-base prose-h3:text-[15px] prose-h4:text-[15px]',
  'prose-ul:my-2 prose-ol:my-2 prose-ul:pl-5 prose-ol:pl-5 prose-li:my-1 prose-li:pl-0.5 prose-li:marker:text-text-muted',
  'prose-strong:text-text-primary prose-strong:font-semibold',
  'prose-code:text-text-primary prose-code:bg-text-primary/[0.06] prose-code:px-1 prose-code:py-0.5 prose-code:rounded prose-code:text-[13px] prose-code:font-normal prose-code:before:content-none prose-code:after:content-none',
  'prose-pre:bg-[#1A1A1A] prose-pre:text-[#FAFAFA] prose-pre:text-[13px] prose-pre:border prose-pre:border-border-default prose-pre:rounded-lg',
  // Code inside a dark block keeps the light text (the inline-code colour made it invisible).
  '[&_pre_code]:text-[#FAFAFA] [&_pre_code]:bg-transparent [&_pre_code]:p-0',
  'prose-table:my-0 prose-table:text-[13px] prose-thead:border-border-default prose-tr:border-border-default',
  'prose-th:bg-surface-highlight prose-th:px-2.5 prose-th:py-1.5 prose-th:font-mono prose-th:text-[11px] prose-th:uppercase prose-th:tracking-wide prose-th:text-text-secondary prose-th:font-medium',
  'prose-td:px-2.5 prose-td:py-1.5 prose-td:tabular-nums',
  'prose-blockquote:text-text-secondary prose-blockquote:border-l-border-strong prose-blockquote:font-normal prose-blockquote:not-italic',
  'prose-hr:border-border-default prose-hr:my-4',
  'prose-a:text-accent-ink prose-a:font-medium prose-a:underline prose-a:underline-offset-2 [&_a]:[overflow-wrap:anywhere]',
].join(' ')

function markdownComponents(sourceUrls: Map<number | null, string | null>): Components {
  return {
    // Every link opens in a new tab with safe rel attrs. remark-gfm autolinks
    // bare URLs as <a>, so this covers [label](url) and raw https://... too.
    // Citation links made by withCitationLinks() render as numbered pills.
    a: ({ node: _node, href, children, ...props }) => {
      const cite = href?.match(/^#forgie-cite-(\d+)$/)
      if (cite) {
        const n = Number(cite[1])
        return <CitePill n={n} href={sourceUrls.get(n) ?? undefined} />
      }
      return (
        <a {...props} href={href} target="_blank" rel="noopener noreferrer">
          {children}
        </a>
      )
    },
    // Wide GFM tables scroll inside the card instead of pushing it past the dock.
    table: ({ node: _node, children, ...props }) => (
      <div className="my-3 overflow-x-auto rounded-lg border border-border-default">
        <table {...props}>{children}</table>
      </div>
    ),
  }
}

// Wrapped in .not-prose so the answer's link styles (underline, weight) skip it.
function CitePill({ n, href }: { n: number; href?: string }) {
  const cls =
    'inline-flex items-center justify-center min-w-[1.4rem] h-[1.1rem] px-1.5 rounded font-mono text-[11px] leading-none no-underline align-[0.1em] bg-accent/15 text-accent-ink tabular-nums'
  if (href) {
    return (
      <span className="not-prose"><a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Source ${n}`}
        className={`${cls} hover:bg-accent/25 transition-colors`}
      >
        {n}
      </a></span>
    )
  }
  return (
    <span className={`not-prose ${cls}`} aria-label={`Source ${n}`}>
      {n}
    </span>
  )
}

// ─── Thinking state ──────────────────────────────────────────────────────────
// Shown inside the reply card from the moment the request starts, so the answer
// area is already reserved when text begins to stream in. Long waits (cold
// model, document search) show the elapsed time so it never looks stuck.

function Thinking() {
  const [secs, setSecs] = useState(0)
  useEffect(() => {
    const started = Date.now()
    const t = setInterval(() => setSecs(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(t)
  }, [])

  return (
    <div className="flex items-center gap-2.5 min-h-[3rem] text-[15px] text-text-secondary" role="status">
      <span className="flex items-center gap-1" aria-hidden="true">
        <span className="w-1.5 h-1.5 rounded-full bg-text-muted animate-bounce motion-reduce:animate-none" style={{ animationDelay: '0ms' }} />
        <span className="w-1.5 h-1.5 rounded-full bg-text-muted animate-bounce motion-reduce:animate-none" style={{ animationDelay: '150ms' }} />
        <span className="w-1.5 h-1.5 rounded-full bg-text-muted animate-bounce motion-reduce:animate-none" style={{ animationDelay: '300ms' }} />
      </span>
      <span>{secs >= 8 ? 'Still working on it' : 'Thinking'}</span>
      {secs >= 3 && (
        <span className="font-mono text-[11px] text-text-muted tabular-nums" aria-hidden="true">
          {secs}s
        </span>
      )}
    </div>
  )
}

// ─── Content shaping (display only; the stored text is unchanged) ────────────

interface Source {
  n: number | null
  label: string
  url: string | null
  detail: string | null
}

/**
 * Document answers end with "\n\n**Sources**\n- [n] [file](url) — clause x".
 * Split that footer off so it can be shown apart from the answer. Lines that
 * don't match the expected shape are kept as plain labels.
 */
function splitSources(content: string): { body: string; sources: Source[] } {
  const m = content.match(/\n\s*\*\*Sources\*\*\s*\n([\s\S]*)$/)
  if (!m || m.index === undefined) return { body: content, sources: [] }
  const sources: Source[] = []
  for (const raw of m[1].split('\n')) {
    const line = raw.replace(/^\s*[-*•]\s*/, '').trim()
    if (!line) continue
    const num = line.match(/^\[(\d{1,2})\]\s*/)
    const rest = num ? line.slice(num[0].length) : line
    const link = rest.match(/^\[([^\]]+)\]\(([^)\s]+)\)\s*(?:[—–-]\s*(.*))?$/)
    sources.push({
      n: num ? Number(num[1]) : null,
      label: link ? link[1] : rest,
      url: link ? link[2] : null,
      detail: link && link[3] ? link[3].trim() : null,
    })
  }
  if (sources.length === 0) return { body: content, sources: [] }
  return { body: content.slice(0, m.index), sources }
}

// The answer model writes U+202F (narrow no-break space) between numbers and
// units ("3 m", "10 m × 5 m"). Outfit has no glyph for it, so it rendered with
// zero width ("3m"). Swap it for a normal no-break space.
const NARROW_NBSP = new RegExp(String.fromCharCode(0x202f), 'g')
function fixNarrowSpaces(text: string): string {
  return text.replace(NARROW_NBSP, String.fromCharCode(0xa0))
}

/** Some fast-lane replies list items as "• item" lines; make them a real list. */
function normaliseBullets(text: string): string {
  let inFence = false
  return text
    .split('\n')
    .map((line) => {
      if (/^\s*```/.test(line)) inFence = !inFence
      if (inFence) return line
      return line.replace(/^(\s*)[•▪◦]\s+/, '$1- ')
    })
    .join('\n')
}

/** Turn [1] / 【1】 citation markers into links the renderer draws as pills. */
function withCitationLinks(text: string): string {
  let inFence = false
  return text
    .split('\n')
    .map((line) => {
      if (/^\s*```/.test(line)) inFence = !inFence
      if (inFence) return line
      return line.replace(
        /(?:\[(\d{1,2})\]|【(\d{1,2})】)(?![(:])/g,
        (_m, a: string | undefined, b: string | undefined) => `[${a ?? b}](#forgie-cite-${a ?? b})`,
      )
    })
    .join('\n')
}

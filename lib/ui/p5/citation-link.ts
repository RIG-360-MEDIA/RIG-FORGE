/**
 * Citation link (plan S5.11, ST5.11.01): a PDF link opens at the page only
 * when a page number exists; otherwise the existing passage view is used.
 */
const validPage = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n < 100000

export interface CitationTarget {
  href: string
  kind: 'pdf_page' | 'passage'
}

/** `pdfUrl` is the download URL; `passageUrl` is the existing /dashboard/source?... view. */
export function citationTarget(pdfUrl: string | null | undefined, page: number | null | undefined, passageUrl: string): CitationTarget {
  if (pdfUrl && validPage(page)) return { href: `${pdfUrl.replace(/#.*$/, '')}#page=${page}`, kind: 'pdf_page' }
  return { href: passageUrl, kind: 'passage' }
}

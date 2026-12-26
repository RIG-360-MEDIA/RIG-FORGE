/**
 * Forgie NAS tools — let the assistant browse, search, and READ files on the
 * Trijya office NAS units (via the connector at TRIJYA_NAS_BASE_URL). Gated by
 * isNasEnabled() so only the NAS-owning org (Trijya) ever gets them. Read
 * supports text + spreadsheets today; other binaries return metadata.
 */
import { wrapUntrusted } from '@/lib/security/untrusted'
import { isIdentityDocument, maskSensitive } from '@/lib/privacy/sensitive'
import { tool, type ToolSet } from 'ai'
import { z } from 'zod'

import { isNasEnabled, nasList, nasSearch, nasServers, nasFetchBytes } from '@/lib/nas/client'
import { extractText } from '@/lib/nas/extract'
import { getOrgId } from '@/lib/tenant-context'
import { isRagIndexingEnabled } from '@/lib/rag/index-nas-file'
import { embedQuery } from '@/lib/rag/embeddings'
import { SearchIndexUnavailableError, searchChunksConstrained } from '@/lib/rag/qdrant'
import { doorFor } from '@/lib/rag/forge-door/config'
import { filesForTool } from '@/lib/rag/forge-door/tools'
import { describeConstraints, isConstrained } from '@/lib/rag/query-match'
import { FOLDER_DENIED_MESSAGE, folderAccessFor, joinNasPath } from '@/lib/nas/folder-access'

/** `caller`: whose folder access policies apply (gap A4). */
export function buildNasTools(caller: { userId: string }): ToolSet {
  const access = () => folderAccessFor(caller.userId)
  return {
    nas_list: tool({
      description:
        'List folders and files in a directory on a Trijya NAS drive. Use to browse project files. `server` is a NAS label (omit to list the available NAS drives). `path` defaults to the root "/".',
      inputSchema: z.object({
        server: z.string().optional().describe('NAS label, e.g. "WD" or "Seagate". Omit to list drives.'),
        path: z.string().optional().describe('Folder path, e.g. "/01 ARCHITECTURE". Defaults to "/".'),
      }),
      execute: async ({ server, path }) => {
        if (!isNasEnabled()) return { error: 'NAS not available' }
        try {
          if (!server) {
            const servers = await nasServers()
            return { drives: servers.map((s) => s.label), hint: 'Call nas_list again with a server to browse it.' }
          }
          const a = await access()
          if (!a.canRead(server, path || '/')) return { error: FOLDER_DENIED_MESSAGE }
          const r = await nasList(server, path || '/')
          const items = a.filter(r.items, () => server, (i) => joinNasPath(r.path || path || '/', i.name))
          return {
            server,
            path: r.path,
            items: items.slice(0, 100).map((i) => ({ name: i.name, type: i.isDir ? 'folder' : 'file', size: i.size })),
          }
        } catch (e) {
          console.error('[nas_list]', e instanceof Error ? e.message : e)
          return { error: 'The folder could not be listed just now.' }
        }
      },
    }),

    nas_search: tool({
      description:
        'Search the Trijya NAS for files/folders whose NAME contains the query. Searches all NAS drives if `server` is omitted. Use sort="latest" for "the newest/latest <thing>" questions, and `days` to limit to recently-changed files. Each match includes its modified date. Follow up with nas_read to read a file.',
      inputSchema: z.object({
        query: z.string().describe('Filename text to search for, e.g. "windlass" or "survey drawing".'),
        server: z.string().optional().describe('Restrict to one NAS label; omit to search all.'),
        folder: z.string().optional().describe('Only search inside this folder path, e.g. "/01 ARCHITECTURE".'),
        sort: z
          .enum(['relevance', 'latest', 'oldest', 'largest'])
          .optional()
          .describe('Order of results. Use "latest" for newest-first (e.g. "latest survey drawings").'),
        days: z.number().optional().describe('Only files modified in the last N days.'),
      }),
      execute: async ({ query, server, folder, sort, days }) => {
        if (!isNasEnabled()) return { error: 'NAS not available' }
        try {
          const since = days && days > 0 ? Math.floor(Date.now() / 1000) - days * 86400 : undefined
          const a = await access()
          const targets = server ? [server] : (await nasServers()).map((s) => s.label)
          const all: Array<{ server: string; name: string; path: string; type: string; size: number; modified: string | null }> = []
          for (const t of targets) {
            const r = await nasSearch(t, query, { limit: 30, path: folder, sort: sort ?? 'relevance', since })
            for (const h of a.filter(r.results, () => t, (x) => x.path)) {
              all.push({
                server: t, name: h.name, path: h.path,
                type: h.isDir ? 'folder' : 'file', size: h.size,
                modified: h.mtime ? new Date(h.mtime * 1000).toISOString().slice(0, 10) : null,
              })
            }
            if (all.length >= 50) break
          }
          // Merging two drives can break per-drive ordering — re-sort globally.
          if (sort === 'latest' || sort === 'oldest') {
            all.sort((a, b) => (sort === 'latest' ? 1 : -1) * ((b.modified ?? '').localeCompare(a.modified ?? '')))
          }
          return { query, sort: sort ?? 'relevance', matches: all.slice(0, 50) }
        } catch (e) {
          console.error('[nas_search]', e instanceof Error ? e.message : e)
          return { error: 'File search failed. Try again in a moment.' }
        }
      },
    }),

    nas_read: tool({
      description:
        'Read the text content of a file on a Trijya NAS (text files and spreadsheets). Use the exact `server` + `path` from nas_search or nas_list. Returns extracted text so you can answer questions about the file.',
      inputSchema: z.object({
        server: z.string().describe('NAS label, e.g. "WD".'),
        path: z.string().describe('Full file path, e.g. "/01 ARCHITECTURE/spec.txt".'),
      }),
      execute: async ({ server, path }) => {
        if (!isNasEnabled()) return { error: 'NAS not available' }
        // Gaps A1, A2: identity documents are never read; numbers are masked.
        if (isIdentityDocument(path)) {
          return { error: 'This file looks like an identity or financial document. The assistant does not read those; open it from the Files tab if you are allowed to.' }
        }
        try {
          if (!(await access()).canRead(server, path)) return { error: FOLDER_DENIED_MESSAGE }
          const buf = await nasFetchBytes(server, path)
          const text = maskSensitive(await extractText(path, buf)).text
          return { server, path, bytes: buf.length, content: wrapUntrusted(text, `${server}:${path}`) }
        } catch (e) {
          console.error('[nas_read]', e instanceof Error ? e.message : e)
          return { error: 'The file could not be read just now.' }
        }
      },
    }),

    nas_semantic_search: tool({
      description:
        'Search the CONTENT of the documents on the NAS (PDF, Word, Excel, text; every file on the NAS, however it got there) by meaning, not filename, and return the most relevant passages, e.g. "what does the spec say about fire rating" or "find the clause about payment terms". Pass the user\'s whole question. Each result includes the source file so you can cite it. If it returns nothing, fall back to nas_search + nas_read.',
      inputSchema: z.object({
        query: z.string().describe('A question or phrase describing what you\'re looking for, e.g. "fire rating requirements for the lobby".'),
        // Gap A11: bounded; a model asking for 10,000 passages gets 12.
        limit: z.number().int().min(1).max(12).optional().describe('Max passages to return (default 6, at most 12).'),
      }),
      execute: async ({ query, limit }) => {
        if (!isNasEnabled()) return { error: 'NAS not available' }
        const door = doorFor(getOrgId())
        if (door) {
          try {
            return await filesForTool(door, caller.userId, query, limit ?? 6, await access())
          } catch (e) {
            console.error('[nas_semantic_search]', e instanceof Error ? e.message : e)
            return { error: 'Document search failed. Try again in a moment.' }
          }
        }
        if (!isRagIndexingEnabled()) return { error: 'Content search is not configured for this deployment.' }
        try {
          const a = await access()
          const vector = await embedQuery(query)
          const found = await searchChunksConstrained(getOrgId(), vector, query, limit ?? 6)
          const { constraints, allMatched } = found
          const hits = a.filter(found.hits, (h) => h.server, (h) => h.path)
          if (hits.length === 0) {
            return { query, matches: [], hint: 'No indexed passages matched — try nas_search for a filename match instead.' }
          }
          const requirement = isConstrained(constraints) ? describeConstraints(constraints) : null
          return {
            query,
            ...(requirement && !allMatched && {
              note: `No passage covers ${requirement} together; these are only the closest. Say so, and do not infer a figure.`,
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
          console.error('[nas_semantic_search]', e instanceof Error ? e.message : e)
          return { error: e instanceof SearchIndexUnavailableError ? 'Document search is unavailable right now.' : 'Document search failed. Try again in a moment.' }
        }
      },
    }),
  }
}

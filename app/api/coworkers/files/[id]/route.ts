import { download } from '@/lib/coworkers/files'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Always saved, never shown inside Forge: a file may come from anyone. */
export const GET = route(async (c, _body, { id = '' }) => {
  const f = await c.db.tx((q) => download(q, c.who, id))
  if (!f) return refused('Not found', 404)
  return new Response(new Uint8Array(f.bytes), {
    headers: {
      'content-type': 'application/octet-stream', 'content-length': String(f.bytes.length), 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'",
      'content-disposition': `attachment; filename="file"; filename*=UTF-8''${encodeURIComponent(f.name).replace(/['()*]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`)}`,
    },
  })
})

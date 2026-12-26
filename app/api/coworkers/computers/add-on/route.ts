import { addOnFile } from '@/lib/coworkers/add-on-file'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** The add-on for the person's own Chrome, made for this Forge. */
export const GET = route(async (c) => {
  const bytes = c.canConnect ? await addOnFile(c.origins) : null
  if (!bytes) return refused('not-found', 404)
  return new Response(new Uint8Array(bytes), { headers: { 'content-type': 'application/zip', 'x-content-type-options': 'nosniff', 'content-disposition': 'attachment; filename="forge-coworkers.zip"' } })
})

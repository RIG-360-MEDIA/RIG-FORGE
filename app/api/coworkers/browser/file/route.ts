import { browserRoute } from '@/lib/coworkers/browser-web'

export const dynamic = 'force-dynamic'

const MOST = 20 * 1024 * 1024
const said = (v: string | null): string => { try { return decodeURIComponent((v ?? '').slice(0, 2_000)) } catch { return '' } }

/** While the person drives: a file from their own device for the box they pressed on the website. As plain bytes. */
export const POST = browserRoute<Buffer>(undefined, (v, who, bytes, request) => {
  const of = request.nextUrl.searchParams
  const name = said(request.headers.get('x-file-name')).split(/[\\/]/).at(-1)!.slice(0, 200)
  return v.file(who, (of.get('job') ?? '').slice(0, 100), (of.get('line') ?? '').slice(0, 100), { name: name || 'file', more: of.get('more') === 'yes' }, bytes)
}, MOST)

import { foldersNamed } from '@/lib/coworkers/drive-folder'
import { pageFolders } from '@/lib/coworkers/folder-eyes'
import { NotDoneError } from '@/lib/coworkers/tools'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Folders of the person's Google Drive with this name, each with its owner: which one do they mean? */
export const GET = route(async (c, _b, _p, request) => {
  const name = (new URL(request.url).searchParams.get('name') ?? '').trim()
  if (name === '' || name.length > 200) return refused('empty', 400)
  try { return { folders: await foldersNamed(c.db, pageFolders, c.who, { name }) } } catch (e) {
    if (e instanceof NotDoneError) return refused(e.message)
    throw e
  }
})

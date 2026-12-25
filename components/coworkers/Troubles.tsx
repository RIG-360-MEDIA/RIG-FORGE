import type { Trouble as Row } from '@/lib/coworkers/health'

import type { Sent } from './api'
import { LINE, Plain, SOFT, Trouble, useLoad, when } from './bits'

/** What keeps failing in the company, so an admin sees it before people complain. */
export default function Troubles() {
  const { data, error } = useLoad<{ troubles: Sent<Row>[] }>('health')
  if (!data) return error ? <Trouble words={error} /> : <p role="status" className="text-sm text-[color:var(--soft)]">Opening</p>
  return (
    <>
      <p className="text-sm text-[color:var(--soft)]">What failed three times or more in the last seven days. Nothing of what people work on.</p>
      {data.troubles.length === 0 ? <p className="mt-4">Nothing failed again and again this week.</p> : <ul className="mt-2">{data.troubles.map((t) => <li key={`${t.tool}.${t.action}.${t.code}`} className={LINE}><p className="break-words"><b className="font-medium"><Plain text={t.what} /></b> <Plain text={t.say} /></p><p className={SOFT}>{t.times} times, {t.people === 1 ? 'one person' : `${t.people} people`} · last {when(t.last)}</p></li>)}</ul>}
    </>
  )
}

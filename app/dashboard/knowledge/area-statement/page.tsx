import { notFound } from 'next/navigation'

import AreaForm from './AreaForm'

export const dynamic = 'force-dynamic'

/** While FORGE_DOOR is off this page does not exist. */
export default function AreaStatementPage() {
  if (process.env.FORGE_DOOR?.trim() !== 'on') notFound()
  return <AreaForm />
}

import type { Metadata } from 'next'

import CoworkersDesk from '@/components/coworkers/CoworkersDesk'

export const metadata: Metadata = { title: 'Coworkers' }

export default function CoworkersPage() {
  return <CoworkersDesk />
}

import type { Metadata } from 'next'

import Admin from '@/components/coworkers/Admin'
import css from '@/components/coworkers/admin.module.css'
import { cn } from '@/components/ui/cn'

export const metadata: Metadata = { title: 'Look after coworkers' }

const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v)

/** Where the bell leads: `?part=alerts`, or `?part=help&job=<number>`. */
export default function CoworkersAdminPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  return <div className={cn(css.admin, css.whole)}><Admin part={one(searchParams.part)} jobId={one(searchParams.job)} /></div>
}

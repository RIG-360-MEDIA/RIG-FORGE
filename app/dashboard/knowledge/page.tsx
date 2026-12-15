'use client'

import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'

import { useAuth } from '@/hooks/useAuth'
import { isAdminRole } from '@/lib/roles'
import { useAuthStore } from '@/store/authStore'
import FeedbackReview from '@/components/knowledge/FeedbackReview'
import FolderPolicies from '@/components/knowledge/FolderPolicies'
import PrivacyTools from '@/components/knowledge/PrivacyTools'
import RegistryReview from '@/components/knowledge/RegistryReview'
import RulesReview from '@/components/knowledge/RulesReview'

import { knowledgeTabKeys } from '@/lib/registry/field-review-flag'

import FieldReview from './_components/FieldReview'

const ALL_TABS = [
  { key: 'registry', label: 'Registry', blurb: 'What each bylaws document is: state, type, status, dates. Only approved rows are used for answers.' },
  { key: 'fields', label: 'Field review', blurb: 'Values read from each document (state, kind, status, dates) with the page they came from. Accept only what the page says.' },
  { key: 'rules', label: 'Rules', blurb: 'Numeric rules from bylaw tables, one approved row per band, each cited to its page.' },
  { key: 'feedback', label: 'Feedback', blurb: 'Thumbs up/down on document answers. Review the thumbs-down every week.' },
  { key: 'folders', label: 'Folder access', blurb: 'Who may open which NAS folders. No policy = company-wide.' },
  { key: 'privacy', label: 'Privacy', blurb: 'DPDP erasure of a person’s search logs, feedback and assistant chats.' },
] as const
type TabKey = (typeof ALL_TABS)[number]['key']
// Field review only with NEXT_PUBLIC_REGISTRY_FIELD_REVIEW (RT-B-14).
const SHOWN = knowledgeTabKeys(ALL_TABS.map((t) => t.key))
const TABS = ALL_TABS.filter((t) => SHOWN.includes(t.key))

/** Knowledge admin: registry, rules, feedback, folder access, privacy (admins only). */
export default function KnowledgeAdminPage() {
  // useSearchParams needs a Suspense boundary in the App Router.
  return (
    <Suspense fallback={null}>
      <KnowledgeAdmin />
    </Suspense>
  )
}

function KnowledgeAdmin() {
  const router = useRouter()
  const params = useSearchParams()
  const { loading } = useAuth()
  const { user } = useAuthStore()
  const initial = (TABS.find((t) => t.key === params.get('tab'))?.key ?? 'registry') as TabKey
  const [tab, setTab] = useState<TabKey>(initial)

  useEffect(() => {
    if (loading) return
    if (!user) { router.push('/login'); return }
    if (!isAdminRole(user.role)) router.push('/dashboard')
  }, [loading, user, router])

  const choose = (key: TabKey) => {
    setTab(key)
    router.replace(`/dashboard/knowledge?tab=${key}`, { scroll: false })
  }

  if (loading || !user || !isAdminRole(user.role)) return null
  const current = TABS.find((t) => t.key === tab)!

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="max-w-7xl mx-auto space-y-4">
        <div>
          <p className="type-meta text-accent-ink mb-1">ADMIN</p>
          <h1 className="type-h3">Knowledge</h1>
        </div>
        <div role="tablist" aria-label="Knowledge admin" className="flex flex-wrap gap-1 border-b border-border-default">
          {TABS.map((t) => (
            <button
              key={t.key}
              role="tab"
              type="button"
              aria-selected={tab === t.key}
              onClick={() => choose(t.key)}
              className={[
                'px-3 py-2 font-mono text-[11px] uppercase tracking-widest -mb-px border-b-2 transition-colors',
                tab === t.key ? 'border-text-primary text-text-primary' : 'border-transparent text-text-muted hover:text-text-primary',
              ].join(' ')}
            >
              {t.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-text-secondary">{current.blurb}</p>
        <div role="tabpanel">
          {tab === 'registry' && <RegistryReview />}
          {tab === 'fields' && SHOWN.includes('fields') && <FieldReview />}
          {tab === 'rules' && <RulesReview />}
          {tab === 'feedback' && <FeedbackReview />}
          {tab === 'folders' && <FolderPolicies />}
          {tab === 'privacy' && <PrivacyTools isSuperAdmin={user.role === 'SUPER_ADMIN'} />}
        </div>
      </div>
    </div>
  )
}

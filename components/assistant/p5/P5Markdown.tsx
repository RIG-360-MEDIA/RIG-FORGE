'use client'

import type { ComponentProps } from 'react'

import SafeMarkdown from '@/components/markdown/SafeMarkdown'
import { splitTables, type Segment } from '@/lib/ui/p5/case-table'
import type { UiFeatures } from '@/lib/ui/p5/features'
import { unconfirmedReason } from '@/lib/ui/p5/unconfirmed'

import CaseTable from './CaseTable'

type Props = ComponentProps<typeof SafeMarkdown>

function flat(children: React.ReactNode): string {
  return Array.isArray(children) ? children.map(flat).join('') : typeof children === 'string' ? children : ''
}

/**
 * SafeMarkdown plus the P5 pieces: case tables as sortable components and the
 * "unconfirmed figure" label as a badge. With both features off this is
 * exactly SafeMarkdown.
 */
export default function P5Markdown({ features, children, components, gfm }: Props & { features: UiFeatures }) {
  if (!features.caseTable && !features.unconfirmedLabel) return <SafeMarkdown components={components} gfm={gfm}>{children}</SafeMarkdown>

  const withLabel: Props['components'] = features.unconfirmedLabel
    ? {
        ...components,
        em: ({ children: c }) => {
          const reason = unconfirmedReason(flat(c))
          return reason === null ? <em>{c}</em> : (
            <span className="ml-1 inline-flex items-center rounded border border-amber-300 bg-amber-50 px-1.5 text-[11px] font-medium text-amber-800" title={reason}>
              Unconfirmed figure{reason ? `: ${reason}` : ''}
            </span>
          )
        },
      }
    : components

  const segs: Segment[] = features.caseTable ? splitTables(children) : [{ kind: 'md', text: children }]
  return (
    <>
      {segs.map((s, i) => s.kind === 'table'
        ? <CaseTable key={i} table={s.table} />
        : <SafeMarkdown key={i} components={withLabel} gfm={gfm}>{s.text}</SafeMarkdown>)}
    </>
  )
}

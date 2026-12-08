'use client'

import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { ComponentProps } from 'react'
import { isAllowedImage, isAllowedLink } from '@/lib/security/safe-url'

type Components = NonNullable<ComponentProps<typeof ReactMarkdown>['components']>

/**
 * The only way the app renders markdown written by an AI model or by a user
 * (gap A7, invariant I-6). Raw HTML is never enabled. Images load only from
 * this site; links are clickable only for this site and a short allow-list
 * (lib/security/safe-url.ts). Everything else is shown as text.
 *
 * Callers may pass their own renderers; the image and link rules always win.
 */
export default function SafeMarkdown({
  children,
  components,
  gfm = true,
}: {
  children: string
  components?: Components | null
  gfm?: boolean
}) {
  const CustomLink = components?.a
  const safe: Components = {
    ...components,
    img: ({ src, alt }) => {
      const url = typeof src === 'string' ? src : ''
      if (isAllowedImage(url)) {
        // eslint-disable-next-line @next/next/no-img-element
        return <img src={url} alt={alt ?? ''} loading="lazy" />
      }
      return <span className="text-text-muted">[image not shown{alt ? `: ${alt}` : ''}]</span>
    },
    a: (props) => {
      const { href, children: label } = props
      if (!isAllowedLink(href)) {
        const shown = typeof href === 'string' && href ? href : ''
        const labelText = typeof label === 'string' ? label : null
        // Show the text and the real address, not clickable.
        return (
          <span className="[overflow-wrap:anywhere]">
            {label}
            {shown && labelText !== shown ? <span className="text-text-muted"> ({shown})</span> : null}
          </span>
        )
      }
      if (CustomLink && typeof CustomLink !== 'string') {
        return <CustomLink {...props} />
      }
      return (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {label}
        </a>
      )
    },
  }

  return (
    <ReactMarkdown remarkPlugins={gfm ? [remarkGfm] : []} components={safe} skipHtml>
      {children}
    </ReactMarkdown>
  )
}

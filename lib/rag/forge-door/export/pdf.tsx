/** An answer as a PDF, or as a checklist with a box per point. Made on the server with @react-pdf/renderer (MIT). */
import path from 'node:path'
import * as React from 'react'
import { Document, Font, Link, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer'

export interface Line { text: string; links: string[]; kind: 'heading' | 'point' | 'plain' }

const LINK = /\[([^\]\[]{0,300})\]\(([^)\s]{1,2000})\)/g
const MOST_LINES = 300
const LONGEST_LINE = 2000

/** The chat's own markdown, line by line; links are kept, whole addresses when the site is known. */
export function linesOf(content: string, site: string): Line[] {
  return content.split('\n').filter((raw) => raw.trim()).slice(0, MOST_LINES).flatMap((given) => {
    const raw = given.slice(0, LONGEST_LINE)
    const links: string[] = []
    const shown = raw.replace(LINK, (_, label: string, href: string) => {
      if (href.startsWith('/') && !href.startsWith('//')) links.push(`${site}${href}`)
      else if (/^https?:\/\//.test(href)) links.push(href)
      return label
    })
    const text = shown.replace(/^\s*(?:#{1,6}|>|[-*•]|\d+[.)])\s+/, '').replace(/\*\*|__|`/g, '').trim()
    if (!text) return []
    const kind: Line['kind'] = /^\s*#{1,6}\s/.test(raw) || /^\*\*[^*]+\*\*:?$/.test(raw.trim()) ? 'heading' : /^\s*(?:[-*•]|\d+[.)])\s/.test(raw) ? 'point' : 'plain'
    return [{ text, links, kind }]
  })
}

const FONT = path.join(process.cwd(), 'lib', 'fonts', 'poppins')
let ready = false
function fonts() {
  if (ready) return
  Font.register({ family: 'Poppins', fonts: [{ src: path.join(FONT, 'Poppins-Regular.ttf') }, { src: path.join(FONT, 'Poppins-SemiBold.ttf'), fontWeight: 600 }] })
  Font.registerHyphenationCallback((word) => [word])
  ready = true
}

const s = StyleSheet.create({
  page: { fontFamily: 'Poppins', fontSize: 10, padding: 48, paddingBottom: 64, lineHeight: 1.5 },
  title: { fontSize: 13, fontWeight: 600, marginBottom: 10 },
  heading: { flexDirection: 'row', fontWeight: 600, marginTop: 8 }, // without a row the flex body below gets no height
  row: { flexDirection: 'row', marginTop: 3 },
  box: { width: 10, height: 10, borderWidth: 1, borderColor: '#333', marginRight: 6, marginTop: 2 },
  dot: { width: 12 },
  body: { flex: 1 },
  link: { fontSize: 8, color: '#1d4ed8' },
  foot: { position: 'absolute', left: 48, right: 48, bottom: 28, fontSize: 8, color: '#666' },
})

export function answerPdf(content: string, as: 'answer' | 'checklist', site: string, day: string): Promise<Buffer> {
  fonts()
  return renderToBuffer(
    <Document title={as === 'checklist' ? 'Checklist' : 'Answer'}>
      <Page size="A4" style={s.page}>
        <Text style={s.title}>{as === 'checklist' ? 'Checklist' : 'Answer'} · {day}</Text>
        {linesOf(content, site).map((line, i) => (
          <View key={i} style={line.kind === 'heading' ? s.heading : s.row}>
            {line.kind === 'point' && (as === 'checklist' ? <View style={s.box} /> : <Text style={s.dot}>•</Text>)}
            <View style={s.body}>
              <Text>{line.text}</Text>
              {line.links.map((href) => <Link key={href} src={href} style={s.link}>open the page</Link>)}
            </View>
          </View>
        ))}
        <Text style={s.foot} fixed>The papers behind this were sorted by AI and not checked by a person. Open the page before you rely on a figure.{as === 'checklist' ? ' The list holds only what the answer names; it may not be complete.' : ''}</Text>
      </Page>
    </Document>,
  )
}

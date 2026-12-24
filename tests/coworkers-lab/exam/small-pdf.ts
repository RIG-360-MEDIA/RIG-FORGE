// A real PDF of one page or more, as small as it can be: plain lines of text. For papers that the pretend Forge hands out.
const LINES = 48
const safe = (s: string): string => s.replace(/[^\x20-\x7e]/g, ' ').replace(/[\\()]/g, '\\$&')

export function smallPdf(lines: readonly string[]): Buffer {
  const cut = lines.flatMap((l) => l.match(/.{1,90}/g) ?? [''])
  const pages = Array.from({ length: Math.max(1, Math.ceil(cut.length / LINES)) }, (_, i) => cut.slice(i * LINES, (i + 1) * LINES))
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...pages.flatMap((p, i) => {
      const words = `BT /F1 10 Tf 14 TL 50 790 Td\n${p.map((l) => `(${safe(l)}) Tj T*`).join('\n')}\nET`
      return [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${words.length} >>\nstream\n${words}\nendstream`]
    }),
  ]
  let [body, starts] = ['%PDF-1.4\n', [] as number[]]
  objects.forEach((o, i) => { starts = [...starts, body.length]; body += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const table = [`0000000000 65535 f `, ...starts.map((n) => `${String(n).padStart(10, '0')} 00000 n `)].join('\n')
  return Buffer.from(`${body}xref\n0 ${objects.length + 1}\n${table}\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`, 'latin1')
}

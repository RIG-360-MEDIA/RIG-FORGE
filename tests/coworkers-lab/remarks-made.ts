/** A contract that went to and fro: words struck and put in, a new clause, a moved one, a new row, a changed look, two threads of comments. */
import { para, run, wordFile } from './office-made'

const by = (who: string, id: number): string => `w:id="${id}" w:author="${who}" w:date="2026-12-20T10:00:00Z"`
export const put = (who: string, id: number, inside: string): string => `<w:ins ${by(who, id)}>${inside}</w:ins>`
export const struck = (who: string, id: number, text: string): string => `<w:del ${by(who, id)}><w:r><w:rPr><w:b/></w:rPr><w:delText xml:space="preserve">${text}</w:delText></w:r></w:del>`
const cell = (inside: string): string => `<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr>${para(inside)}</w:tc>`
const row = (cells: string[], mark = ''): string => `<w:tr>${mark ? `<w:trPr>${mark}</w:trPr>` : ''}${cells.map(cell).join('')}</w:tr>`
export const W15 = 'http://schemas.microsoft.com/office/word/2012/wordml'
const comment = (id: number, who: string, paraId: string, text: string): string => `<w:comment w:id="${id}" w:author="${who}" w:date="2026-12-21T09:30:00Z" w:initials="X"><w:p w14:paraId="${paraId}"><w:r><w:t>${text}</w:t></w:r></w:p></w:comment>`
const HEAD = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w14"'

export const TOP = para(run('Contract for works'), '<w:pStyle w:val="Title"/>')
export const LAST = para(run('Signed in two copies.'))
/** `extended`: with the part in which newer programs keep threads. */
export const contract = (o: { extended?: boolean } = {}): Promise<Buffer> => wordFile({
  body: [
    TOP,
    // k1: 30 becomes 45. The comment c1 stands on it.
    para(`${run('Payment within ')}<w:commentRangeStart w:id="0"/>${struck('Ravi', 1, '30')}${put('Ravi', 2, run('45', '<w:b/>'))}<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r>${run(' days.')}`),
    // k2: a whole new clause; its end of line is marked too.
    para(put('Meera', 3, run('सुरक्षा राशि 5% होगी।')), `<w:rPr><w:ins ${by('Meera', 4)}/></w:rPr>`),
    // k3: a clause that is struck with its end of line.
    para(struck('Ravi', 5, 'The contractor pays all taxes.'), `<w:spacing w:after="99"/><w:rPr><w:del ${by('Ravi', 6)}/></w:rPr>`),
    // k4: only the look.
    para(`<w:r><w:rPr><w:b/><w:rPrChange ${by('Meera', 7)}><w:rPr><w:i/></w:rPr></w:rPrChange></w:rPr><w:t>Work starts in January.</w:t></w:r>`),
    // k5: moved from here to below.
    para(`<w:moveFromRangeStart w:id="8" w:author="Ravi" w:name="move1"/><w:moveFrom ${by('Ravi', 9)}><w:r><w:t>Disputes go to arbitration.</w:t></w:r></w:moveFrom><w:moveFromRangeEnd w:id="8"/>${run(' Notices go by email.')}`),
    `<w:tbl><w:tblPr><w:tblW w:w="4000" w:type="dxa"/></w:tblPr>${row([run('Item'), run('Rate')])}${row([put('Meera', 11, run('Plaster')), put('Meera', 12, run('310'))], `<w:ins ${by('Meera', 10)}/>`)}</w:tbl>`,
    para(`${run('Law of India. ')}<w:moveToRangeStart w:id="13" w:author="Ravi" w:name="move1"/><w:moveTo ${by('Ravi', 14)}><w:r><w:t>Disputes go to arbitration.</w:t></w:r></w:moveTo><w:moveToRangeEnd w:id="13"/>`),
    // k7: Ravi strikes words that Meera put in; they are two changes.
    para(`${run('Site ')}${put('Meera', 15, `${run('office ')}<w:del ${by('Ravi', 16)}><w:r><w:delText xml:space="preserve">and store </w:delText></w:r></w:del>`)}${run('is given.')}`),
    `${LAST.replace('</w:p>', '<w:commentRangeStart w:id="2"/><w:commentRangeEnd w:id="2"/><w:r><w:commentReference w:id="2"/></w:r></w:p>')}`,
  ].join(''),
  more: {
    'word/comments.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:comments ${HEAD}>${comment(0, 'Asha', '0A000001', 'Is 45 days fine for us?')}${comment(1, 'Ravi', '0A000002', 'Client insists.')}${comment(2, 'Asha', '0A000003', 'Who signs?')}</w:comments>`,
    ...(o.extended === false ? {} : { 'word/commentsExtended.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w15:commentsEx xmlns:w15="${W15}"><w15:commentEx w15:paraId="0A000001" w15:done="0"/><w15:commentEx w15:paraId="0A000002" w15:paraIdParent="0A000001" w15:done="0"/><w15:commentEx w15:paraId="0A000003" w15:done="0"/></w15:commentsEx>` }),
  },
  rels: [['rId90', 'comments', 'comments.xml'], ...(o.extended === false ? [] : [['rId91', 'http://schemas.microsoft.com/office/2011/relationships/commentsExtended', 'commentsExtended.xml'] as [string, string, string]])],
  types: [['word/comments.xml', 'wordprocessingml.comments'], ...(o.extended === false ? [] : [['word/commentsExtended.xml', 'wordprocessingml.commentsExtended'] as [string, string]])],
})

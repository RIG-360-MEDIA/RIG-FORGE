// Office files as real programs write them, made here part by part: words split over many small pieces, joined cells,
// hidden sheets, charts, notes, headers and footers. All firms, people and figures are made up.
import JSZip from 'jszip'

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n'
const OD = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const RELS = (all: ReadonlyArray<[string, string, string]>): string => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${all.map(([id, type, to]) => `<Relationship Id="${id}" Type="${type.startsWith('http') ? type : `${OD}/${type}`}" Target="${to}"/>`).join('')}</Relationships>`
const TYPES = (all: ReadonlyArray<[string, string]>): string => `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>${all.map(([p, t]) => `<Override PartName="/${p}" ContentType="application/vnd.openxmlformats-officedocument.${t}+xml"/>`).join('')}</Types>`
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64')

export async function pack(parts: Readonly<Record<string, string | Buffer>>): Promise<Buffer> {
  const zip = new JSZip()
  for (const [name, text] of Object.entries(parts)) zip.file(name, text, { createFolders: false })
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}
export async function unpack(bytes: Uint8Array): Promise<Record<string, Buffer>> {
  const zip = await JSZip.loadAsync(bytes)
  return Object.fromEntries(await Promise.all(Object.values(zip.files).filter((f) => !f.dir).map(async (f) => [f.name, await f.async('nodebuffer')] as const)))
}
/** The parts that differ between two files, by name. Everything else is the same byte for byte. */
export async function differing(a: Uint8Array, b: Uint8Array): Promise<string[]> {
  const [x, y] = [await unpack(a), await unpack(b)]
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((n) => !x[n] || !y[n] || !x[n]!.equals(y[n]!)).sort()
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"'
export const run = (text: string, look = ''): string => `<w:r w:rsidR="00A1">${look ? `<w:rPr>${look}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`
export const para = (inside: string, setting = ''): string => `<w:p w:rsidR="00B2" w14:paraId="1A2B3C4D">${setting ? `<w:pPr>${setting}</w:pPr>` : ''}${inside}</w:p>`
const cell = (inside: string, more = ''): string => `<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/>${more}</w:tcPr>${inside}</w:tc>`
const STYLES = `${HEAD}<w:styles ${W}><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Garamond"/><w:sz w:val="23"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/><w:rPr><w:b/></w:rPr></w:style></w:styles>`

export interface WordParts { body: string; header?: string; footer?: string; more?: Readonly<Record<string, string | Buffer>>; rels?: ReadonlyArray<[string, string, string]>; types?: ReadonlyArray<[string, string]> }
export const wordFile = (p: WordParts): Promise<Buffer> => pack({
  '[Content_Types].xml': TYPES([['word/document.xml', 'wordprocessingml.document.main'], ['word/styles.xml', 'wordprocessingml.styles'], ['word/header1.xml', 'wordprocessingml.header'], ['word/footer1.xml', 'wordprocessingml.footer'], ...(p.types ?? [])]),
  '_rels/.rels': RELS([['rId1', 'officeDocument', 'word/document.xml']]),
  'word/document.xml': `${HEAD}<w:document ${W}><w:body>${p.body}<w:sectPr><w:headerReference w:type="default" r:id="rId2"/><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="2800" w:right="1100" w:bottom="1700" w:left="1300" w:header="600" w:footer="500" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  'word/_rels/document.xml.rels': RELS([['rId1', 'styles', 'styles.xml'], ['rId2', 'header', 'header1.xml'], ['rId3', 'footer', 'footer1.xml'], ...(p.rels ?? [])]),
  'word/header1.xml': `${HEAD}<w:hdr ${W}>${p.header ?? para(run('Header'))}</w:hdr>`,
  'word/_rels/header1.xml.rels': RELS([['rId1', 'image', 'media/logo.png']]),
  'word/footer1.xml': `${HEAD}<w:ftr ${W}>${p.footer ?? para(run('Footer'))}</w:ftr>`,
  'word/media/logo.png': PNG,
  'word/styles.xml': STYLES,
  ...p.more,
})

const LOGO = '<w:r><w:drawing><wp:inline><wp:extent cx="900000" cy="450000"/><wp:docPr id="1" name="Logo"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId1"/></pic:blipFill><pic:spPr/></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'

/** A firm's own letter paper: logo on top, address at the foot, blanks for date and receiver, empty lines for the text. */
export const letterhead = (): Promise<Buffer> => wordFile({
  header: para(LOGO + run('Neem Tree Architects', '<w:b/><w:color w:val="8A3B12"/>'), '<w:jc w:val="right"/>'),
  footer: para(run('12 Sample Road, Exampleville') + '<w:r><w:tab/></w:r>' + run('Page ') + '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>'),
  body: para(run('Date: ') + run('{{da') + run('te}}', '<w:b/>'), '<w:jc w:val="right"/>') + para(run('To, {{receiver}}')) + para('') + para('') + para(''),
})

/** A client's tender form as it comes in practice. */
export const tenderForm = (): Promise<Buffer> => {
  const box = (text: string): string => `<w:txbxContent>${para(run(text))}</w:txbxContent>`
  return wordFile({
    header: para(run('Tender No. ') + run('NIT-', '<w:i/>') + run('77/2026')),
    body: [
      para(run('FORM OF ') + run('TENDER', '<w:b/>'), '<w:pStyle w:val="berschrift1"/>'),
      para(run('Name of the bid') + run('der: ') + run('____') + run('________', '<w:b/>')),
      para(run('GST number:') + '<w:r><w:rPr><w:u w:val="single"/></w:rPr><w:tab/></w:r><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:tab/></w:r>'),
      para(run('We, {{bidder}}, offer to do the work for Rs. ……………… (Rupees ................ only).')),
      para(run('बोलीदाता का नाम: ') + run('__________')),
      para(run('☐', '<w:rFonts w:ascii="MS Gothic"/>') + run(' Registered contractor   ') + run('☐') + run(' Joint venture')),
      `<w:sdt><w:sdtPr><w:alias w:val="Date of bid"/><w:id w:val="77"/><w:showingPlcHdr/><w:text/></w:sdtPr><w:sdtContent>${para('<w:r><w:rPr><w:rStyle w:val="PlaceholderText"/></w:rPr><w:t>Click here to enter text.</w:t></w:r>')}</w:sdtContent></w:sdt>`,
      para(run('Class: ') + `<w:sdt><w:sdtPr><w:alias w:val="Class"/><w:showingPlcHdr/><w:dropDownList><w:listItem w:displayText="Class A" w:value="A"/><w:listItem w:displayText="Class B" w:value="B"/></w:dropDownList></w:sdtPr><w:sdtContent>${run('Choose an item.')}</w:sdtContent></w:sdt>`),
      `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="5000"/></w:tblGrid><w:tr>${cell(para(run('Registered office'))) + cell(para('', '<w:spacing w:after="0"/><w:rPr><w:sz w:val="19"/></w:rPr>'))}</w:tr><w:tr>${cell(para(run('Contact phone'))) + cell(para(''))}</w:tr></w:tbl>`,
      para(run('Similar works done')),
      `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol/><w:gridCol/><w:gridCol/></w:tblGrid><w:tr>${['No.', 'Work', 'Value'].map((t) => cell(para(run(t, '<w:b/>')))).join('')}</w:tr>${`<w:tr>${cell(para('')) + cell(para('')) + cell(para('', '<w:jc w:val="right"/>'))}</w:tr>`.repeat(3)}</w:tbl>`,
      `<w:p><mc:AlternateContent><mc:Choice Requires="wps"><w:r><w:drawing><wps:txbx>${box('Seal of {{bidder}}')}</wps:txbx></w:drawing></w:r></mc:Choice><mc:Fallback><w:r><w:pict><v:textbox>${box('Seal of {{bidder}}')}</v:textbox></w:pict></w:r></mc:Fallback></mc:AlternateContent></w:p>`,
      para(run('_______________')), para(run('(Signature of the bidder)')),
    ].join(''),
  })
}

const X = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const C = 'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
export const BOQ_ITEMS: ReadonlyArray<[string, string, number, number]> = [['Excavation in ordinary soil', 'cum', 120, 450], ['PCC 1:4:8 below footings', 'cum', 30, 5200], ['ईंट की चिनाई', 'cum', 85, 6800], ['Steel reinforcement', 'kg', 4200, 78.5]]
/** A priced list of works: a joined title, shared formulas, a total, a chart, a hidden sheet of rates, colours by rule, a list to choose from, notes, print settings. */
export async function pricedBoq(o: { protect?: boolean; plusTotal?: boolean } = {}): Promise<Buffer> {
  const words = ['Bill of Quantities', 'No.', 'Item', 'Unit', 'Qty', 'Rate', 'Amount', ...BOQ_ITEMS.flatMap(([a, b]) => [a, b]), 'Total', 'GST 18%', 'Grand total', 'Client: {{client}}', 'Prepared by:', 'Markup']
  const s = (r: string, w: string, k: number): string => `<c r="${r}" s="${k}" t="s"><v>${words.lastIndexOf(w)}</v></c>`
  const sum = BOQ_ITEMS.reduce((n, [, , q, p]) => n + q * p, 0)
  const items = BOQ_ITEMS.map(([name, unit, q, p], i) => { const r = 5 + i; return `<row r="${r}" spans="1:6" ht="21" customHeight="1"><c r="A${r}" s="2"><v>${i + 1}</v></c>${s(`B${r}`, name, 3)}${s(`C${r}`, unit, 3)}<c r="D${r}" s="4"><v>${q}</v></c><c r="E${r}" s="5"><v>${p}</v></c><c r="F${r}" s="5">${i === 0 ? '<f t="shared" ref="F5:F8" si="0">D5*E5</f>' : '<f t="shared" si="0"/>'}<v>${q * p}</v></c></row>` }).join('')
  const sheet = `${HEAD}<worksheet ${X}><sheetPr><tabColor rgb="FF8A3B12"/></sheetPr><dimension ref="A1:F13"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="6" customWidth="1"/><col min="2" max="2" width="42" customWidth="1"/></cols><sheetData><row r="1" ht="30" customHeight="1">${s('A1', 'Bill of Quantities', 1)}<c r="B1" s="1"/><c r="C1" s="1"/><c r="D1" s="1"/><c r="E1" s="1"/><c r="F1" s="1"/></row><row r="2">${s('A2', 'Client: {{client}}', 0)}</row><row r="4">${['No.', 'Item', 'Unit', 'Qty', 'Rate', 'Amount'].map((w, i) => s(`${'ABCDEF'[i]}4`, w, 1)).join('')}</row>${items}<row r="9">${s('B9', 'Total', 6)}<c r="F9" s="6"><f>${o.plusTotal ? 'F5+F6+F7+F8' : 'SUM(F5:F8)'}</f><v>${sum}</v></c></row><row r="10">${s('B10', 'GST 18%', 6)}<c r="F10" s="6"><f>F9*18%</f><v>${sum * 0.18}</v></c></row><row r="11">${s('B11', 'Grand total', 6)}<c r="F11" s="6"><f>F9+F10</f><v>${sum * 1.18}</v></c></row><row r="13">${s('A13', 'Prepared by:', 0)}</row></sheetData>${o.protect ? '<sheetProtection sheet="1" objects="1"/>' : ''}<mergeCells count="2"><mergeCell ref="A1:F1"/><mergeCell ref="B11:E11"/></mergeCells><conditionalFormatting sqref="F5:F8"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>500000</formula></cfRule></conditionalFormatting><dataValidations count="1"><dataValidation type="list" allowBlank="1" sqref="C5:C8"><formula1>"cum,kg,sqm"</formula1></dataValidation></dataValidations><printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.8" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" scale="88" orientation="landscape"/><headerFooter><oddFooter>&amp;LPriced offer&amp;RPage &amp;P</oddFooter></headerFooter><drawing r:id="rId1"/><legacyDrawing r:id="rId2"/></worksheet>`
  const rates = `${HEAD}<worksheet ${X}><sheetData><row r="1">${s('A1', 'Markup', 0)}<c r="B1"><v>1.1</v></c><c r="C1"><f>BOQ!F11*B1</f><v>${sum * 1.18 * 1.1}</v></c></row></sheetData></worksheet>`
  const points = (v: ReadonlyArray<string | number>): string => `<c:ptCount val="${v.length}"/>${v.map((x, i) => `<c:pt idx="${i}"><c:v>${x}</c:v></c:pt>`).join('')}`
  const chart = `${HEAD}<c:chartSpace ${C}><c:chart><c:plotArea><c:barChart><c:barDir val="col"/><c:ser><c:idx val="0"/><c:order val="0"/><c:cat><c:strRef><c:f>BOQ!$B$5:$B$8</c:f><c:strCache>${points(BOQ_ITEMS.map((i) => i[0]))}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>BOQ!$F$5:$F$8</c:f><c:numCache><c:formatCode>#,##0.00</c:formatCode>${points(BOQ_ITEMS.map((i) => i[2] * i[3]))}</c:numCache></c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`
  const font = (more = ''): string => `<font>${more}<sz val="11"/><name val="Calibri"/></font>`
  const xf = (id: number, f: number, fill = 0): string => `<xf numFmtId="${id}" fontId="${f}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1"/>`
  return pack({
    '[Content_Types].xml': TYPES([['xl/workbook.xml', 'spreadsheetml.sheet.main'], ['xl/worksheets/sheet1.xml', 'spreadsheetml.worksheet'], ['xl/worksheets/sheet2.xml', 'spreadsheetml.worksheet'], ['xl/styles.xml', 'spreadsheetml.styles'], ['xl/sharedStrings.xml', 'spreadsheetml.sharedStrings'], ['xl/drawings/drawing1.xml', 'drawing'], ['xl/charts/chart1.xml', 'drawingml.chart'], ['xl/comments1.xml', 'spreadsheetml.comments'], ['xl/calcChain.xml', 'spreadsheetml.calcChain']]),
    '_rels/.rels': RELS([['rId1', 'officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml': `${HEAD}<workbook ${X}><sheets><sheet name="BOQ" sheetId="1" r:id="rId1"/><sheet name="Rates" sheetId="2" state="hidden" r:id="rId2"/></sheets><definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">BOQ!$A$1:$F$13</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">BOQ!$4:$4</definedName><definedName name="GrandTotal">BOQ!$F$11</definedName></definedNames><calcPr calcId="191029"/></workbook>`,
    'xl/_rels/workbook.xml.rels': RELS([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'worksheet', 'worksheets/sheet2.xml'], ['rId3', 'styles', 'styles.xml'], ['rId4', 'sharedStrings', 'sharedStrings.xml'], ['rId5', 'calcChain', 'calcChain.xml']]),
    'xl/worksheets/sheet1.xml': sheet,
    'xl/worksheets/_rels/sheet1.xml.rels': RELS([['rId1', 'drawing', '../drawings/drawing1.xml'], ['rId2', 'vmlDrawing', '../drawings/vmlDrawing1.vml'], ['rId3', 'comments', '../comments1.xml']]),
    'xl/worksheets/sheet2.xml': rates,
    'xl/sharedStrings.xml': `${HEAD}<sst ${X.split(' xmlns:r')[0]} count="${words.length}" uniqueCount="${words.length}">${words.map((w) => `<si><t>${w}</t></si>`).join('')}</sst>`,
    'xl/styles.xml': `${HEAD}<styleSheet ${X.split(' xmlns:r')[0]}><numFmts count="1"><numFmt numFmtId="164" formatCode="[&gt;=10000000]##\\,##\\,##\\,##0.00;[&gt;=100000]##\\,##\\,##0.00;##,##0.00"/></numFmts><fonts count="2">${font()}${font('<b/>')}</fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF4E3D7"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="7">${xf(0, 0)}${xf(0, 1, 2)}${xf(1, 0)}${xf(0, 0)}${xf(4, 0)}${xf(164, 0)}${xf(164, 1)}</cellXfs><dxfs count="1"><dxf><font><color rgb="FFC00000"/></font></dxf></dxfs></styleSheet>`,
    'xl/drawings/drawing1.xml': `${HEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" ${C}><xdr:twoCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>14</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>6</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>30</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`,
    'xl/drawings/_rels/drawing1.xml.rels': RELS([['rId1', 'chart', '../charts/chart1.xml']]),
    'xl/drawings/vmlDrawing1.vml': '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:x="urn:schemas-microsoft-com:office:excel"><v:shape id="_x0000_s1025"><br><x:ClientData ObjectType="Note"><x:Anchor>6, 15, 8, 2, 8, 15, 12, 4</x:Anchor><x:Row>8</x:Row><x:Column>5</x:Column></x:ClientData></v:shape></xml>',
    'xl/charts/chart1.xml': chart,
    'xl/comments1.xml': `${HEAD}<comments ${X.split(' xmlns:r')[0]}><authors><author>Office</author></authors><commentList><comment ref="F9" authorId="0"><text><t>Check before sending</t></text></comment></commentList></comments>`,
    'xl/calcChain.xml': `${HEAD}<calcChain ${X.split(' xmlns:r')[0]}><c r="F11" i="1"/></calcChain>`,
  })
}

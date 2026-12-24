/** Real charts in a made Excel file: they draw the cells, so they follow when somebody changes a figure. */
import { esc } from './parts.mjs'

const C = 'http://schemas.openxmlformats.org/drawingml/2006/chart'
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
export const COLOURS = ['1F4E79', 'C55A11', '548235', 'BF9000', '7030A0', '2E75B6', '843C0C', '7F7F7F']

const words = (text, size, bold) => `<c:tx><c:rich><a:bodyPr/><a:p><a:pPr><a:defRPr sz="${size}" b="${bold ? 1 : 0}"/></a:pPr><a:r><a:rPr lang="en-IN" sz="${size}" b="${bold ? 1 : 0}"/><a:t>${esc(text)}</a:t></a:r></a:p></c:rich></c:tx>`
const texts = (cells) => `<c:strCache><c:ptCount val="${cells.length}"/>${cells.map((t, i) => `<c:pt idx="${i}"><c:v>${esc(t)}</c:v></c:pt>`).join('')}</c:strCache>`
const figures = (cells) => `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${cells.length}"/>${cells.map((n, i) => (n === null ? '' : `<c:pt idx="${i}"><c:v>${n}</c:v></c:pt>`)).join('')}</c:numCache>`
const fill = (colour) => `<a:solidFill><a:srgbClr val="${colour}"/></a:solidFill>`

function drawn(chart) {
  const pie = chart.kind === 'pie'
  const line = chart.kind === 'line'
  const rows = chart.rows.map((r, i) => {
    const colour = COLOURS[i % COLOURS.length]
    const look = pie ? r.cells.map((_, k) => `<c:dPt><c:idx val="${k}"/><c:bubble3D val="0"/><c:spPr>${fill(COLOURS[k % COLOURS.length])}</c:spPr></c:dPt>`).join('') : ''
    return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${r.head ? `<c:tx><c:strRef><c:f>${esc(r.head.at)}</c:f>${texts([r.head.text])}</c:strRef></c:tx>` : ''}${pie ? '' : `<c:spPr>${line ? `<a:ln w="28575">${fill(colour)}</a:ln>` : fill(colour)}</c:spPr>`}${line ? '<c:marker><c:symbol val="circle"/><c:size val="5"/></c:marker>' : pie ? '' : '<c:invertIfNegative val="0"/>'}${look}${pie ? '<c:dLbls><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="1"/><c:showBubbleSize val="0"/></c:dLbls>' : ''}<c:cat><c:strRef><c:f>${esc(chart.names.at)}</c:f>${texts(chart.names.cells)}</c:strRef></c:cat><c:val><c:numRef><c:f>${esc(r.at)}</c:f>${figures(r.cells)}</c:numRef></c:val>${line ? '<c:smooth val="0"/>' : ''}</c:ser>`
  }).join('')
  if (pie) return `<c:pieChart><c:varyColors val="1"/>${rows}<c:firstSliceAng val="0"/></c:pieChart>`
  const axes = '<c:axId val="111111111"/><c:axId val="222222222"/>'
  const flat = chart.kind === 'bar'
  const body = line ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${rows}<c:marker val="1"/>${axes}</c:lineChart>` : `<c:barChart><c:barDir val="${flat ? 'bar' : 'col'}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${rows}<c:gapWidth val="80"/>${axes}</c:barChart>`
  // Lying columns are drawn from below: turned round, the first name stands on top as in the sheet.
  const names = `<c:catAx><c:axId val="111111111"/><c:scaling><c:orientation val="${flat ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${flat ? 'l' : 'b'}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:crossAx val="222222222"/><c:crosses val="autoZero"/></c:catAx>`
  const values = `<c:valAx><c:axId val="222222222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${flat ? 'b' : 'l'}"/><c:majorGridlines><c:spPr><a:ln w="6350">${fill('D9D9D9')}</a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="#,##0.##" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="111111111"/><c:crosses val="${flat ? 'max' : 'autoZero'}"/></c:valAx>`
  return body + names + values
}
const chartPart = (chart) => `${HEAD}<c:chartSpace xmlns:c="${C}" xmlns:a="${A}" xmlns:r="${R}"><c:roundedCorners val="0"/><c:chart>${chart.title ? `<c:title>${words(chart.title, 1300, true)}<c:overlay val="0"/></c:title>` : ''}<c:autoTitleDeleted val="${chart.title ? 0 : 1}"/><c:plotArea><c:layout/>${drawn(chart)}</c:plotArea>${chart.kind === 'pie' || chart.rows.length > 1 ? '<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>' : ''}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`

/** Beside the table, one below the other: 9 columns wide, 17 rows high. */
const spot = (n, col, id) => `<xdr:twoCellAnchor><xdr:from><xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${1 + n * 18}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${col + 9}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${18 + n * 18}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${n + 2}" name="Chart ${n + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${C}"><c:chart xmlns:c="${C}" r:id="${id}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`

/** `sheets`: in the order of the file, each with `charts` made ready and how many columns it has. */
export async function putCharts(zip, sheets) {
  let no = 0
  const kinds = []
  for (const [i, s] of sheets.entries()) {
    if (!s.charts?.length) continue
    const mine = s.charts.map((c) => { no++; zip.file(`xl/charts/chart${no}.xml`, chartPart(c)); kinds.push(`<Override PartName="/xl/charts/chart${no}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`); return no })
    const d = `drawing${i + 1}.xml`
    zip.file(`xl/drawings/${d}`, `${HEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="${A}" xmlns:r="${R}">${mine.map((_, n) => spot(n, s.cols + 1, `rId${n + 1}`)).join('')}</xdr:wsDr>`)
    zip.file(`xl/drawings/_rels/${d}.rels`, `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${mine.map((c, n) => `<Relationship Id="rId${n + 1}" Type="${R}/chart" Target="../charts/chart${c}.xml"/>`).join('')}</Relationships>`)
    zip.file(`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/drawing" Target="../drawings/${d}"/></Relationships>`)
    kinds.push(`<Override PartName="/xl/drawings/${d}" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`)
    const name = `xl/worksheets/sheet${i + 1}.xml`
    zip.file(name, (await zip.file(name).async('string')).replace('</worksheet>', `<drawing xmlns:r="${R}" r:id="rId1"/></worksheet>`))
  }
  if (kinds.length > 0) zip.file('[Content_Types].xml', (await zip.file('[Content_Types].xml').async('string')).replace('</Types>', `${kinds.join('')}</Types>`))
}

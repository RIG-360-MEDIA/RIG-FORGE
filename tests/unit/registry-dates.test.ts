// Client brief step 1 (B7, I-5): real dates from the title page, English and
// Hindi; file and folder names only as a marked estimate.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { dateInName, documentDate, formatDate, isEstimated, parseTitlePageDates } from '../../lib/registry/dates'

const TODAY = new Date('2026-12-08T00:00:00Z')

const UK_GO_HINDI = `उत्तराखण्ड शासन
आवास अनुभाग-2
संख्या: 47/V-2/2022-55(आ0)/2016 टी0सी0
देहरादून: दिनांक ०७ जनवरी, २०२२
अधिसूचना
उत्तराखण्ड नगर एवं ग्राम नियोजन तथा विकास अधिनियम, 1973 की धारा 57 के अधीन शक्ति का प्रयोग करके,
शासनादेश संख्या 1567/V-2/2016 दिनांक 30.06.2016 के क्रम में भवन निर्माण एवं विकास उपविधि में निम्नलिखित संशोधन करते हैं।`

const UK_BYLAWS_ENGLISH = `GOVERNMENT OF UTTARAKHAND
HOUSING SECTION-2
Notification No. 1567/V-2/2016-55(Housing)/2016 dated 30 June, 2016
In supersession of Notification No. 812/V/2011 dated 12.04.2011, the Governor is pleased to make the
Uttarakhand Building Construction and Development Bye-laws, 2016, which shall come into force with effect from 01.07.2016.`

const GAZETTE_HINDI = `रजिस्ट्रेशन नम्बर-एसएसपी/एल0-एनपी-04/2019-21
उत्तराखण्ड गजट
असाधारण
विधायी परिशिष्ट
देहरादून, शुक्रवार, 22 मार्च, 2019 ई0
चैत्र 01, 1941 शक सम्वत्
उत्तराखण्ड शासन
भवन निर्माण एवं विकास उपविधि (संशोधन), 2019`

const UP_ENGLISH = `Uttar Pradesh Building Construction and Development Bye-laws, 2025
Government Order No. 1243/8-3-2025-112 Vividh/2025 Lucknow, Dated: April 16, 2025
Housing and Urban Planning Section-3`

test('B7: Hindi G.O. title page: own date in Devanagari digits, the earlier G.O. it follows is a reference', () => {
  const d = parseTitlePageDates(UK_GO_HINDI, TODAY)
  assert.equal(d.effectiveFrom, '2022-01-07')
  assert.equal(d.dateSource, 'title_page')
  const ref = d.findings.find((f) => f.date === '2016-06-30')
  assert.equal(ref?.kind, 'reference')
  assert.match(d.evidence ?? '', /07 जनवरी, 2022/)
})

test('B7: English bylaws: "with effect from" wins; the superseded notification is a reference; number kept', () => {
  const d = parseTitlePageDates(UK_BYLAWS_ENGLISH, TODAY)
  assert.equal(d.effectiveFrom, '2016-07-01')
  assert.equal(d.notificationNo, '1567/V-2/2016-55(Housing)/2016')
  assert.equal(d.findings.find((f) => f.date === '2011-04-12')?.kind, 'reference')
  assert.equal(d.findings.find((f) => f.date === '2016-06-30')?.kind, 'notification')
})

test('B7: gazette header date, never the Saka-era date', () => {
  const d = parseTitlePageDates(GAZETTE_HINDI, TODAY)
  assert.equal(d.effectiveFrom, '2019-03-22')
  assert.equal(d.gazetteDate, '2019-03-22')
  assert.equal(d.dateSource, 'gazette_ref')
  assert.ok(!d.findings.some((f) => f.date.startsWith('1941')))
})

test('B7: "Dated: April 16, 2025" after a G.O. number', () => {
  const d = parseTitlePageDates(UP_ENGLISH, TODAY)
  assert.equal(d.effectiveFrom, '2025-04-16')
  assert.equal(d.findings[0]?.kind, 'government_order')
  assert.equal(d.notificationNo, '1243/8-3-2025-112')
})

test('B7: as amended up to: the compiled edition takes the latest amendment date', () => {
  const d = parseTitlePageDates('MDDA Building Bye-laws (as amended up to 15.03.2023). Notification dated 30.06.2016.', TODAY)
  assert.equal(d.effectiveFrom, '2023-03-15')
})

test('B7: impossible, future and bare-year dates are not dates', () => {
  assert.equal(parseTitlePageDates('dated 31.02.2020', TODAY).effectiveFrom, null)
  assert.equal(parseTitlePageDates('Notification dated 01.01.2031', TODAY).effectiveFrom, null)
  assert.equal(parseTitlePageDates('Building Bye-laws 2011, Master Plan 2041', TODAY).effectiveFrom, null)
  assert.equal(parseTitlePageDates('Table 3.2.2016 plot', TODAY).effectiveFrom, null)
})

test('B7: two-digit years only right after "dated" / "दिनांक"', () => {
  assert.equal(parseTitlePageDates('G.O. No. 12 dated 7.1.22', TODAY).effectiveFrom, '2022-01-07')
  assert.equal(parseTitlePageDates('rows 7.1.22 and 8.2.23', TODAY).effectiveFrom, null)
})

test('B7: file and folder names are estimates, in that order', () => {
  assert.equal(dateInName('G-O-07-01-2022.pdf', TODAY), '2022-01-07')
  assert.equal(dateInName('20250416-Bylaws.pdf', TODAY), '2025-04-16')
  const byFile = documentDate('/By_Laws/MDDA/G-O-07-01-2022.pdf', '', TODAY)
  assert.deepEqual([byFile.effectiveFrom, byFile.dateSource], ['2022-01-07', 'file_name_estimated'])
  const byYear = documentDate('/By_Laws/MDDA/MDDA Building Bye-laws 2011.pdf', 'no dates here', TODAY)
  assert.deepEqual([byYear.effectiveFrom, byYear.year, byYear.dateSource], [null, 2011, 'file_name_estimated'])
  const byFolder = documentDate('/By_Laws/UK notified 2025/zoning.pdf', '', TODAY)
  assert.deepEqual([byFolder.year, byFolder.dateSource], [2025, 'folder_estimated'])
  assert.ok(isEstimated(byFolder.dateSource) && !isEstimated('title_page'))
  // The title page wins over a misleading folder.
  const page = documentDate('/By_Laws/Master Plan 2025/old-go.pdf', 'शासनादेश संख्या 12/आठ दिनांक 12.05.2014', TODAY)
  assert.deepEqual([page.effectiveFrom, page.dateSource], ['2014-05-12', 'title_page'])
  const none = documentDate('/By_Laws/misc/rules.pdf', '', TODAY)
  assert.equal(none.dateSource, null)
})

test('formatDate: English and Hindi', () => {
  assert.equal(formatDate('2022-01-07'), '07 Jan 2022')
  assert.equal(formatDate('2022-01-07', true), '07 जनवरी 2022')
})

test('B7: a date in the prose (no marker) or one the page quotes about another document is not the document date', () => {
  assert.equal(parseTitlePageDates('The Prime Minister, in his address to Parliament on 9th June, 2014 announced the mission.', TODAY).effectiveFrom, null)
  assert.equal(parseTitlePageDates('Amendment to the Affordable Housing Policy-2013 published vide notification dated 19th August 2013.', TODAY).effectiveFrom, null)
  assert.equal(parseTitlePageDates('In partial modification of notification no 2159/77 dated 20 December, 2010, the following is notified.', TODAY).effectiveFrom, null)
  const amend = parseTitlePageDates('Notification No. 8/5/2 dated 28.03.2016. In modification of notification dated 19.08.2013 ...', TODAY)
  assert.equal(amend.effectiveFrom, '2016-03-28')
})

test('B7: a G.O. letter head date wins over the earlier G.O.s its body cites; file numbers are not dates', () => {
  const go = `संख्या- 54-2/21/55(आ0)/2006 टी0सी0-1
देहरादून, दिनांक: 07 जनवरी, 2022
अधिसूचना
भवन निर्माण एवं विकास उपविधि संशोधन, 2021 आवास विभाग के शासनादेश संख्या-888 / 5-2/2013-55(आ0) / 2006-टी0सी0, दिनांक: 12.06.2015 एवं
इस संबंध में शासनादेश संख्या-39 / 4-2/2019-55(आ0) / 2006-टी0सी0, दिनांकः 05 फरवरी, 2019 तथा शासनादेश संख्या-1037 / 5-2/55(आ0)/2006-टी0सी0, दिनांक: 26 अगस्त, 2019 के द्वारा`
  const d = parseTitlePageDates(go, TODAY)
  assert.equal(d.effectiveFrom, '2022-01-07')
  assert.ok(!d.findings.some((f) => f.date === '2013-02-05'), JSON.stringify(d.findings))
  assert.equal(d.findings.find((f) => f.date === '2019-08-26')?.kind, 'reference')
})

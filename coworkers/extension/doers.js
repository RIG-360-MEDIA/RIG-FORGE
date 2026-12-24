/** Every command a coworker's step can give this browser, by name. The same list for the person's Chrome and the own browser. */
import { look, readOnly, submit } from './forms.js'
import * as site from './site.js'

export const DOERS = {
  'forms.look': look, 'forms.submit': submit, 'page.read': readOnly,
  'site.open': site.openSite, 'site.here': site.hereOn, 'site.look': site.lookSite, 'site.press': site.pressOn, 'site.type': site.typeInto, 'site.search': site.searchOn, 'site.choose': site.chooseOn, 'site.escape': site.escapeOn, 'site.see': site.seeOn, 'site.near': site.nearOn, 'site.pressat': site.pressAt, 'site.next': site.nextOn,
  'site.back': site.backOn, 'site.table': site.tableOn, 'site.attach': site.attachPart, 'site.file': site.filePart, 'site.ready': site.readyOn, 'site.same': site.sameOn, 'site.where': site.whereOn,
  'site.send': site.sendOn, 'site.close': site.closeSite, 'site.hands': site.handsOf,
}

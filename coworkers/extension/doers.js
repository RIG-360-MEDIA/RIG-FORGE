/** Every command a coworker's step can give this browser, by name. The same list for the person's Chrome and the own browser. */
import { look, readOnly, submit } from './forms.js'

export const DOERS = { 'forms.look': look, 'forms.submit': submit, 'page.read': readOnly }

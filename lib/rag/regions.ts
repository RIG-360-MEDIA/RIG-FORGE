/**
 * Which Indian state a bylaws document belongs to, from the folder it sits
 * in under By_Laws ("MDDA UTTARAKHAND/...", "UTTAR PRADESH/..."). Documents
 * in no state's folder (NBC, ECSBC, NEC, the design reference books) are
 * national and apply everywhere.
 *
 * Used by the Bylaws tab's State dropdown: with a state chosen, the search
 * covers that state's own documents only: no national documents, no BIS
 * model copies, no other state's (see stateScope, and retrieve in
 * lib/rag/answer.ts).
 *
 * State names count only in folder names: a file name is too loose
 * ("UK(UP_Zamindari...)" is an Uttarakhand bill that names Uttar Pradesh).
 * Cities and authorities (Nainital, Lucknow, ...) count in either.
 */

/** Name shown in the dropdown, and the folder-name pattern that means it.
 * Authority abbreviations are listed only where they are unambiguous. */
export const STATES: Array<[string, RegExp]> = [
  ['Andhra Pradesh', /andhra|\bapcrda\b/],
  ['Arunachal Pradesh', /aruna?chal/], // the NAS folder is "2 Arunchal Pradesh"
  ['Assam', /assam/],
  ['Bihar', /bihar/],
  ['Chhattisgarh', /chh?att?isgarh/],
  ['Delhi', /\bdelhi\b|\bdda\b/],
  ['Goa', /\bgoa\b/],
  ['Gujarat', /gujarat|\bgdcr\b|\bauda\b/],
  ['Haryana', /haryana|\bhuda\b|\bhsvp\b/],
  ['Himachal Pradesh', /himachal/],
  ['Jammu and Kashmir', /jammu|kashmir/],
  ['Jharkhand', /jharkhand/],
  ['Karnataka', /karnataka|\bbbmp\b/],
  ['Kerala', /kerala|\bkmbr\b/],
  ['Madhya Pradesh', /madhya/],
  ['Maharashtra', /maharashtra|\budcpr\b|\bmmrda\b|\bmcgm\b/],
  ['Manipur', /manipur/],
  ['Meghalaya', /meghalaya/],
  ['Mizoram', /mizoram/],
  ['Nagaland', /nagaland/],
  ['Odisha', /odisha|orissa/],
  ['Punjab', /punjab|\bgmada\b/],
  ['Rajasthan', /rajasthan/],
  ['Sikkim', /sikkim/],
  ['Tamil Nadu', /tamil|\bcmda\b/],
  ['Telangana', /telangana|\bhmda\b/],
  ['Tripura', /tripura/],
  ['Uttar Pradesh', /uttar[\s_-]*pradesh|\blda\b/],
  ['Uttarakhand', /uttarakhand|uttaranchal|\bmdda\b|dehra[\s_-]*dun/],
  ['West Bengal', /bengal|\bkmda\b/],
  ['Chandigarh', /chandigarh/],
  ['Puducherry', /puducherry|pondicherry/],
  ['Ladakh', /ladakh/],
  ['Dadra and Nagar Haveli and Daman and Diu', /dadra|\bdaman\b/], // not "andaman"
  ['Lakshadweep', /lakshadweep/],
  ['Andaman and Nicobar Islands', /andaman|nicobar/],
]

/**
 * BIS "Standardized Development and Building Regulations, 2023" (SP 73): a
 * model based on the NBC that BIS offers each state to adopt, one copy per
 * state with only the cover changed. Not the bylaws in force: a state's own
 * bylaws (MDDA, ...) always rank above it, and answers say it is a model.
 */
const BIS_MODEL = /standardi[sz]ed[\s_-]*development[\s_-]*(?:and|&)[\s_-]*building[\s_-]*regulations|(?<![a-z])sp[\s_-]*73(?:[\s_:-]*2023|(?!\d))/i

/** A BIS model regulation (any state's copy, or the national master). */
export function isModelRegulation(pathOrName: string): boolean {
  return BIS_MODEL.test(pathOrName)
}

/**
 * Cities and development authorities that belong to one state only. Unlike
 * state names these are also read from file names, for documents left loose
 * in a general folder ("bye laws/Bye-Laws-nlrda,nainital.pdf"), which would
 * otherwise count as national and turn up in every state's search.
 */
export const PLACES: Array<[string, RegExp]> = [
  ['Uttarakhand', /nainital|\bnlrda\b|dehra[\s.]*dun|\bd[\s.]*dun\b|\bddun\b|\bdoon\b|mus+o+r+i+e|mas+o+r+i+e|haridwar|\bhrda\b|rishikesh|roorkee|haldwani|almora|kashipur|rudrapur|udham[\s]*singh|pithoragarh|uttarkashi|tehri|chamoli|kotdwar|badrinath|kedarnath|\bsidcul\b/],
  ['Uttar Pradesh', /lucknow|\bnoida\b|ghaziabad|kanpur|varanasi|prayagraj|allahabad|meerut|moradabad|muradabad|bareilly|gorakhpur|aligarh|saharanpur|\bupavp\b|\bupsida\b/],
]

/** Folder or file name, lowercased, with "_" and "-" as spaces so \b works
 * on "MDDA_UTTARAKHAND" and "Bye-Laws-nlrda,nainital". */
function plain(name: string): string {
  return name.toLowerCase().replace(/[_-]+/g, ' ')
}

function placeOf(n: string): string | null {
  for (const [state, re] of PLACES) if (re.test(n)) return state
  return null
}

/**
 * Two-letter state abbreviations, read last and guarded (gap B4): "Set up"
 * was read as UP, and "MP 2041 Dehradun" (Master Plan 2041) as Madhya
 * Pradesh. Full state names, authorities and cities are checked first, so a
 * folder naming Dehradun is Uttarakhand whatever else it says. Stopgap until
 * the document registry (P1) records each document's state.
 */
const VERB_BEFORE = String.raw`(?<!\b(?:set|setting|sign|signed|back|backed|pick|make|built|build|start|started|follow|clean|look|catch|grade|bring|line|lined|sum|top|pop|warm|wind|break|speed|tie|team)\s)`
export const ABBREVIATIONS: Array<[string, RegExp]> = [
  ['Uttar Pradesh', new RegExp(String.raw`${VERB_BEFORE}\bup\b(?!\s*(?:to|till|until|front|side)\b)`)],
  // "MP 2041", "MPD 2021": a master plan with its horizon year, not Madhya Pradesh.
  ['Madhya Pradesh', /(?<!master\s)\bmp\b(?!\s*(?:19|20)\d{2})/],
  // "5 HP pump": horsepower.
  ['Himachal Pradesh', /(?<!\d\s?)\bhp\b/],
]

/** The state a folder name stands for, or null. */
export function stateOfFolder(name: string): string | null {
  const n = plain(name)
  for (const [state, re] of STATES) if (re.test(n)) return state
  const place = placeOf(n)
  if (place) return place
  for (const [state, re] of ABBREVIATIONS) if (re.test(n)) return state
  return null
}

/** The state of a document, or null for a national one. The innermost
 * folder naming a state (or one of its cities) wins; failing that, a city
 * or authority in the file name. State names in file names are not read:
 * "UK(UP_Zamindari...)" is an Uttarakhand bill that names Uttar Pradesh. */
export function stateOfPath(path: string): string | null {
  const parts = path.split('/').filter(Boolean)
  const folders = parts.slice(0, -1)
  for (let i = folders.length - 1; i >= 0; i--) {
    const s = stateOfFolder(folders[i]!)
    if (s) return s
  }
  return placeOf(plain(parts[parts.length - 1] ?? ''))
}

/** The states that have documents, sorted, for the dropdown. */
export function statesOf(paths: string[]): string[] {
  return [...new Set(paths.map(stateOfPath).filter((s): s is string => s !== null))].sort()
}

/** A state's own documents: its bylaws, development authority regulations
 * and government orders. Not its copy of the BIS model, which is a central
 * model offered to the state, not the state's rules. */
function isOwnDocument(path: string, state: string): boolean {
  return stateOfPath(path) === state && !isModelRegulation(path)
}

/**
 * What a search with `state` chosen covers: that state's own documents
 * ONLY. No national document (NBC, MBBL, ECBC, reference books, loose files
 * in no state's folder), no BIS model regulations (the state's copy
 * included), and no other state's documents. A state with none of its own
 * gets an empty scope, which finds nothing: it never widens.
 */
export function stateScope(
  paths: string[],
  state: string,
  includeCentral: boolean = stateIncludesCentral(),
): { paths: string[]; preferred: Set<string> } {
  const own = paths.filter((p) => isOwnDocument(p, state))
  // RAG_STATE_INCLUDES_CENTRAL: a state with documents also searches the
  // central (national) ones, but its own still rank first (preferred). A
  // state with none of its own stays empty: the flag never widens it.
  if (includeCentral && own.length) return { paths: [...own, ...paths.filter(isCentralDocument)], preferred: new Set(own) }
  return { paths: own, preferred: new Set(own) }
}

/**
 * RAG_STATE_INCLUDES_CENTRAL (default off; on = 1/true): a state search also
 * covers the central documents (NBC, TCPO MBBL, ECBC ...), labelled as such,
 * for rules the state bylaws only refer to. Off keeps the state's own
 * documents only.
 */
export function stateIncludesCentral(env: Record<string, string | undefined> = process.env): boolean {
  const v = env.RAG_STATE_INCLUDES_CENTRAL?.trim().toLowerCase()
  return v === '1' || v === 'true'
}

/** The states with documents of their own (not just a BIS model copy), sorted. */
export function statesWithOwnDocuments(paths: string[]): string[] {
  return statesOf(paths.filter((p) => !isModelRegulation(p)))
}

/** Folders that hold national documents ("NBCs", "National Master Document",
 * a "CENTRAL" folder made for them). */
const CENTRAL_FOLDER = /\bnbcs?\b|\bnational\b|\bcentral\b/
/** File names of national codes and regulations: the NBC (SP 7), the TCPO
 * Model Building Bye-Laws, ECBC/ECSBC, the National Electrical Code, URDPFI,
 * Indian Standards (IS 456), the harmonised accessibility guidelines, NDMA,
 * CPWD, MoHUA and TCPO documents. */
const CENTRAL_NAME = /\bnbc\b|national building code|\bsp[\s:]*7\b|\bmbbl\b|model building bye|\becs?bc\b|energy conservation (?:and sustainable )?building code|\bnec\b|national electrical code|\burdpfi\b|\bis[\s:]*\d{3,5}\b|harmoni[sz]ed guidelines|\bndma\b|\bcpwd\b|\bmohua\b|\btcpo\b/

/**
 * A central (national) document: in no state's folder, and recognised as
 * national by its folder or its name (CENTRAL_FOLDER, CENTRAL_NAME), or the
 * BIS model's national master. A loose file that is neither (a state G.O. or
 * bill left in By_Laws, a design reference book) is NOT central: it is
 * searched with "All states", never presented as a central rule. Put a
 * central document in a "CENTRAL" folder to have it counted.
 */
export function isCentralDocument(path: string): boolean {
  if (stateOfPath(path) !== null) return false
  if (isModelRegulation(path)) return true // the national master; state copies have a state
  const parts = path.split('/').filter(Boolean)
  return parts.slice(0, -1).some((f) => CENTRAL_FOLDER.test(plain(f))) || CENTRAL_NAME.test(plain(parts[parts.length - 1] ?? ''))
}

/** The Central tab: central documents only, no state's. */
export function centralScope(paths: string[]): { paths: string[]; preferred: Set<string> } {
  return { paths: paths.filter(isCentralDocument), preferred: new Set() }
}

/**
 * The Bylaws tab with "All states": every state's own documents and any
 * file that is not central. Never a central document (those are the Central
 * tab's) and never a BIS model copy (a central model, one per state).
 */
export function allStatesOnlyScope(paths: string[]): { paths: string[]; preferred: Set<string> } {
  return { paths: paths.filter((p) => !isCentralDocument(p) && !isModelRegulation(p)), preferred: new Set() }
}

/**
 * With no state chosen: every document except the per-state copies of the
 * BIS model, which hold the same text 36 times over and would fill every
 * result list with one passage. The national master stands for them; with
 * no master, the first state copy does. Null when nothing is left out (no
 * filter needed).
 */
export function allStatesScope(paths: string[]): { paths: string[]; preferred: Set<string> } | null {
  const copies = paths.filter((p) => isModelRegulation(p) && stateOfPath(p) !== null).sort()
  if (copies.length <= 1) return null
  const hasMaster = paths.some((p) => isModelRegulation(p) && stateOfPath(p) === null)
  const drop = new Set(hasMaster ? copies : copies.slice(1))
  return { paths: paths.filter((p) => !drop.has(p)), preferred: new Set() }
}

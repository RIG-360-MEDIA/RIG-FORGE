/** Units as they are written in bills of quantities: "Sq.M", "sqm" and "m²" are one unit, "sft" is another. "MT" is not here on purpose: some mean metric tonne, some metre. */
const SAME: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['m²', ['m2', 'sqm', 'sqmt', 'sqmtr', 'sqmtrs', 'sqmeter', 'sqmeters', 'sqmetre', 'sqmetres', 'squaremeter', 'squaremetre', 'squaremeters', 'squaremetres', 'smt', 'वर्गमीटर', 'वर्गमी']],
  ['sq ft', ['sqft', 'sft', 'ft2', 'sqfeet', 'squarefeet', 'squarefoot', 'वर्गफुट', 'वर्गफीट']],
  ['m³', ['m3', 'cum', 'cumt', 'cumtr', 'cubicmeter', 'cubicmetre', 'cubicmeters', 'cubicmetres', 'cmt', 'घनमीटर', 'घनमी']],
  ['cu ft', ['cuft', 'cft', 'ft3', 'cubicfeet', 'cubicfoot', 'घनफुट', 'घनफीट']],
  ['m', ['m', 'mtr', 'mtrs', 'rmt', 'rm', 'rmtr', 'runningmeter', 'runningmetre', 'meter', 'metre', 'meters', 'metres', 'lm', 'मीटर', 'मी']],
  ['ft', ['ft', 'rft', 'feet', 'foot', 'runningfeet', 'फुट', 'फीट']],
  ['mm', ['mm']], ['cm', ['cm']], ['km', ['km', 'kms']],
  ['kg', ['kg', 'kgs', 'kilogram', 'kilograms', 'किलो', 'किग्रा']], ['quintal', ['qtl', 'quintal', 'quintals', 'qntl', 'क्विंटल']], ['tonne', ['mton', 'metricton', 'ton', 'tons', 'tonne', 'tonnes', 'tn', 'टन']],
  ['no.', ['no', 'nos', 'number', 'numbers', 'each', 'ea', 'pc', 'pcs', 'piece', 'pieces', 'unit', 'units', 'नग', 'संख्या']], ['set', ['set', 'sets']], ['pair', ['pair', 'pairs']],
  ['lump sum', ['ls', 'lumpsum', 'lumsum', 'job', 'एकमुश्त']], ['litre', ['l', 'ltr', 'ltrs', 'litre', 'litres', 'liter', 'liters', 'lit', 'लीटर']], ['bag', ['bag', 'bags', 'बोरी']], ['point', ['point', 'points', 'pt', 'pts']],
  ['day', ['day', 'days', 'दिन']], ['month', ['month', 'months', 'माह', 'महीना', 'महीने']], ['hour', ['hr', 'hrs', 'hour', 'hours', 'घंटा', 'घंटे']],
]
const OF = new Map(SAME.flatMap(([unit, ways]) => ways.map((w) => [w.normalize('NFKC'), unit] as const)))

/** Null when the unit is not known: then only its own spelling counts. */
export const unitOf = (written: string): string | null => OF.get(written.normalize('NFKC').toLowerCase().replace(/[\s./()'-]|\bper\b/gu, '')) ?? null

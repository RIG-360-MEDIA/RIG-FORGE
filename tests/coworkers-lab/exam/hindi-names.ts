// How the made-up firms and projects are written in Hindi letters. Written by hand, word by word: a loose match would let
// a wrong name through. A name that is not here counts only as the person typed it.
const WORDS: Readonly<Record<string, readonly string[]>> = {
  Northwind: ['नॉर्थविंड', 'नार्थविंड', 'नॉर्थविन्ड'], Doors: ['डोर्स', 'डोर्ज़', 'डोर्ज'], Sharp: ['शार्प'], Edge: ['एज', 'ऐज'], Glass: ['ग्लास'], Bluebell: ['ब्लूबेल'], Tiles: ['टाइल्स', 'टाईल्स'],
  Granite: ['ग्रेनाइट', 'ग्रैनाइट', 'ग्रेनाईट'], Works: ['वर्क्स'], Sunrise: ['सनराइज', 'सनराइज़', 'सनराईज'], Paints: ['पेंट्स', 'पेन्ट्स', 'पेंटस'], Oakline: ['ओकलाइन', 'ओकलाईन'], Timber: ['टिम्बर', 'टिंबर'],
  Riverbed: ['रिवरबेड'], Stone: ['स्टोन'], Copperleaf: ['कॉपरलीफ', 'कॉपरलीफ़', 'कोपरलीफ'], Lights: ['लाइट्स', 'लाईट्स'],
  Lotus: ['लोटस'], Court: ['कोर्ट'], Banyan: ['बनयान', 'बैनयन', 'बनियन', 'बैनियन'], House: ['हाउस'], Neem: ['नीम'], Residency: ['रेजिडेंसी', 'रेज़िडेंसी', 'रेसिडेंसी', 'रेजीडेंसी', 'रेज़ीडेंसी'], Teak: ['टीक'], Lane: ['लेन'],
  Mango: ['मैंगो', 'मेंगो'], Grove: ['ग्रोव'], Cedar: ['सीडर', 'सेडर', 'सिडार'], Point: ['पॉइंट', 'प्वाइंट', 'पॉइन्ट', 'पोइंट'], Peepal: ['पीपल'], Park: ['पार्क'], Amaltas: ['अमलतास'], Villa: ['विला'],
}
/** The name as it was typed, and every listed way to write it in Hindi. */
export function nameWays(name: string): string[] {
  const parts = name.split(' ').map((w) => WORDS[w])
  if (parts.some((p) => p === undefined)) return [name]
  // Letters with a dot below can be stored in two ways, so both sides are brought to one.
  return [name, ...parts.reduce<string[]>((all, p) => all.flatMap((a) => p!.map((x) => `${a}${a === '' ? '' : ' '}${x}`)), ['']).map((x) => x.normalize('NFC'))]
}

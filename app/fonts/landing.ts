import localFont from 'next/font/local'

// The font files live in this folder, so a build never has to ask Google for them (see README.md here).
// One call for each character set: `unicode-range` lets a browser fetch only the sets a page really uses.

const instrument = localFont({
  src: [
    { path: './files/instrument-serif-latin.woff2', weight: '400', style: 'normal' },
    { path: './files/instrument-serif-latin-italic.woff2', weight: '400', style: 'italic' },
  ],
  display: 'swap',
  adjustFontFallback: 'Times New Roman',
  declarations: [{ prop: 'unicode-range', value: 'U+00??, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }],
})

const instrumentExt = localFont({
  src: [
    { path: './files/instrument-serif-latin-ext.woff2', weight: '400', style: 'normal' },
    { path: './files/instrument-serif-latin-ext-italic.woff2', weight: '400', style: 'italic' },
  ],
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF' }],
})

/** Instrument Serif. The plain letters come last: their name also carries the stand-in font shown while the file loads. */
export const instrumentFamily = [instrumentExt, instrument].map((font) => font.style.fontFamily).join(', ')

const inter = localFont({
  src: [
    { path: './files/inter-latin.woff2', weight: '300 600', style: 'normal' },
  ],
  display: 'swap',
  adjustFontFallback: 'Arial',
  declarations: [{ prop: 'unicode-range', value: 'U+00??, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }],
})

const interExt = localFont({
  src: [
    { path: './files/inter-latin-ext.woff2', weight: '300 600', style: 'normal' },
  ],
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF' }],
})

/** Inter. The plain letters come last: their name also carries the stand-in font shown while the file loads. */
export const interFamily = [interExt, inter].map((font) => font.style.fontFamily).join(', ')

const playfair = localFont({
  src: [
    { path: './files/playfair-display-latin.woff2', weight: '400 900', style: 'normal' },
    { path: './files/playfair-display-latin-italic.woff2', weight: '400 900', style: 'italic' },
  ],
  display: 'swap',
  adjustFontFallback: 'Times New Roman',
  declarations: [{ prop: 'unicode-range', value: 'U+00??, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }],
})

const playfairExt = localFont({
  src: [
    { path: './files/playfair-display-latin-ext.woff2', weight: '400 900', style: 'normal' },
    { path: './files/playfair-display-latin-ext-italic.woff2', weight: '400 900', style: 'italic' },
  ],
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF' }],
})

/** Playfair Display. The plain letters come last: their name also carries the stand-in font shown while the file loads. */
export const playfairFamily = [playfairExt, playfair].map((font) => font.style.fontFamily).join(', ')

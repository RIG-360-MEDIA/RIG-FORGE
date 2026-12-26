import localFont from 'next/font/local'

// The font files live in this folder, so a build never has to ask Google for them (see README.md here).
// One call for each character set: `unicode-range` lets a browser fetch only the sets a page really uses.

const poppins = localFont({
  src: [
    { path: './files/poppins-latin-300.woff2', weight: '300', style: 'normal' },
    { path: './files/poppins-latin-400.woff2', weight: '400', style: 'normal' },
    { path: './files/poppins-latin-500.woff2', weight: '500', style: 'normal' },
    { path: './files/poppins-latin-600.woff2', weight: '600', style: 'normal' },
    { path: './files/poppins-latin-700.woff2', weight: '700', style: 'normal' },
  ],
  display: 'swap',
  adjustFontFallback: 'Arial',
  declarations: [{ prop: 'unicode-range', value: 'U+00??, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }],
})

const poppinsExt = localFont({
  src: [
    { path: './files/poppins-latin-ext-300.woff2', weight: '300', style: 'normal' },
    { path: './files/poppins-latin-ext-400.woff2', weight: '400', style: 'normal' },
    { path: './files/poppins-latin-ext-500.woff2', weight: '500', style: 'normal' },
    { path: './files/poppins-latin-ext-600.woff2', weight: '600', style: 'normal' },
    { path: './files/poppins-latin-ext-700.woff2', weight: '700', style: 'normal' },
  ],
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF' }],
})

const poppinsDevanagari = localFont({
  src: [
    { path: './files/poppins-devanagari-300.woff2', weight: '300', style: 'normal' },
    { path: './files/poppins-devanagari-400.woff2', weight: '400', style: 'normal' },
    { path: './files/poppins-devanagari-500.woff2', weight: '500', style: 'normal' },
    { path: './files/poppins-devanagari-600.woff2', weight: '600', style: 'normal' },
    { path: './files/poppins-devanagari-700.woff2', weight: '700', style: 'normal' },
  ],
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0900-097F, U+1CD0-1CF4, U+1CF7-1CF9, U+200C-200D, U+20A8, U+20B9, U+20F0, U+25CC, U+A830-A839, U+A8E0-A8FF, U+11B00-11B0A' }],
})

/** Poppins. The plain letters come last: their name also carries the stand-in font shown while the file loads. */
export const poppinsFamily = [poppinsExt, poppinsDevanagari, poppins].map((font) => font.style.fontFamily).join(', ')

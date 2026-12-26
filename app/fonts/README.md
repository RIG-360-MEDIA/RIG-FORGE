# Our own copies of the fonts

The app used to fetch these fonts from Google in every build. On 26 December 2026 an answer that Next.js could not read broke the build three times in a day, with no
change in our code. The files in `files/` are the ones Google serves (kept from a build of our practice site), sorted by character set, so a build needs no other website.

- `shell.ts`: Outfit and Bodoni Moda, for every page. `landing.ts`: the three fonts of the first page. `proposal.ts`: Poppins, for printed proposals.
- `latin-ext` holds the rupee sign; `devanagari` holds Hindi. Greek, Cyrillic and Vietnamese letters are left out: the pages that use these fonts have none.
- Do not import from `next/font/google`; a test stops it.
- Licence: SIL Open Font License 1.1, see `OFL.txt`.

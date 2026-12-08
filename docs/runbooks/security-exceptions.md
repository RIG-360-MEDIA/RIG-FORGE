# Security advisory exceptions

CI's security job blocks critical advisories (`pnpm audit --prod --audit-level critical`).
These are ignored in `package.json` (`pnpm.auditConfig.ignoreGhsas`) for the stated reason;
each must be revisited when Next.js is upgraded to 15.5.28 or later (then remove the list).

| Advisory | What | Why it does not apply to Forge | Review |
|---|---|---|---|
| GHSA-p293-qw3h-jr36 | RCE on Windows-hosted servers | Production runs on Render (Linux). Local dev on Windows is not internet-facing. | On Next 15 upgrade |
| GHSA-2xp9-vwfh-vxw4 | RCE in the Image Optimization API (AVIF, libheif/sharp) | `images.unoptimized: true` in next.config.mjs turns the optimizer off; the app uses no `next/image`; `sharp` is not installed. | On Next 15 upgrade |
| GHSA-2464-fhr4-w9xw | RCE in the Image Optimization API (SVG, glibc) | Same as above. | On Next 15 upgrade |

Fixed by upgrade (not ignored): GHSA-f82v-jwr5-mffw, authorization bypass in middleware,
fixed by Next.js 14.2.25; Forge is on 14.2.35 (8 Dec 2026).

Open follow-up: `pnpm audit` also reports high and moderate advisories (not blocking).
Plan a Next.js 15 upgrade as its own PR through CI.

# Claims ledger (master)
`CLAIMS-LEDGER.md` is the master claims log of the RIG Forge program: claims, owner decisions and file fingerprints in a SHA-256 hash chain (no test questions, secrets or client data).
It changes by pull request only (owner decision 2026-12-15): `main` requires a PR and the checks check, build, migrations, security; never edit it directly.
The working copy lives in the program root (`D:\dev\_output\rig-forge\program\CLAIMS-LEDGER.md`); each sync is a PR with a byte-identical file (CRLF kept by `.gitattributes`).
Lint with `ledger-lint.py <working ledger> --base <plan folder> --master <this file>`; it recomputes the chain, re-hashes named evidence files and requires master equals working copy.
The `forge-holdout` copy is retired.

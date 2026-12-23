# Company memory files

One small readable file per company, written by `src/company-memory.js` and shown on
`/settings/memory`. Each file holds the company's name, the settings that matter, and the notes a
person typed. It never holds an amount, a balance or any ledger state: the books stay in their tables.

**The generated files are not committed.** This repository is public, and a file here carries a real
company's name and whatever its owner wrote in the notes. The files are written where the product runs
(`QAYD_MEMORY_DIR`, default `memory/companies/`), and the shape of one is in `example.md` so the
format is reviewable without publishing anybody's data.

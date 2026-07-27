# site/

Astro static site for escrutina.pt — a blockchain-explorer-style surface
over the committed datasets and findings. Live at https://escrutina.pt
(Vercel deploys `main` automatically).

## Architecture

- **Astro 6**, static output (SSG), Bun runtime.
- **Zero database.** All pages pre-render at build time from
  `../datasets/rollups/` (built by `bun run rollups` at the repo root),
  `../datasets/`, and `../findings/`.
- **Omnibox search**: `/` focuses it anywhere; lazily fetches
  `/search-index.json` (~13k entities) and matches by name (accent-
  insensitive) or NIF prefix. Unindexed NIFs / contract ids fall back to
  base.gov.pt deep links.
- **No CSS framework.** Single `src/styles/globals.css` — dark-first
  explorer design system (Geist Mono data voice; Instrument Serif survives
  only in finding narratives). Light theme via `data-theme`.
- **Signal-first ranking**: lists and feeds order by declared-link tier
  (A = participação social, B = cargo dirigente, C = emprego/apoio) before
  EUR, so magnitude never appears without signal strength.

## Data contract

`src/lib/data.ts` reads JSON at build time:

- `../datasets/rollups/search-index.json` — build manifest + omnibox index
  (`p`/`e` tuples with best tier, `a` = duplicate-holder aliases)
- `../datasets/rollups/politicos/<holderId>.json` — per-person rollup
  (one per *person*; duplicate EpT titularidades merged, old ids redirect)
- `../datasets/rollups/empresas/<nif>.json` — company activity profile
- `../datasets/rollups/stats.json` — corpus stats + homepage feeds
- `../findings/*.json` — one Finding per file (only `status: "published"`
  render; `SHOW_DRAFTS=1` to preview drafts)
- `../datasets/politicos/entries/*.json`, `../datasets/parlamento/index.json`,
  `../datasets/contratos/index.json` — legacy loaders + corpus stats

Paths resolve via `resolve(process.cwd(), "..")`. Astro must be launched
from this directory. (Don't use `import.meta.url` — Vite bundles `data.ts`
into `dist/.prerender/chunks/` at build time, breaking relative paths.)

## Routes

```
/                              explorer home — omnibox, corpus stats, feeds
/findings                      filterable table of published cases
/findings/<findingId>          one case: editorial narrative + contracts
/politicos                     ranked directory (+ /politicos/pagina/<n>)
/politicos/<holderId>          person: declared companies, exposure, tabs
/empresas                      ranked directory (+ /empresas/pagina/<n>)
/empresas/<nif>                company: contracts, per-year, linked politicians
/search-index.json             omnibox index
/og/<findingId>.png            per-finding social cards (entities use default)
```

## Run

```bash
bun run dev     # http://localhost:4321/
bun run build   # → dist/  (~15s, ~13.4k static pages, ~540 MB)
bun run preview # serve dist/
```

If entity pages are missing, regenerate the rollups first:
`cd .. && bun run rollups` (needs the contracts NDJSON from the data
release for full numbers; rollups are committed, so a plain clone builds).

## Deploy

Fully static; production is Vercel via the GitHub integration — pushing
`main` deploys https://escrutina.pt. Mind file-count limits (~13.4k output
files today) if the corpus grows.

## Adding a finding to the site

Nothing to do inside `site/` — new findings committed to
`../findings/<slug>.json` with `status: "published"` appear automatically
on the next build, linked from the relevant politician and company pages.

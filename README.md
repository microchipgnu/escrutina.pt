# escrutina.pt

An independent, source-first dataset that cross-references Portuguese
officeholders' public declarations of interest with the public contracts
awarded by the Portuguese state, so that patterns of potential conflict of
interest can be triaged transparently.

**Status:** draft pipeline. Site live at [escrutina.pt](https://escrutina.pt).

## What this is

Two public data sources exist in Portugal that are rarely read against each
other:

1. **Entidade para a Transparência (EpT)** — the electronic register of
   politicians' declared income, assets, interests, and incompatibilities
   (Lei 52/2019). Publicly readable, but per-person, friction-heavy, no bulk
   export.
2. **Portal BASE (IMPIC)** — every public contract awarded in Portugal since
   2012, with buyer and supplier NIFs, values, procedure types.

Neither tells you anything interesting on its own. **Joined**, they let you
ask: *"When this politician declared a stake (or directorship, or employment,
or received benefit) in a company, what did the public-contracts record show
that company doing?"*

The project ingests both sources, normalizes them, writes them to a
git-tracked dataset, and produces per-(politician × company) *findings*:
factual, source-cited, neutrally worded.

## What it is not

- Not an accusation engine. Findings are descriptive: "X declared Y; the
  state paid Y Z€ via procedure type P." The disclaimer in every finding
  makes this explicit.
- Not a journalism replacement. Findings are triage material; they still
  need a journalist or auditor to pursue.
- Not authoritative for what's legal. It cites the public record; the legal
  evaluation belongs elsewhere (Procuradoria, Entidade para a Transparência,
  Tribunal de Contas).

## Current corpus

Snapshot of 2026-12-16 (`bun run data:check` reports drift against upstream).

| Dataset | Scale |
|---|---|
| Politicos (EpT) | 8,286 people, from 8,289 holder records |
| Contratos públicos (BASE) | 2,309,350 contracts, 2012 – 2026-12-05 |
| Deputy activity (parlamento.pt) | 4 legislatures (XIV–XVII), 55,145 sponsored bills, 23,174 interventions |
| Supplier-side politico↔contract matches | 899,912 |
| Distinct (politico × company) pairs | 3,938 — Tier A 231, B 1,433, C 2,274 |
| Deputy-matched pairs | 32 (Tier A 11, B 7, C 14) |
| Findings | 2 published, 11 draft |

EpT issues a holder record per *titularidade*, so a person holding two
offices appears twice. The join collapses those on titular NIF + name and
takes the union of their declarations — hence 8,286 people from 8,289
records.

The EpT register lists **12,615** titulares, but 4,333 of them have filed
no declaration at all — they exist in the register with nothing to read.
So 8,289 decoded records is near-complete coverage of what is actually
declared, not 66% of the register.

## Quick start

Requirements: Bun 1.3+ (Node 22 also works for most scripts), the
[GitHub CLI](https://cli.github.com) if you want to pull the data
snapshot.

```bash
# Deps only — enough to work on the code and build the site
bun install

# Deps AND the latest data snapshot (~5 GB) — needed to run the pipelines
bun run setup

bunx playwright install chromium   # only needed for the parlamento scraper
```

The data snapshot (~5 GB compressed: contracts NDJSON + raw scraper
caches + leads output) lives as a **GitHub Release asset**, not in the
git tree. It is opt-in: `bun install` never downloads it. The site
builds from the committed `findings/` + `datasets/` alone.

Controls (need the GitHub CLI and `gh auth login`):

- `bun run data:fetch` — download the latest release
- `bun run data:fetch -- data-2026-04-23` — pin to a specific snapshot tag
- `bun run data:publish` — (maintainer only) package local data into a new Release

### Updating to the latest upstream data

The snapshot above is whatever was published when it was cut. To pull
what the sources have *today*:

```bash
bun run data:check     # what's behind upstream? (no downloads)
bun run refresh        # BASE contracts/anúncios/amendments/entities + rebuild joins
bun run refresh --all  # also EpT declarations and parlamento activity
```

IMPIC republishes every BASE year in place roughly monthly — including
corrections backfilled into years long past — so `refresh` compares each
file's upstream `last_modified` against a sidecar written at download
time and only re-downloads what actually moved. Re-running it when
nothing changed costs a few API calls.

EpT is the slower axis: `--all` re-checks every holder in the register
(`ingest:ept-all --refresh`, ~2 API calls per unchanged holder, ~30 min)
and ingests newly-listed officeholders and changed declarations.

**Scheduled refresh.** `.github/workflows/refresh.yml` runs
`refresh --with-parlamento` on the 10th of every month (or on demand from the
Actions tab). EpT is not part of it: EpT's firewall blocks GitHub's runners,
so re-check declarations by hand with `bun run ingest:ept-all --refresh`.
The workflow checks
the result with `src/analysis/refresh-guard.ts`, runs the tests and the site
build, and then opens a `data/refresh-<date>` PR with a draft data snapshot
attached. Merging the PR publishes the snapshot, and closing it deletes the
draft. A failed guard stops the run before anything is committed.

### Pipelines, in rough order of dependency

```bash
# 1. Seed the politico index with current Assembly deputies (one-off)
bun run scrape:deputados

# 2. Ingest a single titular's declarations from EpT API
bun run ingest:ept 5630          # Montenegro, as example

# 3. Or ingest all ~11k titulares in the EpT public register
bun run ingest:ept-all            # ~50 min, resumable

# 4. Or ingest just the current Assembly deputies matched by name
bun run ingest:ept-batch          # ~5 min

# 5. Ingest BASE public contracts for a year (or range)
bun run ingest:base 2026
bun run ingest:base 2012-2025     # ~4 min total for 14 years

# 6. Ingest Assembleia da República deputy activity (one or more legislatures)
bun run ingest:parlamento 17       # current
bun run ingest:parlamento 14-17    # all recent

# 7. Cross-reference politicos × contracts — writes leads NDJSON
bun run join:base-politicos

# 8. Rank pairs into tiers for triage
bun run rank:leads

# 9. Generate one finding per (politico, company) pair
bun run finding 7073 501517227 --slug=2026-04-celia-marques-odraude
```

## Repo layout

```
src/
├── core/
│   └── types.ts                # Zod schemas: Politico, Contrato, Finding, …
├── sources/
│   ├── ept/
│   │   ├── api.ts              # Typed EpT JSON API client
│   │   ├── decoder.ts          # UUID form-tree → flat fields + list rows
│   │   ├── extract-schema.ts   # Extracts form schema from SPA bundle
│   │   ├── form-schema.json    # UUID → {type, label, sensitivity}
│   │   ├── list-templates.ts   # Template UUIDs → {kind, col meanings}
│   │   └── ingest.ts           # Per-holder orchestration
│   ├── base/
│   │   └── normalize.ts        # Parse "NIF - Name", dates, HTML entities
│   └── parlamento/
│       └── api.ts              # URL builder for AR open-data feeds
├── scrapers/
│   ├── parlamento-deputados.ts # Scrapes current deputies (seed)
│   ├── ept-declarations.ts     # One holder at a time
│   ├── ept-batch.ts            # Batch: seed names → matched holderIds
│   ├── ept-batch-all.ts        # Batch: all 11k holders
│   ├── base-contratos.ts       # Yearly BASE XLSX ingestor
│   └── parlamento-atividade.ts # Per-legislature deputy activity ingestor
└── analysis/
    ├── join-base-politicos.ts  # 2M contracts × declared NIFs
    ├── rank-leads.ts           # Aggregate (politico × company) pairs into tiers
    ├── top-leads.ts            # Human-readable top cases view
    └── findings.ts             # Per-(politico × company) structured finding

datasets/
├── politicos/
│   ├── entries/<holderId>.json # Per-titular decoded record (committed)
│   └── seed/                   # Seed lists + batch reports
├── contratos/
│   ├── contratos-<year>.ndjson # Per-year canonical contracts (git-ignored)
│   └── index.json              # Per-year stats (committed)
└── parlamento/
    ├── atividade-<leg>.ndjson  # Per-legislature deputy activity (committed)
    └── index.json              # Per-legislature stats (committed)

findings/                       # Human-reviewable findings (committed)
leads/                          # Bulk derived output (git-ignored)
raw/                            # Source caches (git-ignored)
docs/                           # Deeper documentation
```

## Git-tracked vs local-only

- **Committed** (makes the repo reproducible): `src/`, `datasets/politicos/`,
  `findings/`, `docs/`, schemas.
- **Local** (regenerable, too bulky or sensitive for git): `datasets/contratos/*.ndjson`,
  `leads/`, `raw/`.

The public dataset is the politicos + findings half. The contracts layer is
regenerable from source in minutes; storing 3.7 GB of NDJSON in git is
counterproductive.

## Legal and ethical posture

- All data is read from public sources. Nothing requires authentication.
- Every claim carries provenance: source URL, fetched-at timestamp, extractor
  version.
- Findings use descriptive language. Mentions of "declared X, contract worth
  Y" are factual; the project does not assert illegality.
- The EpT's own opposition mechanism is honored: fields the titular opposed
  publication of (`oppositionKeys`) are dropped at ingestion.
- Reproduction of some fields from declarations is subject to Lei 52/2019.
  The project stores fields the public API returns; filtering for publication
  happens at the API/site layer, not at storage.

## Further reading

- [docs/DATA-SOURCES.md](docs/DATA-SOURCES.md) — every source we use, what we
  get from it, what we don't, and why.
- [docs/METHODOLOGY.md](docs/METHODOLOGY.md) — how declarations are decoded,
  how joins work, how findings are classified into tiers, known limitations.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — architectural choices and
  the shape of the code.

## License

Code: [MIT](LICENSE). Dataset content: derived from public sources; citations included
on every claim.

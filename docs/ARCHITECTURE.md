# Architecture

Decisions, constraints, and the shape of the code. Optimized for a solo
maintainer and long project life.

## Guiding principles

1. **Source-first.** Every record traces back to a public URL with a
   fetched-at timestamp. Provenance is not a log, it's a field.
2. **Sources are pluggable.** Adding a new source should be a single
   directory under `sources/`, not a refactor. Consumers never import
   source code directly.
3. **Fail-closed on ambiguity.** When data meaning is unclear, default to
   private / unpublished / human-review. Better to under-include than to
   over-claim.
4. **Reproducibility.** Raw caches (`raw/`) + normalized datasets
   (`datasets/`) + derived findings (`findings/`) can each be rebuilt
   from the layer below. Intermediates don't go into git.
5. **Honest scope.** Seven known limitations are enumerated in
   `METHODOLOGY.md`. The project doesn't try to pretend they aren't
   there.

## Layered view

```
  ┌─────────────────────────────────────────────────────────────┐
  │ Source catalog (sources/*)                                 │
  │   ept/, base/ …                                            │
  │   each: API client + decoder/normalizer + schema           │
  └────────────────────────┬───────────────────────────────────┘
                           │ fetch
                           ▼
  ┌─────────────────────────────────────────────────────────────┐
  │ Raw store (raw/<source>/…)                                  │
  │   immutable per-fetch artifacts, git-ignored                │
  └────────────────────────┬───────────────────────────────────┘
                           │ parse / decode
                           ▼
  ┌─────────────────────────────────────────────────────────────┐
  │ Canonical datasets (datasets/<kind>/…)                      │
  │   politicos/entries/<id>.json — committed                   │
  │   contratos/contratos-<year>.ndjson — git-ignored (bulk)    │
  └────────────────────────┬───────────────────────────────────┘
                           │
          ┌────────────────┼─────────────────┐
          ▼                ▼                 ▼
  ┌───────────────┐ ┌──────────────┐ ┌────────────────┐
  │ Joins         │ │ Rankings     │ │  Findings      │
  │ (leads/)      │ │ (tiered)     │ │  (human text)  │
  └───────────────┘ └──────────────┘ └────────────────┘
```

## Stack

| Concern | Choice | Reason |
|---|---|---|
| Runtime | **Bun** (Node-compatible) | Zero-build TS, fast, built-in SQLite if we ever need it. |
| Typing | **TypeScript + Zod** | Schemas defined once, validated at runtime, typed at compile time. |
| Scraping | **Playwright** (JS-rendered) + `fetch` + `cheerio` (static) | Playwright only where needed (parlamento.pt ASP.NET postbacks). |
| XLSX | **ExcelJS** | Reads 60 MB XLSX in seconds; streaming available if we grow past that. |
| JSON stream | **NDJSON** | Git-friendly when tracked, greppable locally, easy to filter. |
| LLM | Claude via direct Anthropic SDK *(escape hatch, not yet used)* | Kept out of the current pipeline — EpT schema extraction was regex-based. |
| Analysis queries | **In-memory Map/Set + streaming NDJSON** | 665k supplier matches fit easily; no DB yet. |

**What we deliberately don't use:**
- No database. In-memory indexes are enough for current scale. DuckDB or
  SQLite is the step up when joins get slow.
- No ORM. The data shapes are simple and defined by the source, not by a
  domain model.
- No message queue or scheduler. Scripts run manually or on GitHub
  Actions cron. Reruns are safe due to `skipIfExists` semantics in every
  ingestor.
- No monorepo tooling. Bun handles workspaces if we split later.

## Why the politicos dataset is committed but contracts are not

- `datasets/politicos/entries/<holderId>.json` is ~15 KB × 6,918 files =
  41 MB. Committable, diff-able, and the unique contribution of the project.
- `datasets/contratos/*.ndjson` is 3.7 GB. Regenerable from raw XLSX
  (also not committed) in ~4 minutes. Storing it in git would make clones
  painful and contribute nothing — anyone can re-download.

## Why findings are committed

Findings are the product. They're human-reviewable, cite-able artifacts —
the thing a journalist or researcher would actually link to. Committing
them means:

- Git history is the audit log: when was this finding created, what were
  the underlying numbers at that moment.
- They're diff-able: a re-run that adds new contracts shows exactly which
  new contracts appeared.
- They're legal attestation: the `status: published` flag is a commit
  boundary the project can point to.

## Source-module shape (`src/sources/<source>/`)

Every source follows the same layout:

```
src/sources/<source>/
├── api.ts          # typed client OR URL resolver
├── normalize.ts    # string/number/date parsing specific to this source
├── schemas.ts      # (optional) Zod schemas for validation
└── ingest.ts       # (optional) per-entity orchestration
```

The `src/scrapers/` directory contains the *entry points* (CLI / batch
runners) that use source modules. This separation lets the same parsing
logic be used by both a one-shot runner and a batch runner without
duplication.

## Schema design (`src/core/types.ts`)

Single file, Zod schemas for every committed shape:

- `Politico` — one titular's full record
- `DeclarationSummary` — top-level per-filing metadata
- `DeclarationContent` — decoded per-filing content
- `DecodedField` / `DecodedListRow` — decoded primitives
- `Contrato` — one normalized contract
- `Entity` — `{nif: "9 digits", name}`
- `TitularSeed` — parlamento seed entry
- `Provenance` — source tracking envelope

Changes to these schemas are explicitly breaking; existing JSON files
on disk may need migration. We version schema fields with `schemaVersion`
literals.

## Naming conventions

- `holderId` — EpT numeric ID. Primary key of a politico.
- `titularId` (rarely used) — the opaque base64-encoded public-URL ID.
- `NIPC` — company fiscal number (9 digits starting 5-9).
- `NIF` — natural-person fiscal number (9 digits starting 1-3).
- We use `nif` generically in code to mean either, since BASE doesn't
  distinguish.
- Dates: always ISO-8601 UTC strings in canonical storage.
- Money: always EUR, in `number` (decimal) — not cents.

## How to add a new source

1. Create `src/sources/<source>/` with at minimum `api.ts` (or equivalent
   client) and `normalize.ts`.
2. If the source produces per-entity records, write `ingest.ts` that
   takes an entity ID and writes to `datasets/<kind>/entries/<id>.json`.
3. Add a Zod schema to `src/core/types.ts`.
4. Create an entry point in `src/scrapers/<source>-*.ts` that's callable
   from the CLI (`bun run <script>`).
5. Update `.gitignore` if the source produces bulk data.
6. Add a section to `docs/DATA-SOURCES.md`.
7. Decide whether to integrate into `join-base-politicos.ts` or create a
   parallel join.

## How to add a new decoded field type

Relevant when reverse-engineering the EpT SPA reveals a new list template
or column semantic:

1. Add to `src/sources/ept/list-templates.ts` with the template UUID and
   column meanings.
2. If the template holds company NIFs, add the UUID to
   `COMPANY_NIF_TEMPLATES`.
3. Re-run the join: `bun run join:base-politicos`.
4. No re-ingestion required — the raw declarations are still in
   `raw/ept/<holderId>/` and the decoder reads from them.

## CI sketch (not yet wired)

What would be set up when we push to a public repo:

- Daily: `ingest:base 2026` + `ingest:ept` over a rotating batch (to pick
  up new declarations).
- Weekly: `join:base-politicos` + `rank:leads` + regenerate top-N
  findings.
- On PR: `tsc --noEmit` + `bun test` (we don't yet have a test suite).

## Where memory could bite

- ExcelJS holds the full workbook in memory per year. 60 MB XLSX → ~400 MB
  RAM peak. Fine for 2025; if a year ever exceeds ~100 MB raw, switch to
  the `ExcelJS.stream.xlsx.WorkbookReader` streaming mode.
- The join's in-memory NIF index is ~12k entries. Easy.
- The ranker holds ~3k pairs. Easy.
- `findings.ts` streams NDJSON — memory-bounded by design.

If we grow the politico universe by 10× (via CNE + municipal data), the
in-memory NIF index would still fit. The big scale step would come when
we integrate IES (~1.2M companies with directors), at which point a
SQLite or DuckDB table becomes the right call.

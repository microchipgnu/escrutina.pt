# Methodology

How the project turns two public sources into factual, source-cited findings.
This document is written to be stressed-tested: it states what the pipeline
does, what signals it interprets and which it doesn't, and the known limits
of each step.

## Pipeline overview

```
 ┌──────────────┐   ┌──────────────┐   ┌──────────────┐
 │   EpT API    │   │  BASE XLSX   │   │ Parlamento   │
 │ (declarações)│   │  (contratos) │   │ (deputy list)│
 └──────┬───────┘   └──────┬───────┘   └──────┬───────┘
        │                  │                   │
        ▼                  ▼                   ▼
 ┌──────────────┐   ┌──────────────┐   ┌──────────────┐
 │ decoder.ts   │   │ normalize.ts │   │  seed JSON   │
 └──────┬───────┘   └──────┬───────┘   └──────────────┘
        │                  │
        ▼                  ▼
 ┌─────────────────┐  ┌─────────────────┐
 │ datasets/       │  │ datasets/       │
 │  politicos/     │  │  contratos/*.ndjson
 │   entries/*.json│  │
 └──────┬──────────┘  └──────┬──────────┘
        │                    │
        └────┬───────────────┘
             ▼
    ┌────────────────────────┐
    │ join-base-politicos.ts │   NIF-based, template-aware
    └────────┬───────────────┘
             ▼
    ┌────────────────────────┐
    │ leads/*.ndjson         │   raw matches (git-ignored)
    └────────┬───────────────┘
             ▼
    ┌────────────────────────┐
    │ rank-leads.ts          │   tiers by declared relationship + value
    │ findings.ts            │   per (politico × company) drafts
    └────────┬───────────────┘
             ▼
    ┌────────────────────────┐
    │ findings/*.{json,md}   │   human-reviewable (committed)
    └────────────────────────┘
```

## Step 1: Decoding EpT declarations

EpT's API returns a dynamic form tree keyed by UUIDs (e.g.
`358af850-b811-494a-8a38-81eadaf9d695`). These UUIDs are not labeled in the
API payload — the labels live in the SPA bundle at
`https://entidadetransparencia.pt/js/app.*.js`.

`src/sources/ept/extract-schema.ts` parses the SPA bundle with regex to
produce `form-schema.json`: a UUID → `{type, i18nKey, label}` mapping for 38
direct-field UUIDs. It also extracts list-column definitions (colN → i18n
key) where possible.

`src/sources/ept/decoder.ts` walks the form tree and emits:

- `fields[]` — direct UUID fields with human labels (spouse name, marital
  status, property regime, sex, naturalness, etc.).
- `lists[]` — list rows preserved as `{templateUuid, rowIndex, cells}`, with
  `cells` keyed `col1`, `col2`, …

Fields with `isVisible: false` (opposition rights or legal gates under
Lei 52/2019) are dropped regardless.

## Step 2: Resolving list templates

Each list row's `templateUuid` identifies a specific list type (activities,
shareholdings, etc.). We survey the full corpus to determine each template's
column semantics — `src/sources/ept/list-templates.ts`.

### Known templates

| templateUuid | Kind | nifCol | What the columns mean |
|---|---|---|---|
| `2c6d9562-…` | activities | col9 | col1 role, col2 entity name, col6 start, col7 end, col9 NIF/NIPC |
| `9b58c917-…` | shareholdings | col7 | col1 company, col4 value EUR, col5 share %, col7 NIF/NIPC |
| `62fb0107-…` | supports_benefits | col6 | col1 type, col2 entity, col5 start, col6 NIF, col7 end |
| `b1f8c095-…` | other_activities | col6 | col1 type, col2 entity, col5 start, col6 NIF, col7 end |
| `70fdd906-…` | real_estate | — | ownership shares, no company NIF |
| `112c6561-…` | joint_property_co_owners | col17 | co-owner NIFs — natural persons, not companies |

Column meanings were derived empirically from row-signature analysis across
6,918 politico files (see `src/analysis/` git history).

## Step 3: BASE contract ingestion

`src/scrapers/base-contratos.ts` downloads one XLSX per year from
dados.gov.pt, streams rows through ExcelJS, and writes NDJSON records.
The non-trivial parsing steps:

- **Compound NIF strings:** `"501305580 - Município da Figueira da Foz"`
  is parsed anchoring on the 9-digit NIF to survive names that contain
  ` - ` themselves.
- **Multi-supplier rows:** `adjudicatarios` may contain several entries
  separated by newlines or semicolons, each `NIF - Name`.
- **`concorrentes`:** losing bidders, same format.
- **HTML entities:** `&amp;`, `&quot;` decoded at ingest.

## Step 4: The join

`src/analysis/join-base-politicos.ts` does a single-pass cross-reference.

### Index (in-memory, ~12k NIFs)

For each politico:
- Always index the top-level `nif` (titular's own NIF).
- Walk list rows in known *company-NIF* templates:
  `2c6d9562 (activities)`, `9b58c917 (shareholdings)`, `62fb0107 (supports)`,
  `b1f8c095 (other_activities)`. Extract the NIF from each template's
  declared `nifCol`.
- Each indexed NIF carries a `NifEntry` with the full declared context
  (company name, role, start/end dates, share value, share percent).

### Scan

For each contract:
- Check every supplier NIF; every competitor NIF.
- (Buyer-side matches are skipped: they mostly fire because the politico
  works at a buying entity — declaration noise, not signal.)

### Emit

Each match produces a *lead*: a structured record including the politico,
the contract, the declared context, and computed flags:

- `supplier_match` / `competitor_match` (side)
- `ajuste_direto` (procedure type contains Ajuste Direto / Consulta Prévia
  / Negociação)
- `high_value` (contract value ≥ €30,000)

Leads are written as NDJSON to `leads/base-politicos-<timestamp>.ndjson`.
Volume: about 1.4M leads across 15 years of data.

## Step 5: Ranking into tiers

`src/analysis/rank-leads.ts` aggregates leads by the `(politicoHolderId, matchedNif)`
pair and classifies into three tiers.

| Tier | Definition | Interpretation |
|---|---|---|
| **A** | politico declared a shareholding in the matched NIF | strongest signal; real ownership |
| **B** | activity declaration with director-level role keyword (`admin`, `gerente`, `presidente`, `diretor`, `sócio`, etc.) | structural control of the company |
| **C** | employment / training / support / non-director activity | disclosure, usually not signal on its own |

Each pair is aggregated into:
- Deduplicated contract count (same contract can match through multiple
  declared links; we count it once per pair).
- Total contract value as supplier.
- Fraction of value that was Ajuste Direto.
- Distinct adjudicantes (buyer count).
- Year range, ongoing-relationship flag, declared roles set.

The script prints a human-readable top-N per tier and writes the top 100
of each tier as structured JSON to `leads/top-ranked.json`.

## Step 6: Findings

`src/analysis/findings.ts` takes a `(holderId, companyNif)` pair and
produces two companion files in `findings/`:

- `*.json` — canonical structured record
- `*.md` — human-readable companion with all contract details, linked
  to the BASE detail URL per contract

Each finding carries:

- Politico identity + full office history (from decoded declarations)
- Company identity (NIF + declared names — e.g. "Odraude,lda" and
  "Odraude, construção civil e obras públicas,lda" both appear)
- All declared links (activities, shareholdings, supports, etc.)
- Every supplier-side contract with date, value, procedure, buyer, object
- Totals: by procedure type, by adjudicante (top-10 buyer table)
- A standing Portuguese-language disclaimer
- Explicit source URLs to both EpT and BASE

Findings are generated with `status: draft`. The review pass that moves
a finding to `status: published` is manual (for now): a human reads the
Markdown, sharpens the summary, confirms accuracy, and flips the flag.

## Limitations that should be stated clearly

1. **We see what's on the platform.** 4,323 titulares in the EpT register
   have no filings on the post-2024 platform. Their pre-2024 paper
   declarations remain at the Constitutional Court and are not integrated.
   Findings are therefore biased toward post-2024 filers.

2. **Declared ≠ actual.** Every indexed NIF comes from a self-declaration.
   If a politico did not declare a relationship with a company, we won't
   know. IES and RCBE would close this gap; we don't yet ingest them.

3. **Matching is exact on NIF.** We do not fuzzy-match company names. If
   two related companies have different NIFs, they're two different
   entities to us, even when a journalist would treat them as one group.

4. **Ambiguous list columns.** Some list templates still have ambiguous
   column semantics (especially those with only 2-3 columns). The
   `KNOWN_ROW_TEMPLATES` set in `decoder.ts` covers the high-value
   templates only. Rarer templates may hold NIFs we're not indexing yet.

5. **Common-name collisions in the seed step.** The Parlamento-seed →
   EpT match uses name-token subset matching. For names like "Miguel
   Santos" (61 EpT candidates), we skip to the safe side and leave it
   unmatched. About a dozen current deputies fall in this bucket.

6. **Contract value ≠ actual spend.** `precoContratual` is the declared
   value at signing. Modificações contratuais (amendments) are not yet
   ingested, so contracts that grew substantially via addenda show their
   initial value.

7. **Buyer-side matches excluded by design.** They're almost always the
   trivial "the politico works at a state buyer" case. A real signal here
   would require a separate treatment (did the politico influence the
   procurement?) which we don't attempt.

8. **No temporal validity check (yet).** A lead in 2019 for a politico
   who only started declaring a company in 2024 is still emitted; the
   user must cross-check dates. `findings.ts` surfaces the declared
   start/end so a human can apply that check manually.

9. **Descriptive framing only.** Even when the pattern looks striking,
   the project stops at "X declared Y; state paid Y Z€ in procedure P".
   Evaluation of legality, impropriety, or causation belongs to the
   reader and, ultimately, to Portuguese authorities.

## Provenance

Every record stores:

- `sourceId` — e.g. `"entidade_transparencia"` or `"base_contratos"`
- `sourceUrl` — the exact upstream URL
- `fetchedAt` — ISO timestamp at fetch time
- `extractorVersion` / `ingestorVersion` — semver string of the code
  that produced the record

Findings in turn cite back to both layers plus the original sources index
on dados.gov.pt. The chain is auditable end-to-end.

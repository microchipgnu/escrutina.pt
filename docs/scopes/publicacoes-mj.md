# Scope: Publicações do Ministério da Justiça (MJ)

**Status:** not yet ingested. Scoping only.
**Author:** scope drafted 2026-04-23.

## What the source is

`publicacoes.mj.pt` is the official registry where every Portuguese
corporate act has been published since mid-2006 (when the obligation to
publish in DR Série II was replaced by online publication under the
"Empresa na Hora" reform). Every act is public, free to read, and
includes the full text (plus, for some acts, supporting PDFs).

Acts covered include:
- **Constituição de sociedade** — founding charter + initial shareholders
- **Transmissão de quotas** — share transfers (seller → buyer + amount)
- **Nomeação / destituição / renúncia de gerência** — leadership changes
- **Alteração do capital social** — capital increases/decreases
- **Alteração do contrato de sociedade** — bylaw amendments
- **Dissolução e liquidação** — wind-downs
- **Insolvência** — bankruptcy filings
- **Fusão / cisão** — mergers and splits
- **Depósito de contas** — annual accounts filings (IES deposit markers,
  not the IES itself)

A chronological replay of all acts for a given NIF yields:

- **Current gerentes** (nomeação minus destituição/renúncia)
- **Current shareholders** (constituição + sum of transmissões)
- **Current capital social**
- **Current legal state** (active / dissolved / insolvent)

This is the same data racius.com, einforma.pt and empresite.pt resell.

## Access model

- **URL:** `https://publicacoes.mj.pt/Pesquisa.aspx`
- **Stack:** ASP.NET WebForms (`__VIEWSTATE` + postback pattern — we
  already handled this for parlamento-deputados).
- **reCAPTCHA present** on the search form. Version unconfirmed; needs
  a quick Playwright check. If v3 (silent, score-based) → automation
  proceeds. If v2 (checkbox/image challenge) → hard block on automated
  search; alternatives (RSS, bulk download, FOI request) required.
- **No structured API**: probed `Pesquisa.aspx/GetPublicacoes` page
  method — it exists but rejects the parameter shape I tried
  (HTTP 500 "Runtime Error"). With more reverse-engineering of
  WebPub.js it may be callable directly, avoiding WebForms entirely.

## Data volume — to be confirmed

Rough expectation based on the Portuguese company register: ~1,500–3,000
published acts per business day. Over ~20 years (mid-2006 → present)
that's 5–15 million individual acts. Per-act text is short (1–5 KB).
Total uncompressed corpus likely 20–80 GB if we keep full text;
1–3 GB if we keep structured fields only.

**Scoped approach: don't try to backfill the full history.** Start with
a targeted per-NIF query mode — "for this company, pull all acts" — and
restrict the bulk historical sweep to a future phase.

## Editorial value

Closes the `whatToVerify` item that appears on virtually every finding:

> "Obter a composição societária integral de X" /
> "Identificar os restantes sócios da empresa"

For Odraude (Célia), Quaternaire (Almodóvar), Movex (Castro Henriques),
Th1nk Mate (Covelinhas) — every case has an unanswered ownership
question. This source answers them.

Secondary signals:

- Director appointments before/during/after the politico's mandate
- Insolvency or dissolution events that might contextualize contract
  timing
- Cross-company director links (same individual appearing as gerente
  in multiple companies across our corpus)

## Plan (proposed)

### Phase 1 — reconnaissance (1–2 hours)
1. Playwright script: open Pesquisa.aspx, confirm reCAPTCHA version,
   search for NIF 501517227 (Odraude), capture the resulting network
   traffic, save a sample search-result page + a sample detail page.
2. Document: field layout of each page, paginator mechanics, URL
   pattern for detail links, whether attachments are PDFs or inline.
3. Go/no-go decision: if reCAPTCHA is v2, scope pivots to asking the
   DGPJ for bulk download / FOI request; if v3, proceed.

### Phase 2 — targeted per-NIF ingestor (1 evening)
1. `src/scrapers/publicacoes-mj.ts` — takes a list of NIFs,
   drives Playwright, writes `raw/publicacoes-mj/<NIF>/acts.json`
   containing every act for that NIF (structured date + type + parties
   + full text). Skip already-ingested NIFs (resumable).
2. Run on the ~13 NIFs in our current findings corpus. Expected output:
   tens to low hundreds of acts per company, a few KB each.

### Phase 3 — ownership replay (1 evening)
1. `src/analysis/replay-ownership.ts` — takes the per-NIF acts and
   replays chronologically to produce current state:
   `{ nif, capitalSocial, shareholders: [{name, nif?, pct, since}],
      gerentes: [{name, role, since}], state: active|insolvent|dissolved }`.
2. Wire into `findings.ts`: each finding's `company` gains a
   `ownership` block derived from the replay.
3. Regenerate the 13 findings.

### Phase 4 — bulk historical (deferred)
1. Scrape day-by-day starting from 2006-07 (first day of online
   publication), rate-limited to avoid triggering bot protection.
2. Store as daily NDJSON files.
3. Decide: commit inline (likely too large) or publish to Release.

## Effort estimate

- **Phase 1:** 1–2 hours. Hard dependency on reCAPTCHA version. Might
  bail out here.
- **Phase 2:** 1 evening assuming Phase 1 is clean.
- **Phase 3:** 1 evening.
- **Phase 4:** 3–5 days, deferred.

**Total to first editorial value: ~1–2 evenings after a successful
Phase 1.** Matches original estimate.

## Risks and unknowns

1. **reCAPTCHA v2.** Would block automated search entirely. Mitigation:
   manual one-off lookups for the 13 known NIFs (fallback path), or a
   formal request to the DGPJ for a data dump.
2. **Rate limiting.** Unknown if the site throttles. Mitigation: a
   conservative 2-3 request/sec rate, respect any `Retry-After`.
3. **Name-to-NIF reconciliation.** Some shareholders are natural
   persons; Publicações MJ may list their CC number but not their NIF.
   Matching an individual across acts can be noisy.
4. **Insolvencies / suspensions.** Some findings might surface a
   company in insolvência — this changes the editorial framing
   materially and we should update narratives accordingly.
5. **Legal posture.** The data is public, but republishing individual
   CC numbers of natural persons (if they appear) is a personal-data
   concern. Mitigation: strip/hash CC numbers at ingest; publish only
   names + dates + roles.

## Decision now

Proceed to **Phase 1 recon**. One Playwright session, confirms
reCAPTCHA version + field layout, then we commit to Phase 2 or pivot.

## Follow-ups beyond this source

Same ingest infrastructure will later unlock:

- **BdP Central de Balanços** aggregate lookups (if we build the
  NIF-based query pattern)
- **Portal das Finanças VIES** NIF validity + CAE code (simple REST,
  no captcha)
- **AT / Segurança Social devedores públicos** — once we have a NIF
  index, name-match list is easy.

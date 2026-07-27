# Data sources

Every source used or considered, with access method, coverage, and honest
notes on reliability.

## Primary sources (currently ingested)

### Entidade para a Transparência (EpT)

- **URL:** <https://entidadetransparencia.pt>
- **API:** <https://api.entidadetransparencia.pt> — public JSON endpoints,
  no authentication required.
- **What it gives:** Every politician with a declaration filed on the EpT
  platform since it went live in March 2024 under Lei n.º 52/2019. Per
  titular: all declarations, with decoded fields (personal identity,
  spouse, shareholdings, activities, supports/benefits, real estate, etc.)
  and structured list rows.
- **Ingestor:** `src/sources/ept/ingest.ts`
  - `getAllHolders()` → 11,235 titulares
  - `searchDeclarations({HolderId})` → that titular's filings
  - `getDeclaration({Id})` → full form tree
- **Coverage caveats:**
  - **4,323 titulares have no filings on the platform** (38%). They exist
    in the registry but have zero declarations — typically pre-platform
    legacy entries whose Lei 4/83 / Lei 7/93 paper declarations stayed at
    the Constitutional Court and were not migrated.
  - The platform is also the only place where the *declaração única* is
    filed electronically now, so absence here = absence in the post-2024
    public record, even for currently-serving officials who are late to
    file.
- **Public vs. restricted fields:**
  - Public (via API): office/role, dates, company participations (name
    + NIF + share %), real estate identifiers (matricial + freguesia + VPT),
    spouse name, marital status, property regime.
  - Restricted (require formal request to EpT): full income breakdown,
    detailed asset values, personal data (NIF *per the regulation*, CC
    number, address, phone, email).
  - In practice: the public API also returns the titular NIF and some
    address data. We store what the API returns and gate publication at
    the site layer.

### Portal BASE (IMPIC) — contratos públicos

- **URL:** <https://www.base.gov.pt>
- **Bulk download:** <https://dados.gov.pt/pt/datasets/contratos-publicos-portal-base-impic-contratos-de-2012-a-2026/>
  — XLSX per year, updated continuously, no API key required.
- **What it gives:** Every public contract in Portugal since 2012, with
  adjudicante (buyer), adjudicatário(s) (supplier), value, procedure type
  (Concurso público / Ajuste Direto / Consulta Prévia / …), signing and
  decision dates, object description, losing bidders ("concorrentes").
- **Ingestor:** `src/scrapers/base-contratos.ts` — streams XLSX, parses
  "NIF - Name" compound strings, normalizes to NDJSON per year.
- **Coverage:** 2,141,230 contracts across 15 years (2012–2026 YTD).
- **Field reliability:**
  - NIFs embedded in `adjudicante` / `adjudicatarios` as `"501305580 - Município da Figueira da Foz"` compound strings. Parser anchors on the 9-digit NIF.
  - `precoContratual` is declared value at signing; real spend can differ
    (see "Missing: Modificações Contratuais" below).
  - Entity names carry HTML entities (`&amp;`, `&quot;`) which we decode.
- **Sibling datasets, all ingested:**
  - `Anúncios` (announcement-level records) — `src/scrapers/base-anuncios.ts`
  - `Modificações Contratuais` (amendments — price, duration) —
    `src/scrapers/base-modificacoes.ts`
  - `Entidades` (registered buyer/supplier directory) —
    `src/scrapers/base-entidades.ts`
- **Republication cadence:** IMPIC rewrites *every* yearly XLSX in place,
  roughly monthly — same dados.gov.pt resource ID, new bytes. Historical
  years change too: contracts are reported late and corrected after the
  fact, so `contratos2019.xlsx` is not frozen just because 2019 is over.
  Freshness is therefore tracked per-file via the API's `last_modified`,
  recorded in a `raw/base/<file>.xlsx.meta.json` sidecar at download time.
  See "Keeping data current" below.

### Assembleia da República — Deputy list

- **URL:** <https://www.parlamento.pt/DeputadoGP/Paginas/Deputados_ef.aspx>
- **What it gives:** The 230 deputies of the current (XVII) legislature,
  with their name, party (Grupo Parlamentar), electoral district, and
  a stable BID identifier linking to their biography page.
- **Scraper:** `src/scrapers/parlamento-deputados.ts` — ASP.NET WebForms
  paginated page, handled via Playwright + hidden-field postback.
- **Role in the pipeline:** Seed file to drive EpT lookups when we only
  have parlamentary data, not EpT identifiers.

### Assembleia da República — Per-deputy activity (open-data feed)

- **URL pattern:** `http://app.parlamento.pt/webutils/docs/doc.txt?path=<hex>&fich=AtividadeDeputado<Leg>_json.txt&Inline=true`
- **URL builder:** `src/sources/parlamento/api.ts` — encodes the internal
  CMS path (verified against centraldedados/parlamento for XIII; works
  identically for XIV–XVII).
- **What it gives:** Per-deputy activity bundle for a given legislature:
  - Bills sponsored (`Ini` — projetos de lei, projetos de resolução, etc.)
  - Plenary interventions (`Intev` — speeches, with subject + topic + DAR
    publication reference)
  - Hearings (`Audicoes`), audiences (`Audiencias`)
  - Committee memberships (`Cms`)
  - Travels (`Deslocacoes`), events (`Eventos`)
  - Parliamentary requirements (`Req`)
  - Biographical: parliamentary name, electoral district, party history
    (with start/end dates, useful for cross-party movement)
- **Stable IDs:**
  - `DepId` (= BID, joins to our parlamento seed `seedId: "parlamento:<BID>"`)
  - `DepCadId` (internal cadastro ID, distinct from BID)
- **Ingestor:** `src/scrapers/parlamento-atividade.ts`
- **What it does NOT give:** **Individual roll-call vote attribution per
  deputy per bill.** Vote breakdowns in Portuguese parliament are usually
  recorded per *grupo parlamentar* (party), not per deputy. Per-deputy
  roll-call votes only exist when *votação nominal* is requested, which
  is the exception. So we can answer "what bills did deputy X sponsor
  while declaring Y?" but not directly "did deputy X vote for law L?".
- **Coverage:** XIV (2019), XV (2022), XVI (2024), XVII (current). Older
  legislatures (II–XIII) are mirrored on the centraldedados/parlamento
  GitHub for historical analysis.

## Keeping data current

Every source here is a moving target, and each one goes stale in its own
way. `bun run data:check` reports what is behind upstream without
downloading anything; `bun run refresh` brings it forward.

| Source | How it goes stale | Refresh |
|---|---|---|
| BASE (4 datasets) | All years republished in place ~monthly, including backfilled corrections to old years | `bun run refresh` — compares upstream `last_modified` per file, downloads and re-parses only what moved |
| EpT declarations | New officeholders appear in the register; existing ones file new declarations | `bun run ingest:ept-all --refresh` — 2 API calls per unchanged holder; full re-ingest only where the declaration set changed |
| parlamento.pt activity | Current legislature accumulates bills and interventions continuously | `bun run ingest:parlamento 17 --force` |

Derived output (`leads/`, rankings) is rebuilt by `refresh` after the
sources land. Findings in `findings/` are hand-written and are *not*
regenerated — re-check any finding whose contract totals came from a
superseded snapshot.

**The failure mode this replaced:** ingestors used to treat "the raw file
exists on disk" as "the raw file is current", so after the first download
every subsequent run was a silent no-op. The corpus sat frozen at its
initial snapshot while appearing to re-ingest successfully.

## Sources considered, not yet ingested

Organized by thematic axis. Within each group, roughly by expected signal
value for the conflict-of-interest question.

### A. Political actors, candidates, mandates

#### CNE — candidatos e resultados
- **Value:** Every electoral candidate since 1976 (nacional, regional,
  autárquica, europeia) — extends the politico universe beyond
  "currently has an EpT filing".
- **Access:** Bulk downloads on cne.pt / mai.gov.pt.
- **Priority:** MEDIUM — coverage expansion.

#### Wikidata / Wikipedia
- **Value:** SPARQL-queryable biographical facts — date of birth,
  academic formation, party affiliations across time, cabinet memberships,
  family relationships (spouse / parent / sibling politicians).
- **Access:** Wikidata SPARQL endpoint, free.
- **Priority:** MEDIUM — enriches pre-EpT biography where EpT is silent;
  noisy, needs reconciliation against known politico IDs.

#### Arquivo.pt (historical .pt web)
- **Value:** Snapshots of politicians' sites, party platforms, news
  articles going back ~15 years. Lets us reconstruct a politico's
  declared affiliations and positions at a given point in time, even
  when their current site scrubbed the content.
- **Access:** Arquivo.pt API, free, Portuguese-operated.
- **Priority:** LOW-MEDIUM — context enrichment, not systematic ingest.

---

### B. Public contracts + spending

#### BASE Modificações Contratuais — INGESTED
- **Value:** Contract amendments. A contract signed at €2M that balloons
  to €8M across two amendments is recorded here, not in the main
  contratos table. Detecting overruns is a specific signal.
- **Access:** dados.gov.pt, dataset
  `contratos-publicos-portal-base-impic-modificacoes-contratuais-de-2012-a-2026`.
- **Schema:** 8 columns per row — contractId (joins to main table),
  fundamento legal, tipo de ato, modif date, new price, new duration,
  publication date, year.
- **Coverage:** 75,351 amendments across 2012–2026 (monotonic growth:
  ~500/year early, ~13k/year recent). Total ~42 MB NDJSON, committed
  directly to the repo.
- **Ingestor:** `src/scrapers/base-modificacoes.ts` — `bun run ingest:base-mod 2012-2026`
- **Output:** `datasets/contratos-modificacoes/modificacoes-<year>.ndjson`
  + `index.json` with per-year metadata.

#### BASE Anúncios — INGESTED
- **Value:** Pre-adjudication announcement metadata. NOT a bidder-invitation
  list (that doesn't exist as structured data); instead each row carries
  base price / ceiling, DRE PDF link, CPV codes, procedure model, bid
  deadline, buyer NIF. The immediately useful derivative: *discount* =
  1 − (contractValue / basePriceEUR) per contract, surfacing how far each
  winning bid came in below the announced ceiling.
- **Access:** dados.gov.pt, dataset
  `contratos-publicos-portal-base-impic-anuncios-de-2012-a-2026`.
- **Schema:** 18 columns per row — announcementNumber, buyerNif, buyerName,
  publicationDate, basePriceEUR, CPVs, procedureModel, bidDeadlineDays,
  announcementUrl (DRE PDF), etc.
- **Coverage:** 250,589 announcements 2012–2026. ~242 MB total NDJSON.
- **Join key:** `(announcementNumber, buyerNif)` — the `nAnuncio` format
  "N/YYYY" is sequential *per buyer*, not globally unique. Joining on
  nAnuncio alone produces spurious cross-buyer matches and nonsense
  discount %; verified during initial build.
- **Ingestor:** `src/scrapers/base-anuncios.ts` — `bun run ingest:base-anuncios 2012-2026`
- **Output:** `datasets/anuncios/anuncios-<year>.ndjson` + index.json.

#### BASE Entidades — INGESTED
- **Value:** Canonical directory of every entity ever involved in a
  BASE contract. NIF → canonical name resolution, per-role lifetime
  aggregates (as buyer AND as supplier), country of origin for foreign
  entities. Doubles as a sanity-check against our per-year contratos
  ingest (see per-company cross-check in commit history).
- **Access:** dados.gov.pt, dataset
  `contratos-publicos-portal-base-impic-entidades`.
- **Schema:** 9 columns — nif, designation, totalContracts,
  supplierCount, supplierTotalEUR, buyerCount, buyerTotalEUR,
  countryName, countryCode.
- **Coverage:** 206,843 entities (110,700 with PT NIF, 13,416 flagged
  foreign). Cumulative, not yearly — this is a single snapshot file.
  ~89 MB NDJSON, committed inline.
- **Ingestor:** `src/scrapers/base-entidades.ts` — `bun run ingest:base-entidades`
- **Output:** `datasets/base-entidades/entidades.ndjson` + index.json.
- **Sanity-check finding on ingest:** Our per-year contratos corpus
  (2012–2026) underreports some companies vs. the cumulative Entidades
  directory — e.g. Odraude +€2.33M over 42 contracts, Quaternaire
  +€3.14M over 70 contracts. The gap is attributable to pre-2012
  contracts not yet in our NDJSON. Documenting here so a future
  "backfill pre-2012 BASE" task has context.

#### TED — Tenders Electronic Daily (EU procurement)
- **Value:** EU-level public procurement above EU thresholds.
  Complements BASE for the higher-value end of the market; cross-border
  data for Portuguese companies winning abroad.
- **Access:** TED Europa open data — daily XML dumps, fully public.
- **Priority:** MEDIUM — narrow (only crosses BASE at high-value
  contracts) but no technical blockers.

#### Tribunal de Contas — relatórios de auditoria
- **Value:** Formal audit reports on public entities; flags of
  irregularities in contracts; follow-up rulings. Would let us annotate
  findings with "this contract/buyer was flagged by TdC in audit X".
- **Access:** tcontas.pt — PDF-heavy; searchable metadata; many reports
  in HTML format post-2020.
- **Priority:** HIGH long-term, MEDIUM near-term — needs careful
  extraction (PDF OCR / LLM) to be useful at scale.

---

### C. Political financing

#### ECFP — Entidade das Contas e Financiamentos Políticos
- **Value:** Party donations from named companies and individuals (above
  declaration thresholds). Answers a different question from BASE: *did
  the company that won contracts also fund the politician's party?*
- **Access:** ecfp.tribunalconstitucional.pt — annual party accounts
  published as reports; structured data availability is mixed (PDF +
  some HTML).
- **Priority:** HIGH — opens a new editorial axis (financing → access)
  orthogonal to the current contracts axis. Narrow applicability (only
  politicians whose parties have declared donor companies) but strong
  signal where it applies.

---

### D. Legislative activity (beyond per-deputy atividade)

#### Parlamento.pt — Atividades<Leg> (legislative-side feed)
- **Value:** Companion to `AtividadeDeputado<Leg>` — every interpelação,
  audição, debate, vote outcome *by party*. Useful for matching a
  deputy's declared interests against votes their party group cast.
- **Access:** Same URL builder as atividade-deputado, `section=atividades`.
- **Priority:** MEDIUM.

#### Parlamento.pt — Votações nominais
- **Value:** Individual deputy roll-call votes **when** *votação nominal*
  was requested (the exception, not the rule, in Portuguese parliament).
  Where available, allows per-deputy attribution instead of per-party.
- **Access:** Scattered across DAR publications referenced in the
  atividade-deputado feed; needs PDF parsing.
- **Priority:** LOW-MEDIUM — narrow coverage, but a *high-signal finding*
  when a declared-interest politico voted nominally on a relevant bill.

---

### E. Corporate + ownership

#### IES (Informação Empresarial Simplificada) — VERIFIED BLOCKED

- **Value:** Ground-truth directors + shareholders of every Portuguese
  company filing annual IES reports. This is how you'd confirm whether
  a politico's declared company link matches actual corporate governance.
- **Access status (verified 2026-04):**
  - dados.gov.pt has **no IES individual-record bulk dataset**. Searches
    for "IES", "central de balanços", "empresas" return only aggregate
    statistics (e.g., proportions of companies by sector, count of
    constitutions/extinctions per year).
  - The actual filings are held by Banco de Portugal (Central de Balanços)
    and IRN. Both expose only aggregate dashboards or paid per-company
    queries; no public bulk download exists.
- **Workaround:** `Publicações do Ministério da Justiça`
  (publicacoes.mj.pt) publishes corporate acts (director appointments,
  shareholder changes, insolvencies, incorporations) as a public feed.
  Not as comprehensive as IES but partially substitutes for tracking
  ownership/governance changes over time.
- **Priority for us now:** PARKED. Re-evaluate if Publicações MJ ingest
  proves valuable.

#### Publicações do Ministério da Justiça (MJ)
- **Value:** Deltas in the company register — who became a director of
  which company, when. Companies entering insolvency. Stamp on ownership
  changes that IES only captures once a year.
- **Access:** Public feed at publicacoes.mj.pt.
- **Priority:** HIGH — best accessible substitute for IES; keeps the
  corporate-governance picture current.

#### OpenCorporates
- **Value:** Third-party aggregator of global company registries,
  including partial Portuguese coverage pulled from IRN-visible records.
  Fills some gaps where direct IES/RCBE access is blocked.
- **Access:** opencorporates.com API — free tier (rate-limited), paid
  for bulk.
- **Priority:** LOW-MEDIUM — incomplete for Portugal, but useful as a
  cross-check for known NIFs.

---

### F. Regulatory + legal

#### Diário da República (DRE)
- **Value:** Every ministerial order (Despacho), regulamento, decree-law,
  appointment, dismissal. Lets us ask a different question: *did a
  minister sign regulation affecting a sector where they have a declared
  interest?* — structural self-dealing invisible in BASE.
- **Access:** Official API at dre.pt — structured metadata + full text.
- **Priority:** HIGH — opens the "regulatory self-dealing" axis.

#### DGSI — jurisprudência (court rulings)
- **Value:** Public court rulings indexed at dgsi.pt (STA, STJ, Tribunal
  Constitucional, relações). Would let us annotate findings with
  judicial outcomes where a declared company was party to a case.
- **Access:** Free search + retrieval at dgsi.pt; no bulk API, but
  scrape-friendly.
- **Priority:** MEDIUM — narrow overlap with our corpus, but high
  signal where it applies.

#### AT / Segurança Social — listas públicas de devedores
- **Value:** Named public lists of companies and individuals with tax /
  SS debt above legal thresholds. Under the CCP, a debtor cannot
  contract with the State — so a declared-interest company on this list
  *receiving* contracts would be a hard finding.
- **Access:**
  - AT: publicados periodicamente em portaldasfinancas.gov.pt (Lista
    de devedores).
  - Segurança Social: seg-social.pt publishes equivalent lists.
- **Priority:** MEDIUM-HIGH — rare but decisive.

---

### G. Sector regulators (on-demand, when a finding requires it)

These are narrow per-sector, but high-signal for findings whose
company operates in the regulated domain.

| Regulator | Sector | What it adds |
|---|---|---|
| BdP Supervisão | Banking, insurance, asset mgmt | Is the company a regulated financial entity? Key for any banking-adjacent politico. |
| ERSE | Energy markets | Energy concessions, tariff decisions. |
| ERSAR | Water, sanitation | Municipal water concessions, tariff oversight. |
| ANACOM | Telecoms | Spectrum licenses, telecom operators registry. |
| ANAC | Aviation | Aviation licenses. |
| Turismo de Portugal | Tourism | RNET (empreendimentos turísticos), RNAL (alojamento local), RNAVT (agências). |
| DGEG | Energy & geology | Mining concessions, hydrocarbon licenses, renewables concessions. |
| ICNF | Forest, nature | Forestry concessions, hunting grounds. |
| ERC | Media ownership | Controlling shareholders of licensed media — directly relevant to Balsemão/Impresa-style findings. |
| APA | Environment | Environmental licensing (AIA, TUA), industrial permits. |

- **Access:** All publicly searchable; few offer structured bulk data.
  Most require targeted scraping per finding.
- **Priority:** ON-DEMAND per finding — not a systematic ingest.

## Sources considered, not accessible

### CITIUS (processos judiciais)

- **Why blocked:** Per-case paywall; no bulk.
- **Workaround:** Link out from findings to manual lookup.

### Predial Online (land registry)

- **Why blocked:** Paywall + CAPTCHA, per-certificate fee.
- **Workaround:** Cite `artigo matricial + freguesia` from EpT
  declarations; link to manual lookup.

### Registo Comercial certidões

- **Why blocked:** Per-certificate fee.
- **Workaround:** IES (when ingested) partially substitutes.

### RCBE (Registo Central do Beneficiário Efetivo)

- **Why blocked:** ~€4 per consultation, no bulk.
- **Workaround:** None good. If we had RCBE, we'd see the real human
  beneficial owners behind shell companies.

### Tribunal Constitucional — pre-EpT paper declarations

- **Why blocked:** Paper archive at the Constitutional Court of
  declarações únicas filed under Lei 4/83 and Lei 7/93 before the EpT
  platform launched in March 2024. No digitization, no public search.
- **Workaround:** None. Coverage starts at EpT go-live (2024) for most
  politicians; pre-2024 declarations of any currently-serving official
  remain opaque except through targeted FOI requests.

## Sources we don't plan to ingest

| Source | Reason |
|---|---|
| IMPIC construction licenses | Narrow to construction; alvará info is implicit in BASE contracts for construction-type procedures. |
| ACT labor sanctions | Out of scope for conflict-of-interest pattern. |
| ERC media ownership | Useful for a media-concentration angle; defer. |
| APA environmental licensing | Useful for a specific angle (industrial permits); defer. |
| SNIT territorial layers | Useful for land-use investigations; defer. |
| Tribunal de Contas reports | PDF-heavy; valuable but needs LLM extraction to be useful at scale. |
| Transparência SNS | Health-service focus, orthogonal to our current corpus. |

## Peer tools — referenced, not ingested

| Tool | What it does | Why we don't duplicate |
|---|---|---|
| Analisa.pt | Contracts-focused viewer with municipal dashboards | Covers the BASE layer with a UI; we stay upstream at raw data. |
| ObraXRAY | Construction-company risk scoring via 9 state DBs | Consumer-product oriented (paid reports per NIPC); complements rather than overlaps. |
| Integrity Watch Portugal | Interests register visualization for deputies | Scope limited to deputies; our politico universe is broader. |
| centraldedados/parlamento | Open-source dataset of parlamento.pt XML feeds | We may pull from here rather than re-scrape. |

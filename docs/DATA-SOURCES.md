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
- **Sibling datasets we don't yet ingest:**
  - `Anúncios` (announcement-level records)
  - `Modificações Contratuais` (amendments — price, duration)
  - `Entidades` (registered buyer/supplier directory)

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

## Sources considered, not yet ingested

In rough priority order by expected signal value.

### IES (Informação Empresarial Simplificada) — VERIFIED BLOCKED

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

### Parlamento.pt — Atividades feeds (legislative-side, NOT yet ingested)

- **Value:** The companion `Atividades<Leg>` feed (different from
  `AtividadeDeputado<Leg>` we already ingested) gives the legislative-side
  view: every interpelação, audição, debate, vote outcome by party.
  Useful for matching a deputy's declared interests against votes their
  party group cast.
- **Access:** Same parlamento.pt URL builder, just `section=atividades`
  instead of `atividadeDeputado`.
- **Priority:** MEDIUM — would let us answer "did the politico's *party*
  vote on something affecting their declared sector?" Per-deputy
  attribution remains unavailable except for nominal-vote sessions.

### BASE Modificações Contratuais

- **Value:** Contract amendments. A contract signed at €2M that balloons
  to €8M across two amendments is recorded here, not in the main
  contratos table. Detecting overruns is a specific signal.
- **Access:** Same dados.gov.pt dataset as contracts.
- **Priority:** MEDIUM-HIGH — straightforward to add, immediately useful.

### CNE — candidatos e resultados

- **Value:** Every electoral candidate since 1976 — national, regional,
  autárquica, europeia. Extends the politico universe beyond "currently
  has an EpT filing" to "ran for office at any level, any year".
- **Access:** Bulk downloads on cne.pt / mai.gov.pt.
- **Priority:** MEDIUM — expands coverage, less about signal depth.

### Diário da República

- **Value:** Appointments, dismissals, PDM (Plano Director Municipal)
  changes including land reclassifications from rústico to urbano, specific
  industry decree-laws. The "what changed legally" stream.
- **Access:** Official API at dre.pt.
- **Priority:** MEDIUM — specific niches (rezoning investigations) but
  high-value in those niches.

### Publicações do Ministério da Justiça (MJ)

- **Value:** Deltas in the company register — who became a director of
  which company, when. Companies entering insolvency. Stamp on ownership
  changes that IES only captures once a year.
- **Access:** Public feed at publicacoes.mj.pt.
- **Priority:** MEDIUM — keeps the corporate-governance picture current.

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

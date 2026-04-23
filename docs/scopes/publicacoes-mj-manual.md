# Manual lookup runbook — Publicações MJ (Publicações de Atos Societários)

**Purpose:** answer the "who are the other sócios?" question for each
company in our current findings corpus. Automated ingestion is blocked
by reCAPTCHA v2; this runbook documents the manual one-off alternative.

**Effort:** ~15–25 minutes total for 13 companies.
**Output:** one small JSON per NIF under `datasets/ownership/<nif>.json`.

## The site

- **URL:** https://publicacoes.mj.pt/Pesquisa.aspx
- **What's published there:** every corporate act (constituição,
  transmissão de quotas, nomeação/destituição/renúncia de gerência,
  alteração do contrato, dissolução, insolvência, etc.) for every
  Portuguese company since mid-2006.

## One-time setup

Before starting, create the output directory and the template file:

```bash
mkdir -p datasets/ownership
```

The JSON schema each file follows (also under "Schema" below):

```json
{
  "nif": "501517227",
  "canonicalName": "Odraude - Construção Civil e Obras Publicas, Lda",
  "state": "active",
  "capitalSocialEUR": null,
  "shareholders": [],
  "gerentes": [],
  "notableActs": [],
  "sourceUrl": "https://publicacoes.mj.pt/Pesquisa.aspx",
  "lookedUpAt": null,
  "notes": null
}
```

## Per-company loop

For each of the 13 NIFs below, do this:

1. Open **https://publicacoes.mj.pt/Pesquisa.aspx** in a fresh tab.
2. Paste the NIF into the **NIF/NIPC** field (first field on the form).
3. Solve the **reCAPTCHA** checkbox + any image challenge.
4. Click **Pesquisar**.
5. You'll land on a results list of every act published for that NIF,
   newest first. Scroll through them end-to-end.
6. From the full history of acts, reconstruct the **current** state:
   - **shareholders**: start from the constituição (or earliest
     available), apply every *transmissão de quotas* in chronological
     order; the end state is today's ownership.
   - **gerentes**: apply every nomeação, add every *renúncia* or
     *destituição* as a removal. Survivors = current gerentes.
   - **capitalSocial**: take the value from the most recent
     *alteração de capital social* or *constituição* act.
   - **state**: "active", "dissolved", "insolvent", "suspended" —
     based on whether a dissolução / insolvência / suspensão act
     has been filed and not superseded.
7. **Note anything editorially interesting** in `notableActs`: a
   transmissão coinciding with the politico's mandate entry; a
   gerência nomeação around a contract; an insolvência; anything
   suspicious or timeline-adjacent.
8. Save as `datasets/ownership/<nif>.json`.

## Schema

```typescript
interface OwnershipRecord {
  nif: string;                // "501517227"
  canonicalName: string;      // from BASE Entidades, for cross-reference
  state: "active" | "dissolved" | "insolvent" | "suspended" | "unknown";
  capitalSocialEUR: number | null;
  shareholders: Array<{
    name: string;
    nif: string | null;       // usually only for corporate sócios
    isCompany: boolean;
    quotaEUR: number | null;
    quotaPct: number | null;  // 0..1
    since: string | null;     // "YYYY-MM-DD", if traceable
  }>;
  gerentes: Array<{
    name: string;
    role: string;             // "Gerente", "Administrador", "Presidente CA", etc.
    since: string | null;
    nif: string | null;       // almost always null for natural persons
  }>;
  notableActs: Array<{
    date: string;             // "YYYY-MM-DD"
    type: string;             // "transmissão de quotas", "insolvência", etc.
    summary: string;          // one-sentence human description
  }>;
  sourceUrl: string;           // always https://publicacoes.mj.pt/Pesquisa.aspx
  lookedUpAt: string;          // ISO timestamp when you did the lookup
  notes: string | null;        // freeform caveats
}
```

## The 13 NIFs

| NIF | Canonical name | Politico (finding) |
|---|---|---|
| 501136827 | Movex - Produção, Venda e Aluguer de Módulos Pré-Fabricados, S. A. | António Manuel Pereira Caldas de Castro Henriques |
| 501517227 | Odraude - Construção Civil e Obras Publicas, Lda | Célia Margarida Gomes Marques |
| 502437464 | Impresa - Sociedade Gestora de Participações Sociais, S.A. | Francisco José Pereira Pinto de Balsemão |
| 502503661 | Quaternaire Portugal - Consultoria para o Desenvolvimento, S.A. | Joana Taveira Almodovar |
| 504463969 | West Horse Powertrain Portugal, S.A. | Hugo Daniel Matos de Oliveira |
| 508254493 | Quadradoaometro - Consultores de Engenharia, Lda. | João Manuel Moura Rodrigues |
| 509221351 | CS' Associados - Sociedade de Advogados, SP, RL | Rita Fragoso de Rhodes Alarcão Júdice de Abreu e Mota |
| 510780962 | Eduardo Paz Ferreira & Associados — Sociedade de Advogados, SP, RL | Francisca Eugénia da Silva Dias Van Dunem |
| 513781978 | Território XXI - Gestão Integrada do Território e do Ambiente, Lda | Eduardo Nuno Rodrigues e Pinheiro |
| 513862706 | Perfect Reference - Consultoria Marketing e Eventos, Lda | Francisco Sérgio Covelinhas Lopes |
| 514132353 | Periodic Table of Events, Lda | Ana Maria Esteves Fernandes |
| 514462892 | Portugal Agora 360, Lda | Francisco Sérgio Covelinhas Lopes |
| 515742392 | Th1nk Mate, Lda. | Francisco Sérgio Covelinhas Lopes |

## Pragmatic shortcuts

- **If the act history is long**, you don't need to replay the entire
  thing — just look at the **most recent** transmissões and
  gerência-change acts. The constituição + the last ~5 acts usually
  give you the current state.
- **If a company is clearly active and straightforward** (one owner,
  one gerente, stable for years), a 2-minute read is enough.
- **If it's complex** (multiple transmissões, changes over time), note
  the date of each transmissão in `notableActs` — that's material for
  the editorial timeline.
- **If a company has NO acts published on the site** (rare — means
  founded before 2006 with no subsequent changes): mark
  `state: "unknown"` and note that in `notes`.

## After filling in

When all 13 JSONs are in `datasets/ownership/`, I'll wire them into
`src/analysis/findings.ts` the same way we wired the other sources:
each finding's `company` gains an `ownership` block, and the 13
`whatToVerify` items that ask "who are the other sócios?" either
become resolved (move to a new `verified` block) or stay as documented
open questions.

## Privacy note

If any act shows the **CC number** of a natural person (full legal
citizen-card ID), leave that out of the JSON. We only need names +
roles + dates. The names are already published in the public corporate
register, so republishing them is within the public-interest posture.
CC numbers are personal data that shouldn't be republished.

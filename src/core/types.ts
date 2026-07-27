import { z } from "zod";

export const Provenance = z.object({
  sourceId: z.string(),
  sourceUrl: z.string().url(),
  fetchedAt: z.string().datetime(),
  extractorVersion: z.string(),
});
export type Provenance = z.infer<typeof Provenance>;

export const TitularSeedRole = z.enum([
  "deputado",
  "ministro",
  "secretario_estado",
  "presidente_camara",
  "vereador",
  "outro",
]);
export type TitularSeedRole = z.infer<typeof TitularSeedRole>;

/**
 * A candidate for lookup in Entidade para a Transparência.
 * Held separately from the final `politicos` dataset — seeds drive EpT queries,
 * they are not themselves claims about a person.
 */
export const TitularSeed = z.object({
  seedId: z.string(),
  role: TitularSeedRole,
  name: z.string().min(2),
  party: z.string().optional(),
  district: z.string().optional(),
  legislature: z.string().optional(),
  organ: z.string().optional(),
  provenance: Provenance,
});
export type TitularSeed = z.infer<typeof TitularSeed>;

export const TitularSeedList = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.string().datetime(),
  seeds: z.array(TitularSeed),
});
export type TitularSeedList = z.infer<typeof TitularSeedList>;

/**
 * One deputy's activity record for a single legislature, sourced from
 * parlamento.pt's open-data feed (AtividadeDeputado<Leg>_json.txt).
 *
 * The raw upstream nests dozens of fields per deputy; we keep summary
 * counts at the top level and preserve the lists of initiatives and
 * interventions for downstream analysis.
 */
export const ParlamentoPartySpan = z.object({
  party: z.string(),
  partyId: z.number().int().nullable(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
});

export const ParlamentoInitiative = z.object({
  iniId: z.string(),
  iniNr: z.string().nullable(),
  legislature: z.string(),
  session: z.string().nullable(),
  title: z.string(),
  type: z.string().nullable(),
  typeDescription: z.string().nullable(),
});

export const ParlamentoIntervention = z.object({
  intId: z.string(),
  subject: z.string().nullable(),
  topic: z.string().nullable(),
  date: z.string().nullable(),
  legislature: z.string(),
  session: z.string().nullable(),
  publicationNr: z.string().nullable(),
  publicationPages: z.string().nullable(),
  type: z.string().nullable(),
  typeDescription: z.string().nullable(),
});

export type ParlamentoPartySpan = z.infer<typeof ParlamentoPartySpan>;
export type ParlamentoInitiative = z.infer<typeof ParlamentoInitiative>;
export type ParlamentoIntervention = z.infer<typeof ParlamentoIntervention>;

export const ParlamentoDeputyActivity = z.object({
  schemaVersion: z.literal(1),
  legislature: z.string(),
  /** parlamento BID — joins to seed file's `parlamento:<BID>` and to the URL ?BID= param. */
  deputyBid: z.number().int(),
  /** Internal cadastro ID, distinct from BID. */
  deputyCadId: z.number().int(),
  parliamentaryName: z.string(),
  fullName: z.string().nullable(),
  electoralDistrict: z.string().nullable(),
  partyHistory: z.array(ParlamentoPartySpan),
  cargo: z.string().nullable(),
  situation: z.string().nullable(),

  initiativeCount: z.number().int(),
  interventionCount: z.number().int(),
  hearingCount: z.number().int(),
  audienceCount: z.number().int(),
  travelCount: z.number().int(),
  eventCount: z.number().int(),
  requirementCount: z.number().int(),
  committeeCount: z.number().int(),

  initiatives: z.array(ParlamentoInitiative),
  interventions: z.array(ParlamentoIntervention),

  sourceId: z.literal("parlamento_atividade_deputado"),
  sourceUrl: z.string().url(),
  fetchedAt: z.string().datetime(),
  ingestorVersion: z.string(),
});
export type ParlamentoDeputyActivity = z.infer<typeof ParlamentoDeputyActivity>;

/**
 * One declaration's summary metadata, as returned by the EpT search endpoint.
 * This is the top-level per-filing record: which office, when, what nature.
 */
export const DeclarationSummary = z.object({
  declarationId: z.number().int(),
  natureType: z.number().int(),
  natureTypeLabel: z.string(),
  year: z.number().int(),
  startDate: z.string().datetime().nullable(),
  endDate: z.string().datetime().nullable(),
  entity: z.string(),
  board: z.string().nullable(),
  role: z.string(),
  deliveryDate: z.string().datetime().nullable(),
});
export type DeclarationSummary = z.infer<typeof DeclarationSummary>;

/** A decoded direct UUID field that carries a schema-known label. */
export const DecodedField = z.object({
  uuid: z.string(),
  label: z.string().nullable(),
  type: z.string(),
  value: z.unknown(),
});
export type DecodedField = z.infer<typeof DecodedField>;

/** A list row. Cells are keyed by `colN` with raw values from the declaration. */
export const DecodedListRow = z.object({
  templateUuid: z.string(),
  rowIndex: z.number().int(),
  cells: z.record(z.string(), z.unknown()),
});
export type DecodedListRow = z.infer<typeof DecodedListRow>;

/** Decoded content of one declaration — flat, no section wrapping. */
export const DeclarationContent = z.object({
  declarationId: z.number().int(),
  fields: z.array(DecodedField),
  lists: z.array(DecodedListRow),
  /** Count of fields hidden by `isVisible:false`, keyed by reason code. */
  hiddenByReason: z.record(z.string(), z.number()),
});
export type DeclarationContent = z.infer<typeof DeclarationContent>;

/**
 * A public contract as published on Portal BASE (base.gov.pt), normalized.
 * One record per row of the IMPIC XLSX export. Buyer and suppliers are parsed
 * out of the "NIF - Name" compound strings the source uses.
 */
export const Entity = z.object({
  nif: z.string().regex(/^\d{9}$/),
  name: z.string(),
});
export type Entity = z.infer<typeof Entity>;

export const Contrato = z.object({
  schemaVersion: z.literal(1),
  contractId: z.number().int(),
  year: z.number().int(),
  announcementNumber: z.string().nullable(),
  announcementType: z.string().nullable(),
  contractType: z.string().nullable(),
  procedureType: z.string().nullable(),
  object: z.string().nullable(),
  description: z.string().nullable(),
  buyer: Entity.nullable(),
  suppliers: z.array(Entity),
  competitors: z.array(Entity),
  publicationDate: z.string().datetime().nullable(),
  signingDate: z.string().datetime().nullable(),
  awardDecisionDate: z.string().datetime().nullable(),
  closeDate: z.string().datetime().nullable(),
  contractValue: z.number().nullable(),
  procedureBaseValue: z.number().nullable(),
  totalEffectiveValue: z.number().nullable(),
  cpv: z.string().nullable(),
  executionLocation: z.string().nullable(),
  executionDurationDays: z.number().nullable(),
  legalBasis: z.string().nullable(),
  fundamentAjusteDireto: z.string().nullable(),
  regime: z.string().nullable(),
  centralized: z.boolean().nullable(),
  materialCriteria: z.boolean().nullable(),
  ecological: z.boolean().nullable(),
  observations: z.string().nullable(),
  procedureDocsLink: z.string().nullable(),
  frameworkAgreementNumber: z.string().nullable(),
  frameworkAgreementDesc: z.string().nullable(),
  endContractType: z.string().nullable(),
  justifNotReducingForm: z.string().nullable(),
  sourceId: z.literal("base_contratos"),
  sourceUrl: z.string().url(),
  fetchedAt: z.string().datetime(),
  ingestorVersion: z.string(),
});
export type Contrato = z.infer<typeof Contrato>;

/**
 * BASE Modificações Contratuais — contract amendments.
 * One row per amendment event; joins to Contrato.contractId via contractId.
 * Source: dados.gov.pt/pt/datasets/contratos-publicos-portal-base-impic-
 *          modificacoes-contratuais-de-2012-a-2026
 */
export const ContratoModificacao = z.object({
  schemaVersion: z.literal(1),
  /** Joins to Contrato.contractId. An original contract can have many
   *  modifications; we store each as its own record. */
  contractId: z.number().int(),
  /** Year of the modification source file (not necessarily the amendment's
   *  own calendar year — matches the yearly XLSX split we ingest from). */
  year: z.number().int(),
  /** Legal basis cited for the modification (CCP article or equivalent). */
  fundamento: z.string().nullable(),
  /** Type of amendment act (e.g. "Acordo entre as partes", "Acto administrativo"). */
  tipoAto: z.string().nullable(),
  /** Date the modification was signed / agreed. */
  modifDate: z.string().datetime().nullable(),
  /** New contract price after the amendment. Compare vs. Contrato.contractValue. */
  priceAfterModification: z.number().nullable(),
  /** Revised execution duration in days (for duration amendments). */
  executionDurationDaysAfter: z.number().int().nullable(),
  /** Date the modification was published on the BASE portal. */
  publicationDate: z.string().datetime().nullable(),
  sourceId: z.literal("base_modificacoes"),
  sourceUrl: z.string().url(),
  fetchedAt: z.string().datetime(),
  ingestorVersion: z.string(),
});
export type ContratoModificacao = z.infer<typeof ContratoModificacao>;

/**
 * BASE Anúncios — pre-adjudication procurement announcements.
 * One row per announcement (nAnuncio, e.g. "1/2026"). Joins to
 * Contrato.announcementNumber where a contract was signed for this
 * procedure; remains unmatched when the procedure was cancelled,
 * deserted, or is still open.
 * Source: dados.gov.pt/pt/datasets/contratos-publicos-portal-base-impic-
 *          anuncios-de-2012-a-2026
 */
export const AnuncioBase = z.object({
  schemaVersion: z.literal(1),
  /** Procedure number, format "N/YYYY". Joins to Contrato.announcementNumber. */
  announcementNumber: z.string(),
  /** INCM (Imprensa Nacional-Casa da Moeda) publication ID. */
  incmId: z.number().int().nullable(),
  /** Year of the source file (matches calendar year in normal cases). */
  year: z.number().int(),
  /** Date the announcement was published on DRE. */
  publicationDate: z.string().datetime().nullable(),
  /** Buyer entity NIF. */
  buyerNif: z.string().nullable(),
  /** Buyer entity name as declared in the announcement. */
  buyerName: z.string().nullable(),
  /** Full descriptive text of the announcement (usually the procedure title). */
  description: z.string().nullable(),
  /** Direct URL to the announcement PDF on DRE. */
  announcementUrl: z.string().nullable(),
  /** DRE número. */
  drNumber: z.string().nullable(),
  /** DRE série ("1", "2", "2E", etc.). */
  drSeries: z.string().nullable(),
  /** Type of act, e.g. "Anúncio de Abertura", "Anúncio de Alteração", "Declaração de Retificação". */
  actType: z.string().nullable(),
  /** Contract kind, e.g. "Aquisição de serviços", "Empreitadas de obras públicas". */
  contractKind: z.string().nullable(),
  /** Base price / ceiling for the procedure (maximum the buyer is willing to pay). */
  basePriceEUR: z.number().nullable(),
  /** EU procurement CPV codes and descriptions, pipe-separated. */
  cpvs: z.string().nullable(),
  /** Procedure model: "Concurso público", "Concurso limitado...", etc. */
  procedureModel: z.string().nullable(),
  /** Environmental criteria flag ("Sim" / "Não"). */
  environmentalCriteria: z.string().nullable(),
  /** Bid submission deadline, in days from publication. */
  bidDeadlineDays: z.number().int().nullable(),
  /** URL to the procurement documents (peças do procedimento). */
  procedureDocsUrl: z.string().nullable(),
  sourceId: z.literal("base_anuncios"),
  sourceUrl: z.string().url(),
  fetchedAt: z.string().datetime(),
  ingestorVersion: z.string(),
});
export type AnuncioBase = z.infer<typeof AnuncioBase>;

/**
 * BASE Entidades — canonical directory of every entity that has ever
 * appeared in a Portal BASE contract, as buyer or supplier. One row per
 * unique (nifEntidade, country) pair. Superset of what contratos rows
 * embed: gives authoritative NIF→name resolution, plus aggregate
 * lifetime contract volumes by role.
 * Source: dados.gov.pt/pt/datasets/contratos-publicos-portal-base-impic-entidades
 */
export const BaseEntidade = z.object({
  schemaVersion: z.literal(1),
  /** Portuguese 9-digit NIF, or "-" for foreign entities without PT registration. */
  nif: z.string(),
  /** Canonical entity name. */
  name: z.string(),
  /** Total contracts this entity appears in (as buyer OR supplier). */
  totalContracts: z.number().int(),
  /** Count of contracts as supplier/adjudicatário. */
  supplierCount: z.number().int(),
  /** Aggregate initial contract value (€) as supplier — lifetime. */
  supplierTotalEUR: z.number(),
  /** Count of contracts as buyer/adjudicante. */
  buyerCount: z.number().int(),
  /** Aggregate initial contract value (€) as buyer — lifetime. */
  buyerTotalEUR: z.number(),
  /** Country name (e.g. "Luxemburgo"); null when Portuguese. */
  countryName: z.string().nullable(),
  /** ISO-ish 2-letter country alias (e.g. "LU"); null when Portuguese. */
  countryCode: z.string().nullable(),
  sourceId: z.literal("base_entidades"),
  sourceUrl: z.string().url(),
  fetchedAt: z.string().datetime(),
  ingestorVersion: z.string(),
});
export type BaseEntidade = z.infer<typeof BaseEntidade>;

/**
 * Unified politician record — one file per holder.
 * Written to `datasets/politicos/entries/<holderId>.json`.
 *
 * Storage is permissive: contains everything useful the EpT public API returns.
 * Publishing decisions (what to expose, redact, or gate) happen at the API /
 * site-build layer, not at storage.
 */
export const Politico = z.object({
  schemaVersion: z.literal(1),
  holderId: z.number().int(),
  name: z.string(),
  /** Titular NIF from the EpT API. */
  nif: z.string().nullable(),
  /** UUIDs of form fields the titular exercised opposition rights on (Lei 52/2019). */
  oppositionKeys: z.array(z.string()),
  declarations: z.array(DeclarationSummary),
  mostRecentDeclarationId: z.number().int().nullable(),
  content: z.array(DeclarationContent),
  provenance: Provenance,
});
export type Politico = z.infer<typeof Politico>;

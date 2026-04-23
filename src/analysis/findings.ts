/**
 * Generate a structured finding for a single politico × declared company.
 *
 * Produces:
 *   findings/<findingId>.json   — canonical, machine-readable
 *   findings/<findingId>.md     — human-readable companion
 *
 * A "finding" is a curated cross-reference: one politico, one declared
 * company NIF, and every public contract in our corpus where that NIF
 * appears as supplier or competitor. The document frames facts neutrally
 * and carries full source citations back to EpT and BASE.
 *
 * Usage:
 *   bun run src/analysis/findings.ts <holderId> <companyNif> [--slug=...]
 */

import { mkdir, readFile, readdir, writeFile, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import {
  Politico,
  type Politico as PoliticoT,
  type Contrato,
  ParlamentoDeputyActivity,
  type ParlamentoDeputyActivity as ParlamentoT,
} from "@/core/types";
import {
  COMPANY_NIF_TEMPLATES,
  LIST_TEMPLATES,
} from "@/sources/ept/list-templates";

interface DeclaredLink {
  kind: "activity" | "shareholding" | "support" | "other_activity";
  declarationId: number;
  declaredEntityName: string | null;
  declaredRole: string | null;
  declaredStartDate: string | null;
  declaredEndDate: string | null;
  declaredSocialValueEUR: number | null;
  declaredSharePercent: number | null;
}

interface ContractModification {
  /** Date the modification was signed / agreed (ISO). */
  modifDate: string | null;
  /** Type of amendment act (e.g. "Acordo entre as partes", "Acto Administrativo"). */
  tipoAto: string | null;
  /** Legal basis cited (CCP article or equivalent). */
  fundamento: string | null;
  /** New contract price after the amendment. */
  priceAfterModification: number | null;
  /** Revised execution duration in days (for duration amendments). */
  executionDurationDaysAfter: number | null;
  /** Date the amendment was published on BASE. */
  publicationDate: string | null;
}

interface ContractAnuncio {
  /** Base price / ceiling for the procedure (max the buyer was willing to pay). */
  basePriceEUR: number | null;
  /** Direct URL to the announcement PDF on Diário da República. */
  announcementUrl: string | null;
  /** EU procurement CPV codes + descriptions, pipe-separated. */
  cpvs: string | null;
  /** Procedure model from the announcement (sometimes richer than the contract's own field). */
  announcementModel: string | null;
  /** Bid submission deadline, in days from publication. */
  bidDeadlineDays: number | null;
  /** Publication date of the announcement. */
  announcementPublishedAt: string | null;
}

interface ContractFacts {
  contractId: number;
  /** Announcement number, "N/YYYY" format. Joins to BASE anúncios. */
  announcementNumber: string | null;
  signingDate: string | null;
  year: number;
  procedureType: string | null;
  /** Original contract value at signing (from the main contratos table). */
  contractValue: number | null;
  /** Final value after the latest modification, if any amendments exist.
   *  Equals contractValue when no amendments are recorded. */
  contractValueAmended: number | null;
  /** All modifications to this contract in chronological order (may be empty). */
  modifications: ContractModification[];
  /** Matched announcement metadata when the contract joins to an anúncio. */
  anuncio: ContractAnuncio | null;
  /** Derived: 1 - (contractValue / basePriceEUR). Positive = below ceiling.
   *  Null when either side is missing or basePriceEUR is 0. */
  discountPct: number | null;
  buyerName: string | null;
  buyerNif: string | null;
  object: string | null;
  side: "supplier" | "competitor";
  baseUrl: string;
}

interface ParliamentarySection {
  /** Whether the politico's name was matched to one or more deputy BIDs. */
  matched: boolean;
  matchedDeputyBids: number[];
  matchAmbiguous: boolean;
  legislaturesServed: string[];
  parties: string[];
  partyHistory: Array<{
    party: string;
    legislature: string;
    startDate: string | null;
    endDate: string | null;
  }>;
  totalInitiatives: number;
  totalInterventions: number;
  totalCommittees: number;
  /** Up to 25 sponsored bills, most-recent first if dates were available. */
  sampleInitiatives: Array<{
    legislature: string;
    type: string | null;
    title: string;
    iniId: string;
  }>;
  /** Up to 25 plenary interventions, with date when available. */
  sampleInterventions: Array<{
    date: string | null;
    legislature: string;
    subject: string;
  }>;
}

/**
 * Hand-written editorial layer. Optional. When present, the site renders it
 * prominently above the raw data tables. When absent, the auto-generated
 * `title` and `summary` are used.
 */
interface Editorial {
  /** Short display title — 6-12 words, fits on one line. Rendered as the H1. */
  title?: string;
  /** Standfirst/dek: the compound thesis sentence. Rendered below the title. */
  headline: string;
  /** One-sentence hook — the most important fact a journalist would lead with. */
  lede: string;
  /** 3-5 compact fact cards. Order matters: most striking first. */
  keyFacts: Array<{ label: string; value: string; note?: string | null }>;
  /** Markdown narrative, 3-5 paragraphs. Descriptive voice, neutral framing. */
  narrative: string;
  /** Timeline events, in chronological order. */
  timeline?: Array<{
    date: string; // ISO or "YYYY-MM"
    event: string;
    kind?: "role" | "contract" | "declaration";
  }>;
  /** Annotated notable contracts. */
  notableContracts?: Array<{
    contractId: number;
    annotation: string;
  }>;
  /** Concrete leads a journalist could follow up on. */
  whatToVerify?: string[];
  /** ISO timestamp of when a human last touched this editorial layer. */
  lastReviewedAt?: string;
}

interface Finding {
  schemaVersion: 1;
  findingId: string;
  generatedAt: string;
  status: "draft" | "published";
  title: string;
  summary: string;
  /** Optional hand-written editorial layer; see Editorial above. */
  editorial?: Editorial;
  politico: {
    holderId: number;
    name: string;
    eptTitularUrl: string;
    officeHistory: Array<{
      role: string;
      entity: string;
      board: string | null;
      startDate: string | null;
      endDate: string | null;
    }>;
  };
  company: {
    nif: string;
    declaredNames: string[];
    /** Canonical BASE Entidades record when the NIF matches the directory.
     *  Gives lifetime all-time contract volumes (typically broader than our
     *  2012+ corpus) and canonical name resolution. Null when the NIF has
     *  never appeared in any BASE contract. */
    entidade: {
      canonicalName: string;
      supplierCountLifetime: number;
      supplierTotalEURLifetime: number;
      buyerCountLifetime: number;
      buyerTotalEURLifetime: number;
      countryName: string | null;
      countryCode: string | null;
    } | null;
  };
  declaredLinks: DeclaredLink[];
  contracts: {
    supplier: ContractFacts[];
    competitor: ContractFacts[];
  };
  totals: {
    supplierCount: number;
    competitorCount: number;
    supplierValueEUR: number;
    /** Sum of final contract values after latest modifications (= supplierValueEUR when no amendments exist). */
    supplierValueAmendedEUR: number;
    /** Number of supplier contracts with at least one recorded modification. */
    amendedContractCount: number;
    /** supplierValueAmendedEUR - supplierValueEUR. Positive = cost overruns; negative = reductions. */
    supplierValueAmendmentDeltaEUR: number;
    /** Count of supplier contracts joined to a BASE anúncio. */
    supplierWithAnuncioCount: number;
    /** Sum of base prices (ceilings) across supplier contracts with matched anúncios. */
    supplierBasePriceTotalEUR: number;
    /** Sum of contractValue over the same subset — compare against supplierBasePriceTotalEUR. */
    supplierValueOfWithAnuncio: number;
    /** Arithmetic mean discount (1 - value/ceiling). Positive = below ceiling. */
    meanDiscountPct: number | null;
    yearRange: [number, number] | null;
    distinctBuyers: number;
    byProcedureType: Record<string, { count: number; valueEUR: number }>;
    byBuyer: Array<{
      buyerName: string;
      buyerNif: string | null;
      count: number;
      valueEUR: number;
      /** Canonical BASE Entidades name for this NIF (null if unmatched). */
      canonicalName: string | null;
      countryCode: string | null;
    }>;
  };
  /** Optional: present only if the politico is matched to a deputy in our parlamento corpus. */
  parliamentary: ParliamentarySection | null;
  sources: string[];
  disclaimer: string;
}

const DISCLAIMER =
  "Este documento apresenta factos oficiais: declarações públicas do titular na Entidade para a Transparência (entidadetransparencia.pt) e contratos públicos no Portal BASE (base.gov.pt / dados.gov.pt). A existência de sobreposição entre os factos declarados e os contratos celebrados NÃO constitui, por si, uma acusação de ilegalidade. Destina-se a triagem e escrutínio público por cidadãos, jornalistas e autoridades competentes.";

function baseContractUrl(contractId: number): string {
  return `https://www.base.gov.pt/Base4/pt/detalhe/?type=contratos&id=${contractId}`;
}

function parseNumeric(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
}

function collectDeclaredLinks(politico: PoliticoT, companyNif: string): DeclaredLink[] {
  const out: DeclaredLink[] = [];
  for (const decl of politico.content) {
    for (const row of decl.lists) {
      const tpl = LIST_TEMPLATES[row.templateUuid];
      if (!tpl?.nifCol) continue;
      if (!COMPANY_NIF_TEMPLATES.includes(row.templateUuid as never)) continue;
      const nif = String(row.cells[tpl.nifCol] ?? "").trim();
      if (nif !== companyNif) continue;

      const nameVal = tpl.entityNameCol ? row.cells[tpl.entityNameCol] : null;
      const roleVal = tpl.roleCol ? row.cells[tpl.roleCol] : null;
      const startVal = tpl.startDateCol ? row.cells[tpl.startDateCol] : null;
      const endVal = tpl.endDateCol ? row.cells[tpl.endDateCol] : null;
      const valueVal = tpl.valueCol ? row.cells[tpl.valueCol] : null;
      // Shareholding list: col5 is share percent.
      const sharePct =
        tpl.kind === "shareholdings" ? parseNumeric(row.cells["col5"]) : null;

      const kindMap: Record<string, DeclaredLink["kind"]> = {
        activities: "activity",
        shareholdings: "shareholding",
        supports_benefits: "support",
        other_activities: "other_activity",
      };
      const kind = kindMap[tpl.kind];
      if (!kind) continue;

      out.push({
        kind,
        declarationId: decl.declarationId,
        declaredEntityName: nameVal ? String(nameVal).trim() : null,
        declaredRole: roleVal ? String(roleVal).trim() : null,
        declaredStartDate: startVal ? String(startVal).trim() : null,
        declaredEndDate: endVal ? String(endVal).trim() : null,
        declaredSocialValueEUR: parseNumeric(valueVal),
        declaredSharePercent: sharePct,
      });
    }
  }
  return out;
}

/**
 * Load all contract modifications from datasets/contratos-modificacoes/ into
 * a Map keyed by contractId. Values are chronologically-sorted arrays of
 * ContractModification records. Returns an empty map if the directory
 * doesn't exist yet (backwards-compatible with corpora that predate the
 * modificações ingest).
 */
async function loadModificationsByContract(
  modificacoesDir: string,
): Promise<Map<number, ContractModification[]>> {
  const out = new Map<number, ContractModification[]>();
  let files: string[] = [];
  try {
    files = (await readdir(modificacoesDir))
      .filter((f) => /^modificacoes-\d{4}\.ndjson$/.test(f))
      .sort();
  } catch {
    return out; // directory missing → no amendments known
  }
  for (const file of files) {
    const rl = createInterface({
      input: createReadStream(`${modificacoesDir}/${file}`, { encoding: "utf8" }),
      crlfDelay: Infinity,
    });
    for await (const line of rl) {
      if (!line.trim()) continue;
      const m = JSON.parse(line) as {
        contractId: number;
        modifDate: string | null;
        tipoAto: string | null;
        fundamento: string | null;
        priceAfterModification: number | null;
        executionDurationDaysAfter: number | null;
        publicationDate: string | null;
      };
      const arr = out.get(m.contractId) ?? [];
      arr.push({
        modifDate: m.modifDate,
        tipoAto: m.tipoAto,
        fundamento: m.fundamento,
        priceAfterModification: m.priceAfterModification,
        executionDurationDaysAfter: m.executionDurationDaysAfter,
        publicationDate: m.publicationDate,
      });
      out.set(m.contractId, arr);
    }
  }
  // Sort each contract's amendments by modifDate ASC (earliest first).
  for (const arr of out.values()) {
    arr.sort((a, b) => (a.modifDate ?? "").localeCompare(b.modifDate ?? ""));
  }
  return out;
}

interface EntidadeRecord {
  canonicalName: string;
  supplierCountLifetime: number;
  supplierTotalEURLifetime: number;
  buyerCountLifetime: number;
  buyerTotalEURLifetime: number;
  countryName: string | null;
  countryCode: string | null;
}

/**
 * Stream-scan datasets/base-entidades/entidades.ndjson collecting the
 * records matching the given NIFs. We don't build a full NIF→record map
 * because the file is 207k lines / ~90 MB and we typically only want
 * a dozen NIFs per finding. One pass, O(file) time, O(|nifs|) memory.
 * Returns empty when the directory doesn't exist (backwards-compatible).
 */
async function lookupEntidades(
  entidadesPath: string,
  nifs: Set<string>,
): Promise<Map<string, EntidadeRecord>> {
  const out = new Map<string, EntidadeRecord>();
  if (nifs.size === 0) return out;
  try {
    await stat(entidadesPath);
  } catch {
    return out;
  }
  const rl = createInterface({
    input: createReadStream(entidadesPath, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });
  for await (const line of rl) {
    if (!line.trim()) continue;
    // Cheap early filter: if none of the wanted NIFs appear in the line,
    // skip the JSON parse entirely. Saves real wall time on 207k lines.
    let any = false;
    for (const n of nifs) {
      if (line.indexOf(`"nif":"${n}"`) !== -1) {
        any = true;
        break;
      }
    }
    if (!any) continue;
    try {
      const e = JSON.parse(line);
      if (nifs.has(e.nif) && !out.has(e.nif)) {
        out.set(e.nif, {
          canonicalName: e.name,
          supplierCountLifetime: e.supplierCount,
          supplierTotalEURLifetime: e.supplierTotalEUR,
          buyerCountLifetime: e.buyerCount,
          buyerTotalEURLifetime: e.buyerTotalEUR,
          countryName: e.countryName,
          countryCode: e.countryCode,
        });
      }
    } catch {
      // skip malformed
    }
    if (out.size === nifs.size) break; // all found early
  }
  return out;
}

/**
 * Load all BASE anúncios into a Map keyed by the composite
 * "announcementNumber|buyerNif". The nAnuncio format "N/YYYY" is
 * sequential *per buyer*, not globally unique — the same number can
 * (and often does) appear for multiple buyers in the same year.
 * When multiple records share the same composite key (e.g. an "Anúncio
 * de Abertura" plus a later "Anúncio de Alteração"), we keep the
 * earliest publicationDate as the canonical opening-of-procedure record.
 * Returns empty map if directory is missing.
 */
async function loadAnunciosByNumber(
  anunciosDir: string,
): Promise<Map<string, ContractAnuncio>> {
  const out = new Map<string, ContractAnuncio>();
  let files: string[] = [];
  try {
    files = (await readdir(anunciosDir))
      .filter((f) => /^anuncios-\d{4}\.ndjson$/.test(f))
      .sort();
  } catch {
    return out;
  }
  const earliest = new Map<string, { pubDate: string; record: any }>();
  for (const file of files) {
    const rl = createInterface({
      input: createReadStream(`${anunciosDir}/${file}`, { encoding: "utf8" }),
      crlfDelay: Infinity,
    });
    for await (const line of rl) {
      if (!line.trim()) continue;
      const a = JSON.parse(line) as {
        announcementNumber: string;
        buyerNif: string | null;
        publicationDate: string | null;
        basePriceEUR: number | null;
        announcementUrl: string | null;
        cpvs: string | null;
        procedureModel: string | null;
        bidDeadlineDays: number | null;
      };
      if (!a.buyerNif) continue;
      const key = `${a.announcementNumber}|${a.buyerNif}`;
      const pd = a.publicationDate ?? "";
      const prev = earliest.get(key);
      if (!prev || pd < prev.pubDate) {
        earliest.set(key, { pubDate: pd, record: a });
      }
    }
  }
  for (const [key, { record }] of earliest.entries()) {
    out.set(key, {
      basePriceEUR: record.basePriceEUR,
      announcementUrl: record.announcementUrl,
      cpvs: record.cpvs,
      announcementModel: record.procedureModel,
      bidDeadlineDays: record.bidDeadlineDays,
      announcementPublishedAt: record.publicationDate,
    });
  }
  return out;
}

async function collectContracts(
  companyNif: string,
  contratosDir: string,
  modificacoesDir: string,
  anunciosDir: string,
): Promise<ContractFacts[]> {
  const modsByContract = await loadModificationsByContract(modificacoesDir);
  const anunciosByNum = await loadAnunciosByNumber(anunciosDir);

  const out: ContractFacts[] = [];
  const files = (await readdir(contratosDir))
    .filter((f) => /^contratos-\d{4}\.ndjson$/.test(f))
    .sort();

  for (const file of files) {
    const rl = createInterface({
      input: createReadStream(`${contratosDir}/${file}`, { encoding: "utf8" }),
      crlfDelay: Infinity,
    });
    for await (const line of rl) {
      if (!line.trim()) continue;
      const c = JSON.parse(line) as Contrato;
      const isSupplier = c.suppliers.some((s) => s.nif === companyNif);
      const isCompetitor =
        !isSupplier && c.competitors.some((s) => s.nif === companyNif);
      if (!isSupplier && !isCompetitor) continue;

      const modifications = modsByContract.get(c.contractId) ?? [];
      // Latest modification with a non-null priceAfterModification defines
      // the amended value. If none exists, we fall back to the original.
      const lastPriceMod = [...modifications]
        .reverse()
        .find((m) => m.priceAfterModification !== null);
      const contractValueAmended =
        lastPriceMod?.priceAfterModification ?? c.contractValue;

      const anuncio =
        c.announcementNumber && c.buyer?.nif
          ? anunciosByNum.get(`${c.announcementNumber}|${c.buyer.nif}`) ?? null
          : null;
      const discountPct =
        anuncio &&
        anuncio.basePriceEUR &&
        anuncio.basePriceEUR > 0 &&
        c.contractValue !== null
          ? 1 - c.contractValue / anuncio.basePriceEUR
          : null;

      out.push({
        contractId: c.contractId,
        announcementNumber: c.announcementNumber,
        signingDate: c.signingDate,
        year: c.year,
        procedureType: c.procedureType,
        contractValue: c.contractValue,
        contractValueAmended,
        modifications,
        anuncio,
        discountPct,
        buyerName: c.buyer?.name ?? null,
        buyerNif: c.buyer?.nif ?? null,
        object: c.object,
        side: isSupplier ? "supplier" : "competitor",
        baseUrl: baseContractUrl(c.contractId),
      });
    }
  }
  // Stable order: by signing date descending, contractId as tiebreaker.
  out.sort((a, b) => {
    const ad = a.signingDate ?? "";
    const bd = b.signingDate ?? "";
    if (ad !== bd) return bd.localeCompare(ad);
    return b.contractId - a.contractId;
  });
  return out;
}

function computeTotals(contracts: ContractFacts[]) {
  const supplier = contracts.filter((c) => c.side === "supplier");
  const competitor = contracts.filter((c) => c.side === "competitor");
  const supplierValueEUR = supplier.reduce((a, c) => a + (c.contractValue ?? 0), 0);
  const supplierValueAmendedEUR = supplier.reduce(
    (a, c) => a + (c.contractValueAmended ?? c.contractValue ?? 0),
    0,
  );
  const amendedContractCount = supplier.filter(
    (c) => c.modifications && c.modifications.length > 0,
  ).length;

  // Base-price aggregation: sum ceilings for contracts where we have a
  // matched anúncio, plus a simple arithmetic mean of per-contract
  // discounts. Both are over the subset with known base price.
  const supplierWithAnuncio = supplier.filter(
    (c) => c.anuncio && c.anuncio.basePriceEUR !== null && c.anuncio.basePriceEUR > 0,
  );
  const supplierBasePriceTotalEUR = supplierWithAnuncio.reduce(
    (a, c) => a + (c.anuncio!.basePriceEUR ?? 0),
    0,
  );
  const supplierValueOfWithAnuncio = supplierWithAnuncio.reduce(
    (a, c) => a + (c.contractValue ?? 0),
    0,
  );
  const discountSamples = supplierWithAnuncio
    .map((c) => c.discountPct)
    .filter((d): d is number => d !== null);
  const meanDiscountPct =
    discountSamples.length > 0
      ? discountSamples.reduce((a, d) => a + d, 0) / discountSamples.length
      : null;

  const byProc: Record<string, { count: number; valueEUR: number }> = {};
  for (const c of supplier) {
    const key = c.procedureType ?? "—";
    const e = (byProc[key] ??= { count: 0, valueEUR: 0 });
    e.count++;
    e.valueEUR += c.contractValue ?? 0;
  }

  const byBuyerMap = new Map<
    string,
    {
      buyerName: string;
      buyerNif: string | null;
      count: number;
      valueEUR: number;
      canonicalName: string | null;
      countryCode: string | null;
    }
  >();
  for (const c of supplier) {
    const key = c.buyerNif ?? c.buyerName ?? "—";
    const e =
      byBuyerMap.get(key) ??
      {
        buyerName: c.buyerName ?? "—",
        buyerNif: c.buyerNif,
        count: 0,
        valueEUR: 0,
        canonicalName: null,
        countryCode: null,
      };
    e.count++;
    e.valueEUR += c.contractValue ?? 0;
    byBuyerMap.set(key, e);
  }
  const byBuyer = Array.from(byBuyerMap.values()).sort(
    (a, b) => b.valueEUR - a.valueEUR,
  );

  const years = supplier
    .map((c) => c.year)
    .filter((y): y is number => typeof y === "number" && !Number.isNaN(y));
  const yearRange =
    years.length > 0 ? ([Math.min(...years), Math.max(...years)] as [number, number]) : null;

  return {
    supplierCount: supplier.length,
    competitorCount: competitor.length,
    supplierValueEUR,
    supplierValueAmendedEUR,
    amendedContractCount,
    supplierValueAmendmentDeltaEUR: supplierValueAmendedEUR - supplierValueEUR,
    /** Count of supplier contracts with a matched anúncio (basePrice known). */
    supplierWithAnuncioCount: supplierWithAnuncio.length,
    /** Sum of ceilings across supplier contracts with known base price. */
    supplierBasePriceTotalEUR,
    /** Sum of contractValue over the same subset — pair against basePriceTotal. */
    supplierValueOfWithAnuncio,
    /** Arithmetic mean of per-contract discount (positive = below ceiling). */
    meanDiscountPct,
    yearRange,
    distinctBuyers: byBuyerMap.size,
    byProcedureType: byProc,
    byBuyer,
  };
}

function tokenizeName(name: string): Set<string> {
  return new Set(
    name
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .replace(/[^a-z\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length > 1),
  );
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Load every deputy activity NDJSON in datasets/parlamento/ and build
 * an in-memory index. Returns null if the directory doesn't exist —
 * findings remain produceable without parlamento data.
 */
async function loadDeputyIndex(
  dir = "datasets/parlamento",
): Promise<{
  byBid: Map<number, ParlamentoT[]>;
  nameTokensByBid: Map<number, Set<string>>;
} | null> {
  if (!(await fileExists(dir))) return null;
  const files = (await readdir(dir))
    .filter((f) => f.startsWith("atividade-") && f.endsWith(".ndjson"))
    .sort();
  if (files.length === 0) return null;

  const byBid = new Map<number, ParlamentoT[]>();
  for (const f of files) {
    const stream = createReadStream(`${dir}/${f}`, { encoding: "utf8" });
    const rl = createInterface({ input: stream, crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.trim()) continue;
      const parsed = ParlamentoDeputyActivity.safeParse(JSON.parse(line));
      if (!parsed.success) continue;
      const a = parsed.data;
      const arr = byBid.get(a.deputyBid) ?? [];
      arr.push(a);
      byBid.set(a.deputyBid, arr);
    }
  }

  const nameTokensByBid = new Map<number, Set<string>>();
  for (const [bid, activities] of byBid) {
    const tokens = new Set<string>();
    for (const a of activities) {
      for (const t of tokenizeName(a.parliamentaryName)) tokens.add(t);
      if (a.fullName) for (const t of tokenizeName(a.fullName)) tokens.add(t);
    }
    nameTokensByBid.set(bid, tokens);
  }
  return { byBid, nameTokensByBid };
}

function findDeputyMatches(
  politicoName: string,
  nameTokensByBid: Map<number, Set<string>>,
): number[] {
  const pTokens = tokenizeName(politicoName);
  if (pTokens.size < 2) return [];
  const matches: number[] = [];
  for (const [bid, dTokens] of nameTokensByBid) {
    let allPresent = true;
    for (const t of pTokens) {
      if (!dTokens.has(t)) {
        allPresent = false;
        break;
      }
    }
    if (allPresent) matches.push(bid);
  }
  return matches;
}

function summarizeParliamentary(
  bids: number[],
  byBid: Map<number, ParlamentoT[]>,
): ParliamentarySection {
  const ambiguous = bids.length > 1;
  const activities = bids.flatMap((b) => byBid.get(b) ?? []);

  const allParties = new Set<string>();
  const partyHistory: ParliamentarySection["partyHistory"] = [];
  let totalInitiatives = 0;
  let totalInterventions = 0;
  let totalCommittees = 0;
  const sampleInitiatives: ParliamentarySection["sampleInitiatives"] = [];
  const sampleInterventions: ParliamentarySection["sampleInterventions"] = [];

  for (const a of activities) {
    totalInitiatives += a.initiativeCount;
    totalInterventions += a.interventionCount;
    totalCommittees += a.committeeCount;
    for (const p of a.partyHistory) {
      allParties.add(p.party);
      partyHistory.push({
        party: p.party,
        legislature: a.legislature,
        startDate: p.startDate,
        endDate: p.endDate,
      });
    }
    for (const i of a.initiatives) {
      sampleInitiatives.push({
        legislature: i.legislature,
        type: i.typeDescription ?? i.type,
        title: i.title,
        iniId: i.iniId,
      });
    }
    for (const i of a.interventions) {
      sampleInterventions.push({
        date: i.date,
        legislature: i.legislature,
        subject: (i.subject ?? i.topic ?? "").slice(0, 240),
      });
    }
  }

  // Sort: most-recent first by legislature roman number desc, then by date desc.
  const legOrder = (l: string) => {
    const map: Record<string, number> = {
      I: 1,  II: 2,  III: 3,  IV: 4,  V: 5,
      VI: 6, VII: 7, VIII: 8, IX: 9,  X: 10,
      XI: 11, XII: 12, XIII: 13, XIV: 14, XV: 15, XVI: 16, XVII: 17,
    };
    return map[l] ?? 0;
  };
  sampleInitiatives.sort((a, b) => legOrder(b.legislature) - legOrder(a.legislature));
  sampleInterventions.sort((a, b) => {
    const lo = legOrder(b.legislature) - legOrder(a.legislature);
    if (lo !== 0) return lo;
    return (b.date ?? "").localeCompare(a.date ?? "");
  });

  return {
    matched: bids.length > 0,
    matchedDeputyBids: bids,
    matchAmbiguous: ambiguous,
    legislaturesServed: Array.from(new Set(activities.map((a) => a.legislature))),
    parties: Array.from(allParties),
    partyHistory,
    totalInitiatives,
    totalInterventions,
    totalCommittees,
    sampleInitiatives: sampleInitiatives.slice(0, 25),
    sampleInterventions: sampleInterventions.slice(0, 25),
  };
}

function officeHistoryFrom(politico: PoliticoT) {
  return politico.declarations.map((d) => ({
    role: d.role,
    entity: d.entity,
    board: d.board,
    startDate: d.startDate,
    endDate: d.endDate,
  }));
}

function formatEUR(n: number): string {
  return new Intl.NumberFormat("pt-PT", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  }).format(n);
}

function renderMarkdown(f: Finding): string {
  const lines: string[] = [];
  lines.push(`# ${f.title}`);
  lines.push("");
  lines.push(`> **Status:** ${f.status}  ·  Gerado em ${f.generatedAt.slice(0, 10)}`);
  lines.push("");
  lines.push(f.summary);
  lines.push("");
  lines.push("---");
  lines.push("");
  lines.push(`## Titular`);
  lines.push(`- **Nome:** ${f.politico.name}`);
  lines.push(`- **EpT:** <${f.politico.eptTitularUrl}>`);
  if (f.politico.officeHistory.length > 0) {
    lines.push(`- **Histórico de cargos declarados:**`);
    for (const o of f.politico.officeHistory) {
      const start = o.startDate?.slice(0, 10) ?? "—";
      const end = o.endDate?.slice(0, 10) ?? "(em curso)";
      lines.push(`  - ${o.role} — ${o.entity}${o.board ? ` / ${o.board}` : ""}  (${start} → ${end})`);
    }
  }
  lines.push("");
  lines.push(`## Empresa`);
  lines.push(`- **NIF:** ${f.company.nif}`);
  lines.push(`- **Designações declaradas:** ${f.company.declaredNames.join(" / ")}`);
  lines.push("");
  lines.push(`## Ligações declaradas pelo titular`);
  for (const l of f.declaredLinks) {
    const start = l.declaredStartDate?.slice(0, 10) ?? "—";
    const end = l.declaredEndDate?.slice(0, 10) ?? "(em curso)";
    const kindLabel: Record<DeclaredLink["kind"], string> = {
      activity: "Atividade",
      shareholding: "Participação social",
      support: "Apoio/benefício",
      other_activity: "Outra atividade",
    };
    const extra: string[] = [];
    if (l.declaredRole) extra.push(`papel: ${l.declaredRole}`);
    if (l.declaredSocialValueEUR) extra.push(`valor declarado: ${formatEUR(l.declaredSocialValueEUR)}`);
    if (l.declaredSharePercent !== null) extra.push(`participação: ${(l.declaredSharePercent * 100).toFixed(0)}%`);
    lines.push(`- **${kindLabel[l.kind]}** em ${l.declaredEntityName ?? f.company.nif} (${start} → ${end})${extra.length > 0 ? ` · ${extra.join(" · ")}` : ""}`);
  }
  lines.push("");
  lines.push(`## Totais (contratos onde a empresa aparece como *adjudicatária*)`);
  lines.push(`- **Contratos:** ${f.totals.supplierCount}`);
  lines.push(`- **Valor total:** ${formatEUR(f.totals.supplierValueEUR)}`);
  if (f.totals.yearRange) {
    lines.push(`- **Intervalo temporal:** ${f.totals.yearRange[0]}–${f.totals.yearRange[1]}`);
  }
  lines.push(`- **Adjudicantes distintos:** ${f.totals.distinctBuyers}`);
  lines.push("");
  lines.push(`### Por tipo de procedimento`);
  for (const [proc, stat] of Object.entries(f.totals.byProcedureType).sort(
    (a, b) => b[1].valueEUR - a[1].valueEUR,
  )) {
    lines.push(`- ${proc}: ${stat.count} contratos · ${formatEUR(stat.valueEUR)}`);
  }
  lines.push("");
  lines.push(`### Top 10 adjudicantes`);
  for (const b of f.totals.byBuyer.slice(0, 10)) {
    lines.push(
      `- ${b.buyerName} (NIF ${b.buyerNif ?? "—"}): ${b.count} contratos · ${formatEUR(b.valueEUR)}`,
    );
  }
  lines.push("");
  lines.push(`## Contratos (adjudicatária) — últimos 30`);
  lines.push("");
  lines.push("| Data | Valor | Procedimento | Adjudicante | Objeto | BASE |");
  lines.push("|---|---:|---|---|---|---|");
  for (const c of f.contracts.supplier.slice(0, 30)) {
    const d = c.signingDate?.slice(0, 10) ?? "—";
    const v = c.contractValue !== null ? formatEUR(c.contractValue) : "—";
    const obj = (c.object ?? "—").replace(/\|/g, "\\|").replace(/\n/g, " ").slice(0, 80);
    lines.push(
      `| ${d} | ${v} | ${c.procedureType ?? "—"} | ${(c.buyerName ?? "—").slice(0, 40)} | ${obj} | [link](${c.baseUrl}) |`,
    );
  }
  if (f.contracts.supplier.length > 30) {
    lines.push("");
    lines.push(
      `(… +${f.contracts.supplier.length - 30} contratos adjudicatária no JSON completo)`,
    );
  }
  if (f.contracts.competitor.length > 0) {
    lines.push("");
    lines.push(`## Participações como concorrente (não adjudicatária) — últimos 10`);
    lines.push("");
    lines.push("| Data | Valor | Procedimento | Adjudicante | Objeto |");
    lines.push("|---|---:|---|---|---|");
    for (const c of f.contracts.competitor.slice(0, 10)) {
      const d = c.signingDate?.slice(0, 10) ?? "—";
      const v = c.contractValue !== null ? formatEUR(c.contractValue) : "—";
      const obj = (c.object ?? "—").replace(/\|/g, "\\|").replace(/\n/g, " ").slice(0, 80);
      lines.push(
        `| ${d} | ${v} | ${c.procedureType ?? "—"} | ${(c.buyerName ?? "—").slice(0, 40)} | ${obj} |`,
      );
    }
  }
  lines.push("");
  if (f.parliamentary && f.parliamentary.matched) {
    const p = f.parliamentary;
    lines.push("");
    lines.push(`## Atividade parlamentar (Assembleia da República)`);
    lines.push("");
    if (p.matchAmbiguous) {
      lines.push(
        `> ⚠ Correspondência de nome ambígua: o nome corresponde a ${p.matchedDeputyBids.length} deputados (BIDs ${p.matchedDeputyBids.join(", ")}). Os números abaixo agregam todos.`,
      );
      lines.push("");
    }
    lines.push(`- **BID(s) parlamentar(es):** ${p.matchedDeputyBids.join(", ")}`);
    lines.push(`- **Legislaturas servidas:** ${p.legislaturesServed.join(", ")}`);
    lines.push(`- **Grupos parlamentares:** ${p.parties.join(", ")}`);
    lines.push(`- **Iniciativas patrocinadas:** ${p.totalInitiatives}`);
    lines.push(`- **Intervenções em plenário:** ${p.totalInterventions}`);
    lines.push(`- **Comissões em que serviu:** ${p.totalCommittees}`);
    if (p.partyHistory.length > 0) {
      lines.push("");
      lines.push(`### Histórico de grupo parlamentar`);
      for (const ph of p.partyHistory) {
        const start = ph.startDate?.slice(0, 10) ?? "—";
        const end = ph.endDate?.slice(0, 10) ?? "(em curso)";
        lines.push(`- ${ph.party} — ${ph.legislature} Legislatura  (${start} → ${end})`);
      }
    }
    if (p.sampleInitiatives.length > 0) {
      lines.push("");
      lines.push(`### Iniciativas patrocinadas (até 25, mais recentes primeiro)`);
      lines.push("");
      lines.push("| Legislatura | Tipo | Título |");
      lines.push("|---|---|---|");
      for (const i of p.sampleInitiatives) {
        const title = i.title.replace(/\|/g, "\\|").replace(/\n/g, " ").slice(0, 200);
        lines.push(`| ${i.legislature} | ${i.type ?? "—"} | ${title} |`);
      }
    }
    if (p.sampleInterventions.length > 0) {
      lines.push("");
      lines.push(`### Intervenções em plenário (até 25, mais recentes primeiro)`);
      lines.push("");
      lines.push("| Data | Legislatura | Tema |");
      lines.push("|---|---|---|");
      for (const iv of p.sampleInterventions) {
        const subj = iv.subject.replace(/\|/g, "\\|").replace(/\n/g, " ").slice(0, 200);
        lines.push(`| ${iv.date?.slice(0, 10) ?? "—"} | ${iv.legislature} | ${subj} |`);
      }
    }
  }
  lines.push("");
  lines.push(`## Fontes`);
  for (const s of f.sources) lines.push(`- <${s}>`);
  lines.push("");
  lines.push(`---`);
  lines.push("");
  lines.push(`> ${f.disclaimer}`);
  lines.push("");
  return lines.join("\n");
}

async function main() {
  const args = process.argv.slice(2);
  let slug: string | undefined;
  const positional: string[] = [];
  for (const a of args) {
    if (a.startsWith("--slug=")) slug = a.slice("--slug=".length);
    else positional.push(a);
  }
  if (positional.length !== 2) {
    console.error("Usage: bun run src/analysis/findings.ts <holderId> <companyNif> [--slug=...]");
    process.exit(2);
  }
  const holderId = parseInt(positional[0]!, 10);
  const companyNif = positional[1]!;
  if (Number.isNaN(holderId)) {
    console.error("holderId must be a number");
    process.exit(2);
  }

  const politicoPath = `datasets/politicos/entries/${holderId}.json`;
  const raw = JSON.parse(await readFile(politicoPath, "utf8")) as unknown;
  const politico = Politico.parse(raw);

  console.log(`→ building finding: ${politico.name} × NIF ${companyNif}`);

  console.log(`  loading parlamento index…`);
  const deputyIndex = await loadDeputyIndex();
  let parliamentary: ParliamentarySection | null = null;
  if (deputyIndex) {
    const bids = findDeputyMatches(politico.name, deputyIndex.nameTokensByBid);
    if (bids.length > 0) {
      parliamentary = summarizeParliamentary(bids, deputyIndex.byBid);
      console.log(
        `  parlamento: matched BID(s) ${bids.join(",")}  parties=${parliamentary.parties.join(",")}  bills=${parliamentary.totalInitiatives}  intervs=${parliamentary.totalInterventions}`,
      );
    } else {
      console.log(`  parlamento: no deputy match for this politico`);
    }
  }

  const declaredLinks = collectDeclaredLinks(politico, companyNif);
  if (declaredLinks.length === 0) {
    console.warn(
      `⚠ no declared links for NIF ${companyNif} in ${politico.name}'s declarations — continuing anyway`,
    );
  }

  const declaredNames = Array.from(
    new Set(
      declaredLinks
        .map((l) => l.declaredEntityName)
        .filter((s): s is string => !!s && s.length > 0),
    ),
  );
  if (declaredNames.length === 0) declaredNames.push(`NIF ${companyNif}`);

  const contracts = await collectContracts(
    companyNif,
    "datasets/contratos",
    "datasets/contratos-modificacoes",
    "datasets/anuncios",
  );
  const supplier = contracts.filter((c) => c.side === "supplier");
  const competitor = contracts.filter((c) => c.side === "competitor");
  const totals = computeTotals(contracts);

  // Enrich with canonical BASE Entidades records for the company + top
  // 10 buyers. Stream-scan with early-exit to avoid loading the full
  // 207k-line directory into memory.
  const entidadeNifs = new Set<string>([companyNif]);
  for (const b of totals.byBuyer.slice(0, 10)) {
    if (b.buyerNif) entidadeNifs.add(b.buyerNif);
  }
  const entidades = await lookupEntidades(
    "datasets/base-entidades/entidades.ndjson",
    entidadeNifs,
  );
  const companyEntidade = entidades.get(companyNif) ?? null;
  totals.byBuyer = totals.byBuyer.map((b) => {
    const e = b.buyerNif ? entidades.get(b.buyerNif) : undefined;
    return {
      ...b,
      canonicalName: e?.canonicalName ?? null,
      countryCode: e?.countryCode ?? null,
    };
  });

  const findingId =
    slug ??
    `${new Date().toISOString().slice(0, 7)}-${politico.name
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .replace(/[^a-z]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40)}-${declaredNames[0]!
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .replace(/[^a-z]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 30)}`;

  const eptTitularUrl = `https://entidadetransparencia.pt/titularidades/holder-${holderId}/declaracoes`;

  const title = buildTitle(politico, declaredNames[0] ?? companyNif, totals);
  const summary = buildSummary(politico, declaredLinks, totals);

  const finding: Finding = {
    schemaVersion: 1,
    findingId,
    generatedAt: new Date().toISOString(),
    status: "draft",
    title,
    summary,
    politico: {
      holderId: politico.holderId,
      name: politico.name,
      eptTitularUrl,
      officeHistory: officeHistoryFrom(politico),
    },
    company: {
      nif: companyNif,
      declaredNames,
      entidade: companyEntidade,
    },
    declaredLinks,
    contracts: { supplier, competitor },
    totals,
    parliamentary,
    sources: [
      eptTitularUrl,
      "https://dados.gov.pt/pt/datasets/contratos-publicos-portal-base-impic-contratos-de-2012-a-2026/",
      "https://www.base.gov.pt/Base4",
      ...(parliamentary
        ? [
            `https://www.parlamento.pt/DeputadoGP/Paginas/Biografia.aspx?BID=${parliamentary.matchedDeputyBids[0]}`,
          ]
        : []),
    ],
    disclaimer: DISCLAIMER,
  };

  await mkdir("findings", { recursive: true });
  const jsonPath = `findings/${findingId}.json`;
  const mdPath = `findings/${findingId}.md`;

  // Preserve hand-written editorial layer across re-runs. We intentionally
  // regenerate everything derived from the upstream data (contracts, totals,
  // parliamentary activity) but keep the human's editorial work intact.
  if (await fileExists(jsonPath)) {
    try {
      const prior = JSON.parse(await readFile(jsonPath, "utf8"));
      if (prior.editorial) {
        finding.editorial = prior.editorial;
        if (prior.status && prior.status !== "draft") finding.status = prior.status;
      }
    } catch {
      // ignore, write fresh
    }
  }

  await writeFile(jsonPath, JSON.stringify(finding, null, 2) + "\n", "utf8");
  await writeFile(mdPath, renderMarkdown(finding), "utf8");

  console.log(`✓ ${jsonPath}`);
  console.log(`✓ ${mdPath}`);
  console.log("");
  console.log(`  supplier contracts: ${totals.supplierCount}`);
  console.log(`  total value:        ${formatEUR(totals.supplierValueEUR)}`);
  if (totals.amendedContractCount > 0) {
    console.log(
      `  + amendments:       ${totals.amendedContractCount} contracts · ${formatEUR(totals.supplierValueAmendmentDeltaEUR)} delta · final ${formatEUR(totals.supplierValueAmendedEUR)}`,
    );
  }
  if (totals.supplierWithAnuncioCount > 0 && totals.meanDiscountPct !== null) {
    const pct = (totals.meanDiscountPct * 100).toFixed(1);
    console.log(
      `  + anúncios:         ${totals.supplierWithAnuncioCount} matched · ceiling sum ${formatEUR(totals.supplierBasePriceTotalEUR)} · mean discount ${pct}%`,
    );
  }
  if (companyEntidade) {
    const dCount = companyEntidade.supplierCountLifetime - totals.supplierCount;
    const dValue =
      companyEntidade.supplierTotalEURLifetime - totals.supplierValueEUR;
    if (dCount > 0 || dValue > 10_000) {
      console.log(
        `  + entidades:        lifetime ${companyEntidade.supplierCountLifetime} contracts (+${dCount} pre-2012) · ${formatEUR(companyEntidade.supplierTotalEURLifetime)} (+${formatEUR(dValue)} pre-2012)`,
      );
    } else {
      console.log(
        `  + entidades:        canonical name confirmed; lifetime matches 2012+ corpus`,
      );
    }
  }
  console.log(`  years:              ${totals.yearRange?.join("–") ?? "—"}`);
  console.log(`  distinct buyers:    ${totals.distinctBuyers}`);
}

function buildTitle(
  politico: PoliticoT,
  companyName: string,
  totals: { supplierValueEUR: number; supplierCount: number; yearRange: [number, number] | null },
): string {
  const yrs = totals.yearRange ? `${totals.yearRange[0]}–${totals.yearRange[1]}` : "anos mais recentes";
  return `${politico.name} × ${companyName}: ${totals.supplierCount} contratos públicos, ${formatEUR(totals.supplierValueEUR)} (${yrs})`;
}

function buildSummary(
  politico: PoliticoT,
  links: DeclaredLink[],
  totals: {
    supplierCount: number;
    supplierValueEUR: number;
    yearRange: [number, number] | null;
    distinctBuyers: number;
  },
): string {
  const shareLink = links.find((l) => l.kind === "shareholding");
  const actLink = links.find((l) => l.kind === "activity");
  const parts: string[] = [];
  if (shareLink && shareLink.declaredSharePercent !== null) {
    parts.push(
      `declarou ${(shareLink.declaredSharePercent * 100).toFixed(0)}% de participação social`,
    );
  }
  if (actLink && actLink.declaredRole) {
    const start = actLink.declaredStartDate?.slice(0, 10) ?? "—";
    const end = actLink.declaredEndDate?.slice(0, 10) ?? "em curso";
    parts.push(`papel declarado: ${actLink.declaredRole} (${start} → ${end})`);
  }

  const decl = parts.length > 0 ? `O titular ${parts.join("; ")}.` : "O titular declarou uma relação com esta entidade.";
  const yrs = totals.yearRange ? `${totals.yearRange[0]}–${totals.yearRange[1]}` : "(sem datas)";
  const money = formatEUR(totals.supplierValueEUR);

  return `${decl} No mesmo período, a empresa figura como adjudicatária em ${totals.supplierCount} contratos públicos no Portal BASE, num total de ${money} (${yrs}), com ${totals.distinctBuyers} adjudicantes distintos. Cada facto é auditável através das ligações em "Fontes".`;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Data loaders. Read committed JSON from the repository's datasets/ and
 * findings/ directories at build time. The loaders memoize so pages can
 * use them without reloading the disk.
 */

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";

// Astro is always launched from site/, so cwd()/.. is the repo root in both
// dev and build. We deliberately avoid import.meta.url because Vite bundles
// into dist/.prerender/chunks/ at build time, where relative paths break.
const REPO_ROOT = resolve(process.cwd(), "..");
const POLITICOS_DIR = join(REPO_ROOT, "datasets", "politicos", "entries");
const FINDINGS_DIR = join(REPO_ROOT, "findings");
const PARLAMENTO_DIR = join(REPO_ROOT, "datasets", "parlamento");
const BASE_INDEX = join(REPO_ROOT, "datasets", "contratos", "index.json");
const ROLLUPS_DIR = join(REPO_ROOT, "datasets", "rollups");

/* ──────────── Politicos ──────────── */

export interface PoliticoSummary {
  holderId: number;
  name: string;
  hasNif: boolean;
  declarationCount: number;
  mostRecentDeclarationId: number | null;
  mostRecentOffice: {
    role: string;
    entity: string;
    board: string | null;
    endDate: string | null;
  } | null;
  offices: Array<{
    role: string;
    entity: string;
    board: string | null;
    startDate: string | null;
    endDate: string | null;
  }>;
}

let _politicoSummaries: PoliticoSummary[] | null = null;

export function listPoliticos(): PoliticoSummary[] {
  if (_politicoSummaries) return _politicoSummaries;
  if (!existsSync(POLITICOS_DIR)) {
    _politicoSummaries = [];
    return _politicoSummaries;
  }
  const files = readdirSync(POLITICOS_DIR).filter((f) => f.endsWith(".json"));
  const out: PoliticoSummary[] = [];
  for (const f of files) {
    try {
      const raw = JSON.parse(readFileSync(join(POLITICOS_DIR, f), "utf8"));
      const offices = (raw.declarations ?? []).map((d: any) => ({
        role: d.role,
        entity: d.entity,
        board: d.board,
        startDate: d.startDate,
        endDate: d.endDate,
      }));
      const mostRecent =
        offices
          .slice()
          .sort(
            (a: any, b: any) =>
              (b.startDate ?? "").localeCompare(a.startDate ?? ""),
          )[0] ?? null;
      out.push({
        holderId: raw.holderId,
        name: raw.name,
        hasNif: !!raw.nif,
        declarationCount: raw.declarations?.length ?? 0,
        mostRecentDeclarationId: raw.mostRecentDeclarationId ?? null,
        mostRecentOffice: mostRecent,
        offices,
      });
    } catch {
      // skip malformed entries
    }
  }
  out.sort((a, b) => a.name.localeCompare(b.name, "pt"));
  _politicoSummaries = out;
  return out;
}

export function getPolitico(holderId: number): any | null {
  const path = join(POLITICOS_DIR, `${holderId}.json`);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8"));
}

/* ──────────── Findings ──────────── */

export interface FindingSummary {
  findingId: string;
  title: string;
  headline: string | null;
  lede: string | null;
  status: "draft" | "published";
  generatedAt: string;
  lastReviewedAt: string | null;
  politicoHolderId: number;
  politicoName: string;
  politicoRole: string | null;
  companyNif: string;
  companyNames: string[];
  supplierCount: number;
  supplierValueEUR: number;
  yearRange: [number, number] | null;
  hasParliamentary: boolean;
  hasEditorial: boolean;
  parliamentaryParties: string[];
  parliamentaryInitiativeCount: number;
}

let _findingSummaries: FindingSummary[] | null = null;
let _findingFull: Map<string, any> | null = null;

function loadAllFindings(): void {
  if (_findingSummaries && _findingFull) return;
  _findingSummaries = [];
  _findingFull = new Map();
  if (!existsSync(FINDINGS_DIR)) return;
  const files = readdirSync(FINDINGS_DIR).filter((f) => f.endsWith(".json"));
  for (const f of files) {
    try {
      const raw = JSON.parse(readFileSync(join(FINDINGS_DIR, f), "utf8"));
      _findingFull.set(raw.findingId, raw);
      const currentRole =
        (raw.politico?.officeHistory ?? []).find(
          (o: any) => !o.endDate,
        )?.role ?? null;
      _findingSummaries.push({
        findingId: raw.findingId,
        title: raw.title,
        headline: raw.editorial?.headline ?? null,
        lede: raw.editorial?.lede ?? null,
        status: raw.status,
        generatedAt: raw.generatedAt,
        lastReviewedAt: raw.editorial?.lastReviewedAt ?? null,
        politicoHolderId: raw.politico.holderId,
        politicoName: raw.politico.name,
        politicoRole: currentRole,
        companyNif: raw.company.nif,
        companyNames: raw.company.declaredNames ?? [],
        supplierCount: raw.totals.supplierCount,
        supplierValueEUR: raw.totals.supplierValueEUR,
        yearRange: raw.totals.yearRange ?? null,
        hasParliamentary: !!raw.parliamentary?.matched,
        hasEditorial: !!raw.editorial?.headline,
        parliamentaryParties: raw.parliamentary?.parties ?? [],
        parliamentaryInitiativeCount: raw.parliamentary?.totalInitiatives ?? 0,
      });
    } catch {
      // skip
    }
  }
  _findingSummaries.sort((a, b) => b.supplierValueEUR - a.supplierValueEUR);
}

// Only findings explicitly marked status: "published" are rendered.
// Anything else (draft, null, missing) is hidden from the site but
// stays on disk so it can be promoted later. Set SHOW_DRAFTS=1 to
// preview drafts locally.
const SHOW_DRAFTS = process.env.SHOW_DRAFTS === "1";

export function listFindings(): FindingSummary[] {
  loadAllFindings();
  if (SHOW_DRAFTS) return _findingSummaries!;
  return _findingSummaries!.filter((f) => f.status === "published");
}

export function getFinding(findingId: string): any | null {
  loadAllFindings();
  const f = _findingFull!.get(findingId);
  if (!f) return null;
  if (!SHOW_DRAFTS && f.status !== "published") return null;
  return f;
}

let _aliasMap: Map<number, number> | null = null;

/**
 * EpT issues one holder record per titularidade; rollups merge them per
 * person. Resolves a duplicate holderId to the canonical one (identity
 * for ids that are already canonical).
 */
export function canonicalHolderId(holderId: number): number {
  if (!_aliasMap) {
    _aliasMap = new Map(getSearchIndex()?.a ?? []);
  }
  return _aliasMap.get(holderId) ?? holderId;
}

export function getFindingsForPolitico(holderId: number): FindingSummary[] {
  const canonical = canonicalHolderId(holderId);
  return listFindings().filter(
    (f) => canonicalHolderId(f.politicoHolderId) === canonical,
  );
}

export function getFindingsForCompany(nif: string): FindingSummary[] {
  return listFindings().filter((f) => f.companyNif === nif);
}

/* ──────────── Rollups (datasets/rollups/, built by `bun run rollups`) ── */

export interface SearchIndex {
  v: number;
  generatedAt: string;
  /** [holderId, name, latest office role, total exposure EUR, linked companies, best tier] */
  p: [number, string, string | null, number, number, string | null][];
  /** [nif, name, corpus supplier EUR, linked politicians, best tier] */
  e: [string, string, number, number, string | null][];
  /** [duplicate-titularidade holderId, canonical holderId] */
  a?: [number, number][];
  /** Adjudicantes with pages: [nif, name, tracked EUR, tracked companies] */
  b?: [string, string, number, number][];
}

let _searchIndex: SearchIndex | null | undefined;

/** Doubles as the build manifest: getStaticPaths reads only this. */
export function getSearchIndex(): SearchIndex | null {
  if (_searchIndex !== undefined) return _searchIndex;
  const path = join(ROLLUPS_DIR, "search-index.json");
  _searchIndex = existsSync(path)
    ? (JSON.parse(readFileSync(path, "utf8")) as SearchIndex)
    : null;
  return _searchIndex;
}

let _siteStats: any | null | undefined;

export function getSiteStats(): any | null {
  if (_siteStats !== undefined) return _siteStats;
  const path = join(ROLLUPS_DIR, "stats.json");
  _siteStats = existsSync(path)
    ? JSON.parse(readFileSync(path, "utf8"))
    : null;
  return _siteStats;
}

// Rollup reads are deliberately not memoized: each detail page reads exactly
// one small file, and caching ~12k of them would hold the whole dataset
// in memory for the entire build.
export function getPoliticoRollup(holderId: number | string): any | null {
  const path = join(ROLLUPS_DIR, "politicos", `${holderId}.json`);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8"));
}

export function getEmpresaRollup(nif: string): any | null {
  const path = join(ROLLUPS_DIR, "empresas", `${nif}.json`);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8"));
}

export function getAdjudicanteRollup(nif: string): any | null {
  const path = join(ROLLUPS_DIR, "adjudicantes", `${nif}.json`);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8"));
}

let _adjudicanteSet: Set<string> | null = null;

/** NIFs of public buyers that have an /adjudicantes page. */
export function adjudicantesWithPages(): Set<string> {
  if (!_adjudicanteSet) {
    _adjudicanteSet = new Set((getSearchIndex()?.b ?? []).map((t) => t[0]));
  }
  return _adjudicanteSet;
}

/* ──────────── Parlamento ──────────── */

export interface LegislatureIndex {
  legislature: number;
  legislatureRoman: string;
  deputyCount: number;
  initiativeCount: number;
  interventionCount: number;
}

export function listParlamentoLegislatures(): LegislatureIndex[] {
  const indexPath = join(PARLAMENTO_DIR, "index.json");
  if (!existsSync(indexPath)) return [];
  const raw = JSON.parse(readFileSync(indexPath, "utf8"));
  return Object.entries(raw.legislatures ?? {}).map(
    ([k, v]: [string, any]) => ({
      legislature: parseInt(k, 10),
      legislatureRoman: v.legislatureRoman,
      deputyCount: v.deputyCount,
      initiativeCount: v.initiativeCount,
      interventionCount: v.interventionCount,
    }),
  );
}

/* ──────────── Corpus stats ──────────── */

let _contractYears: number[] | null = null;

/** Years present in the BASE contracts index, ascending. */
function contractYearsInIndex(): number[] {
  if (_contractYears) return _contractYears;
  _contractYears = [];
  if (existsSync(BASE_INDEX)) {
    try {
      const idx = JSON.parse(readFileSync(BASE_INDEX, "utf8"));
      _contractYears = Object.keys(idx.years ?? {})
        .map((y) => parseInt(y, 10))
        .filter(Number.isFinite)
        .sort((a, b) => a - b);
    } catch {
      // ignore
    }
  }
  return _contractYears;
}

/** Last contract year in the corpus; tracks the data, not the calendar. */
export function lastContractYear(): number {
  return contractYearsInIndex().at(-1) ?? new Date().getFullYear();
}

/** Contract period covered by the corpus, e.g. "2012–2026". */
export function contractPeriod(): string {
  return `${contractYearsInIndex()[0] ?? 2012}–${lastContractYear()}`;
}

export interface CorpusStats {
  politicos: number;
  politicosWithNif: number;
  findings: number;
  findingsWithParliamentary: number;
  totalSupplierValueEUR: number;
  contractYears: number[];
  contractRowCount: number;
  parlamentoLegislatures: number;
  parlamentoDeputyRecords: number;
  /** Most recent contract signing date in the corpus (YYYY-MM-DD), if known. */
  asOf: string | null;
}

export function getCorpusStats(): CorpusStats {
  const politicos = listPoliticos();
  const findings = listFindings();
  const legs = listParlamentoLegislatures();

  let contractRowCount = 0;
  let asOf: string | null = null;
  const contractYears: number[] = [];
  if (existsSync(BASE_INDEX)) {
    try {
      const idx = JSON.parse(readFileSync(BASE_INDEX, "utf8"));
      for (const [year, info] of Object.entries(idx.years ?? {})) {
        contractYears.push(parseInt(year, 10));
        contractRowCount += (info as any).rowCount ?? 0;
        const max = (info as any).maxSigningDate;
        if (max && (!asOf || max > asOf)) asOf = max;
      }
      contractYears.sort((a, b) => a - b);
    } catch {
      // ignore
    }
  }
  if (asOf) asOf = asOf.slice(0, 10);

  return {
    politicos: politicos.length,
    politicosWithNif: politicos.filter((p) => p.hasNif).length,
    findings: findings.length,
    findingsWithParliamentary: findings.filter((f) => f.hasParliamentary).length,
    totalSupplierValueEUR: findings.reduce((a, f) => a + f.supplierValueEUR, 0),
    contractYears,
    contractRowCount,
    parlamentoLegislatures: legs.length,
    parlamentoDeputyRecords: legs.reduce((a, l) => a + l.deputyCount, 0),
    asOf,
  };
}

/* ──────────── Formatters ──────────── */

export function formatEUR(n: number): string {
  return new Intl.NumberFormat("pt-PT", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  }).format(n);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return iso.slice(0, 10);
}

export function slugifyHolderId(id: number): string {
  return String(id);
}

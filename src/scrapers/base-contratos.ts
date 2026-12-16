/**
 * Ingest one year of BASE contratos from dados.gov.pt (IMPIC).
 *
 * Usage: bun run src/scrapers/base-contratos.ts <year>
 *
 * Writes:
 *   raw/base/contratos<year>.xlsx                — cached source
 *   datasets/contratos/contratos-<year>.ndjson   — canonical, one contract per line
 *   datasets/contratos/index.json                — year → {rowCount, size, fetchedAt}
 *
 * We stream the XLSX row-by-row with ExcelJS and append lines directly to NDJSON
 * so memory stays bounded even as we expand to multi-million-row historical years.
 */

import { createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import ExcelJS from "exceljs";
import { Contrato, type Contrato as ContratoT } from "@/core/types";
import { downloadResource } from "@/sources/base/download";
import {
  parseNifName,
  parseNifNameList,
  toBool,
  toIsoDate,
  toNumber,
  toString as toStr,
} from "@/sources/base/normalize";

const INGESTOR_VERSION = "base-contratos@0.2.0";

// dados.gov.pt dataset ID (contratos-publicos-portal-base-impic-contratos-de-2012-a-2026). Stable across IMPIC's yearly renames.
const DATASET_ID = "66d72d488ca4b7cb2de28712";

/**
 * Fallback resource IDs, used only when the dados.gov.pt API is unreachable.
 * The API is the normal path — it also tells us when a file was republished.
 */
const KNOWN_RESOURCE_IDS: Record<number, string> = {
  2012: "f6b81a07-9490-4b1a-9dfe-8ae89ab7d192",
  2013: "30f4abdf-788b-4049-ba55-7d29246bb8fc",
  2014: "105526e8-4293-43bf-88c4-1ea089e1efac",
  2015: "1557fdfe-1b56-4265-95fa-4067e7c4ff8f",
  2016: "cf947fa8-f409-4dee-a40a-31d58107f58d",
  2017: "cb02e3d2-c9ad-4908-932c-ae513fb7750c",
  2018: "84e16014-8713-4e55-813e-ae5517cd552a",
  2019: "7bdadd43-1f91-49be-bce8-8d9f618e255c",
  2020: "623398ad-8260-498b-ba6e-932a48272e07",
  2021: "64a1e367-b33a-43d8-9ab3-994f6dae69f7",
  2022: "a2f49d48-a1e6-4349-b394-6417af1208f1",
  2023: "5c7ce999-0b2a-4f01-aa32-f19adbc29081",
  2024: "f51ae381-0d85-4617-b943-cc2447beca1d",
  2025: "4943fdb9-f946-4b6a-b98d-7a61499e37e6",
  2026: "344d19b2-7dcf-4716-aa2d-4cec42a5c834",
};

async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Normalize a single row object (key → cell value) into a Contrato.
 * `row` is the result of mapping XLSX row cells to header names.
 */
function normalizeRow(
  row: Record<string, unknown>,
  year: number,
  sourceUrl: string,
  fetchedAt: string,
): ContratoT | null {
  const contractIdRaw = row["idcontrato"];
  const contractId = typeof contractIdRaw === "number"
    ? contractIdRaw
    : parseInt(String(contractIdRaw ?? ""), 10);
  if (!Number.isFinite(contractId)) return null;

  const yearVal = toNumber(row["Ano"]) ?? year;

  return {
    schemaVersion: 1 as const,
    contractId,
    year: Math.trunc(yearVal),
    announcementNumber: toStr(row["nAnuncio"]),
    announcementType: toStr(row["TipoAnuncio"]),
    contractType: toStr(row["tipoContrato"]),
    procedureType: toStr(row["tipoprocedimento"]),
    object: toStr(row["objectoContrato"]),
    description: toStr(row["descContrato"]),
    buyer: parseNifName(row["adjudicante"] as string | undefined),
    suppliers: parseNifNameList(row["adjudicatarios"] as string | undefined),
    competitors: parseNifNameList(row["concorrentes"] as string | undefined),
    publicationDate: toIsoDate(row["dataPublicacao"]),
    signingDate: toIsoDate(row["dataCelebracaoContrato"]),
    awardDecisionDate: toIsoDate(row["dataDecisaoAdjudicacao"]),
    closeDate: toIsoDate(row["dataFechoContrato"]),
    contractValue: toNumber(row["precoContratual"]),
    procedureBaseValue: toNumber(row["precoBaseProcedimento"]),
    totalEffectiveValue: toNumber(row["PrecoTotalEfetivo"]),
    cpv: toStr(row["CPV"]),
    executionLocation: toStr(row["LocalExecucao"]),
    executionDurationDays: toNumber(row["prazoExecucao"]),
    legalBasis: toStr(row["fundamentacao"]),
    fundamentAjusteDireto: toStr(row["fundamentAjusteDireto"]),
    regime: toStr(row["regime"]),
    centralized: toBool(row["ProcedimentoCentralizado"]),
    materialCriteria: toBool(row["CritMateriais"]),
    ecological: toBool(row["ContratEcologico"]),
    observations: toStr(row["Observacoes"]),
    procedureDocsLink: toStr(row["linkPecasProc"]),
    frameworkAgreementNumber: toStr(row["numAcordoQuadro"]),
    frameworkAgreementDesc: toStr(row["DescrAcordoQuadro"]),
    endContractType: toStr(row["tipoFimContrato"]),
    justifNotReducingForm: toStr(row["justifNReducEscrContrato"]),
    sourceId: "base_contratos" as const,
    sourceUrl,
    fetchedAt,
    ingestorVersion: INGESTOR_VERSION,
  };
}

async function ingestYear(year: number, opts: { force: boolean }) {
  const fetchedAt = new Date().toISOString();
  console.log(`→ BASE contratos ${year}`);

  const outPath = `datasets/contratos/contratos-${year}.ndjson`;
  const dl = await downloadResource({
    dataset: DATASET_ID,
    title: `contratos${year}.xlsx`,
    fallbackResourceId: KNOWN_RESOURCE_IDS[year],
    path: `raw/base/contratos${year}.xlsx`,
    force: opts.force,
  });
  const { path: xlsxPath, url: sourceUrl } = dl;

  // Nothing new upstream and we already have the NDJSON — the 8-minute XLSX
  // parse would reproduce a byte-identical file.
  if (!dl.downloaded && !opts.force && (await fileExists(outPath))) {
    console.log(`  skipping parse: ${outPath} already reflects this file\n`);
    return;
  }

  console.log(`  reading XLSX...`);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(xlsxPath);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error("no worksheets in XLSX");

  // Resolve header row once
  const headers: string[] = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (cell, colIdx) => {
    headers[colIdx - 1] = String(cell.value ?? "");
  });

  const outDir = "datasets/contratos";
  await mkdir(outDir, { recursive: true });
  const outStream = createWriteStream(outPath);

  let parsed = 0;
  let rejected = 0;
  let withSupplier = 0;
  const minMaxDate: { min: string | null; max: string | null } = { min: null, max: null };

  const rowCount = ws.rowCount;
  for (let r = 2; r <= rowCount; r++) {
    const row = ws.getRow(r);
    const obj: Record<string, unknown> = {};
    row.eachCell({ includeEmpty: false }, (cell, colIdx) => {
      const header = headers[colIdx - 1];
      if (header) obj[header] = cell.value;
    });
    const normalized = normalizeRow(obj, year, sourceUrl, fetchedAt);
    if (!normalized) {
      rejected++;
      continue;
    }
    const validated = Contrato.safeParse(normalized);
    if (!validated.success) {
      rejected++;
      if (rejected <= 5) {
        console.warn(
          `  row ${r} failed schema:`,
          validated.error.issues.slice(0, 3),
        );
      }
      continue;
    }
    outStream.write(JSON.stringify(validated.data) + "\n");
    parsed++;
    if (validated.data.suppliers.length > 0) withSupplier++;
    const sd = validated.data.signingDate;
    if (sd) {
      if (!minMaxDate.min || sd < minMaxDate.min) minMaxDate.min = sd;
      if (!minMaxDate.max || sd > minMaxDate.max) minMaxDate.max = sd;
    }

    if (parsed % 10_000 === 0) {
      console.log(`    … ${parsed} rows written`);
    }
  }
  await new Promise<void>((resolve) => outStream.end(resolve));

  const sizeBytes = (await stat(outPath)).size;

  // Update index.json
  const indexPath = `${outDir}/index.json`;
  const indexJson: Record<string, unknown> = (await fileExists(indexPath))
    ? JSON.parse(await readFile(indexPath, "utf8"))
    : { schemaVersion: 1, years: {} };
  const years = (indexJson.years as Record<string, unknown>) ?? {};
  years[String(year)] = {
    rowCount: parsed,
    rejected,
    withSupplier,
    sizeBytes,
    minSigningDate: minMaxDate.min,
    maxSigningDate: minMaxDate.max,
    fetchedAt,
    sourceUrl,
    ingestorVersion: INGESTOR_VERSION,
  };
  indexJson.years = years;
  await writeFile(indexPath, JSON.stringify(indexJson, null, 2) + "\n", "utf8");

  console.log("");
  console.log(`✓ ${outPath}`);
  console.log(`  parsed:     ${parsed}`);
  console.log(`  rejected:   ${rejected}`);
  console.log(`  w/ supplier: ${withSupplier}`);
  console.log(`  size:       ${(sizeBytes / 1024 / 1024).toFixed(1)} MB`);
  console.log(`  dates:      ${minMaxDate.min} → ${minMaxDate.max}`);
}

/**
 * Expand CLI args into a concrete list of years.
 *   "2023"          → [2023]
 *   "2020-2026"     → [2020, 2021, 2022, 2023, 2024, 2025, 2026]
 *   "2020 2023"     → [2020, 2023]
 */
function expandYears(args: string[]): number[] {
  const out = new Set<number>();
  for (const a of args) {
    const rangeMatch = a.match(/^(\d{4})-(\d{4})$/);
    if (rangeMatch) {
      const [lo, hi] = [parseInt(rangeMatch[1]!, 10), parseInt(rangeMatch[2]!, 10)];
      for (let y = Math.min(lo, hi); y <= Math.max(lo, hi); y++) out.add(y);
      continue;
    }
    const y = parseInt(a, 10);
    if (!Number.isFinite(y)) {
      console.error(`Invalid year spec: ${a}`);
      process.exit(2);
    }
    out.add(y);
  }
  return Array.from(out).sort((a, b) => a - b);
}

async function main() {
  const argv = process.argv.slice(2);
  const force = argv.includes("--force");
  const args = argv.filter((a) => a !== "--force");
  if (args.length === 0) {
    console.error("Usage: bun run src/scrapers/base-contratos.ts <year | range> [--force]");
    console.error("  e.g.: bun run src/scrapers/base-contratos.ts 2026");
    console.error("        bun run src/scrapers/base-contratos.ts 2012-2026");
    console.error("        bun run src/scrapers/base-contratos.ts 2020 2023 2024");
    console.error("");
    console.error("  Years already matching the upstream publication date are skipped;");
    console.error("  --force re-downloads and re-parses regardless.");
    process.exit(2);
  }
  const years = expandYears(args);
  console.log(`→ ingesting ${years.length} year(s): ${years.join(", ")}${force ? " (force)" : ""}`);

  const batchStart = Date.now();
  for (const year of years) {
    try {
      await ingestYear(year, { force });
    } catch (e) {
      console.error(`\n✗ year ${year} failed: ${(e as Error).message}`);
    }
    console.log("");
  }
  const elapsed = (Date.now() - batchStart) / 1000;
  console.log(`\n=== all years done in ${elapsed.toFixed(0)}s ===`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

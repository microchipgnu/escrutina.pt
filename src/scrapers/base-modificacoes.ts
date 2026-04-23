/**
 * Ingest one or more years of BASE Modificações Contratuais from
 * dados.gov.pt (IMPIC).
 *
 * Usage:
 *   bun run src/scrapers/base-modificacoes.ts <year>
 *   bun run src/scrapers/base-modificacoes.ts 2012-2026
 *   bun run src/scrapers/base-modificacoes.ts 2022 2023 2024
 *
 * Writes:
 *   raw/base/modcontra<year>.xlsx                           — cached source
 *   datasets/contratos-modificacoes/modificacoes-<year>.ndjson  — canonical
 *   datasets/contratos-modificacoes/index.json              — year → {rowCount, size, fetchedAt}
 *
 * Amendments per year are small (≤ 5k rows), so we keep the same
 * streaming pattern as the contracts scraper even if it's overkill.
 */

import { createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import ExcelJS from "exceljs";
import {
  ContratoModificacao,
  type ContratoModificacao as ContratoModificacaoT,
} from "@/core/types";
import { toIsoDate, toNumber, toString as toStr } from "@/sources/base/normalize";

const INGESTOR_VERSION = "base-modificacoes@0.1.0";
const UA =
  "escrutina-pt-bot/0.1 (civic-tech research; contact: contact@escrutina.pt)";

const DATASET_SLUG =
  "contratos-publicos-portal-base-impic-modificacoes-contratuais-de-2012-a-2026";

/** Verified resource IDs (2026-04). The XLSX filename is `modcontra{year}.xlsx`. */
const KNOWN_RESOURCE_IDS: Record<number, string> = {
  2012: "c94c7602-923c-46fe-b9f5-027124ace508",
  2013: "e0cfaf23-de6d-4cc4-b2b0-7a850a76bae6",
  2014: "fb76af6a-3504-4b76-b5e1-e5ad2a27eb0d",
  2015: "beef1193-82e0-46b4-83aa-639d63a62374",
  2016: "48dc75e7-144b-4e3d-a40f-69c390e6b42e",
  2017: "8cbe001c-a8ab-4d64-b1bb-8f4ff7f46427",
  2018: "71336be9-9198-4c00-838d-53b9af7c5be3",
  2019: "44d4579b-023c-48e0-aba6-ae32661db291",
  2020: "64a46fbf-91af-4f33-b146-52998f243e7d",
  2021: "6dcdbc54-dd99-4405-bd1c-fc86b082f18a",
  2022: "ce1c48b6-ae6e-45bd-ba78-555208e4b45b",
  2023: "960b9ae2-82ce-4ef8-8710-930e986bcc8f",
  2024: "6613f8d7-631c-4874-93dd-ac979bdecf05",
  2025: "5d2b8cb6-0a5a-4f69-b33a-545491accfa1",
  2026: "7b10e99c-94b9-48f0-9a70-2d65f9357b1e",
};

interface DatasetResource {
  title: string;
  format: string;
  url: string;
  id: string;
  filesize?: number;
}

let cachedResources: DatasetResource[] | null = null;

async function listResources(): Promise<DatasetResource[]> {
  if (cachedResources) return cachedResources;
  const res = await fetch(
    `https://dados.gov.pt/api/1/datasets/${DATASET_SLUG}/`,
    { headers: { "User-Agent": UA } },
  );
  if (!res.ok) throw new Error(`dados.gov.pt API -> ${res.status}`);
  const json = (await res.json()) as { resources: DatasetResource[] };
  cachedResources = json.resources;
  return json.resources;
}

async function downloadUrl(year: number): Promise<string> {
  try {
    const resources = await listResources();
    const hit = resources.find(
      (r) =>
        r.format?.toLowerCase() === "xlsx" &&
        r.title === `modcontra${year}.xlsx`,
    );
    if (hit?.url) return hit.url;
  } catch (e) {
    console.warn(
      `  API resolution failed (${(e as Error).message}); falling back to known ID`,
    );
  }
  const rid = KNOWN_RESOURCE_IDS[year];
  if (!rid) throw new Error(`No known resource ID for year ${year}`);
  return `https://dados.gov.pt/pt/datasets/r/${rid}`;
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function downloadXlsx(
  year: number,
): Promise<{ path: string; url: string }> {
  await mkdir("raw/base", { recursive: true });
  const path = `raw/base/modcontra${year}.xlsx`;
  const url = await downloadUrl(year);

  if (await fileExists(path)) {
    console.log(`  raw file already present: ${path}`);
    return { path, url };
  }

  console.log(`  downloading ${url}`);
  const res = await fetch(url, {
    headers: { "User-Agent": UA },
    redirect: "follow",
  });
  if (!res.ok || !res.body) {
    throw new Error(`download failed: ${res.status} ${res.statusText}`);
  }
  const out = createWriteStream(path);
  await pipeline(Readable.fromWeb(res.body as never), out);
  const sz = (await stat(path)).size;
  console.log(`  wrote ${path} (${(sz / 1024).toFixed(1)} KB)`);
  return { path, url };
}

function normalizeRow(
  row: Record<string, unknown>,
  year: number,
  sourceUrl: string,
  fetchedAt: string,
): ContratoModificacaoT | null {
  const contractIdRaw = row["idcontrato"];
  const contractId =
    typeof contractIdRaw === "number"
      ? contractIdRaw
      : parseInt(String(contractIdRaw ?? ""), 10);
  if (!Number.isFinite(contractId)) return null;

  const yearVal = toNumber(row["Ano"]) ?? year;

  return {
    schemaVersion: 1 as const,
    contractId,
    year: Math.trunc(yearVal),
    fundamento: toStr(row["modifContratoFundamento"]),
    tipoAto: toStr(row["modifContratoTipoAto"]),
    modifDate: toIsoDate(row["modifContratoData"]),
    priceAfterModification: toNumber(row["modifContratoPrecoAlterado"]),
    executionDurationDaysAfter: (() => {
      const n = toNumber(row["modifPrazoExecucao"]);
      return n === null ? null : Math.trunc(n);
    })(),
    publicationDate: toIsoDate(row["modifDataPublicacao"]),
    sourceId: "base_modificacoes" as const,
    sourceUrl,
    fetchedAt,
    ingestorVersion: INGESTOR_VERSION,
  };
}

async function ingestYear(year: number) {
  const fetchedAt = new Date().toISOString();
  console.log(`→ BASE modificações ${year}`);

  const { path: xlsxPath, url: sourceUrl } = await downloadXlsx(year);

  console.log(`  reading XLSX...`);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(xlsxPath);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error("no worksheets in XLSX");

  const headers: string[] = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (cell, colIdx) => {
    headers[colIdx - 1] = String(cell.value ?? "");
  });

  const outDir = "datasets/contratos-modificacoes";
  const outPath = `${outDir}/modificacoes-${year}.ndjson`;
  await mkdir(outDir, { recursive: true });
  const outStream = createWriteStream(outPath);

  let parsed = 0;
  let rejected = 0;
  const minMaxDate: { min: string | null; max: string | null } = {
    min: null,
    max: null,
  };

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
    const validated = ContratoModificacao.safeParse(normalized);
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
    const md = validated.data.modifDate;
    if (md) {
      if (!minMaxDate.min || md < minMaxDate.min) minMaxDate.min = md;
      if (!minMaxDate.max || md > minMaxDate.max) minMaxDate.max = md;
    }
  }
  await new Promise<void>((resolve) => outStream.end(resolve));

  const sizeBytes = (await stat(outPath)).size;

  const indexPath = `${outDir}/index.json`;
  const indexJson: Record<string, unknown> = (await fileExists(indexPath))
    ? JSON.parse(await readFile(indexPath, "utf8"))
    : { schemaVersion: 1, years: {} };
  const years = (indexJson.years as Record<string, unknown>) ?? {};
  years[String(year)] = {
    rowCount: parsed,
    rejected,
    sizeBytes,
    minModifDate: minMaxDate.min,
    maxModifDate: minMaxDate.max,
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
  console.log(`  size:       ${(sizeBytes / 1024).toFixed(1)} KB`);
  console.log(`  dates:      ${minMaxDate.min} → ${minMaxDate.max}`);
}

function expandYears(args: string[]): number[] {
  const out = new Set<number>();
  for (const a of args) {
    const rangeMatch = a.match(/^(\d{4})-(\d{4})$/);
    if (rangeMatch) {
      const [lo, hi] = [
        parseInt(rangeMatch[1]!, 10),
        parseInt(rangeMatch[2]!, 10),
      ];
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
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error(
      "Usage: bun run src/scrapers/base-modificacoes.ts <year | range>",
    );
    console.error(
      "  e.g.: bun run src/scrapers/base-modificacoes.ts 2012-2026",
    );
    process.exit(2);
  }
  const years = expandYears(args);
  console.log(`→ ingesting ${years.length} year(s): ${years.join(", ")}`);

  const batchStart = Date.now();
  for (const year of years) {
    try {
      await ingestYear(year);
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

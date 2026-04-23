/**
 * Ingest one or more years of BASE Anúncios from dados.gov.pt (IMPIC).
 *
 * Usage:
 *   bun run src/scrapers/base-anuncios.ts <year>
 *   bun run src/scrapers/base-anuncios.ts 2012-2026
 *
 * Writes:
 *   raw/base/anuncios<year>.xlsx                   — cached source
 *   datasets/anuncios/anuncios-<year>.ndjson       — canonical NDJSON
 *   datasets/anuncios/index.json                   — year → {rowCount, size, …}
 */

import { createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import ExcelJS from "exceljs";
import { AnuncioBase, type AnuncioBase as AnuncioBaseT } from "@/core/types";
import { toIsoDate, toNumber, toString as toStr } from "@/sources/base/normalize";

const INGESTOR_VERSION = "base-anuncios@0.1.0";
const UA =
  "escrutina-pt-bot/0.1 (civic-tech research; contact: contact@escrutina.pt)";

const DATASET_SLUG =
  "contratos-publicos-portal-base-impic-anuncios-de-2012-a-2026";

/** Verified resource IDs (2026-04). */
const KNOWN_RESOURCE_IDS: Record<number, string> = {
  2012: "caf01a33-8163-4708-a481-5837f9dc0cae",
  2013: "c1f64768-b579-4607-b1de-77711cdc8642",
  2014: "45c2578c-3247-4bdb-b366-c5d90846a8ed",
  2015: "7213e2b0-0864-473e-ba04-356d00ede4cc",
  2016: "829643dc-cfcf-4328-bbac-1cde95281be4",
  2017: "d0b357f4-0b5b-401f-b245-29fd325a1d59",
  2018: "973e982d-f383-476d-8ab5-afae4fa2ed01",
  2019: "39a3c114-ef1a-4a0d-b94f-2d7cd53072c2",
  2020: "a0005ddf-675e-4a73-922e-e7333dda5795",
  2021: "f6ee9a34-6d39-42d0-bb4d-f8bed7ff08c7",
  2022: "18d3180c-8ab9-458c-84d9-b30bdc839c23",
  2023: "b5752973-51dc-4508-aec3-b6325428080f",
  2024: "756a8823-a8ee-492e-afde-8a3ec02fd8c8",
  2025: "7c7a4789-8762-4e90-86ff-23823c49cdf2",
  2026: "28876c29-b98b-4945-a11e-5d1cb4580c2b",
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
        r.title === `anuncios${year}.xlsx`,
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
  const path = `raw/base/anuncios${year}.xlsx`;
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
  console.log(`  wrote ${path} (${(sz / 1024 / 1024).toFixed(1)} MB)`);
  return { path, url };
}

function normalizeRow(
  row: Record<string, unknown>,
  year: number,
  sourceUrl: string,
  fetchedAt: string,
): AnuncioBaseT | null {
  const annNumRaw = row["nAnuncio"];
  const announcementNumber = toStr(annNumRaw);
  if (!announcementNumber) return null;

  const yearVal = toNumber(row["Ano"]) ?? year;

  return {
    schemaVersion: 1 as const,
    announcementNumber,
    incmId: (() => {
      const n = toNumber(row["IdIncm"]);
      return n === null ? null : Math.trunc(n);
    })(),
    year: Math.trunc(yearVal),
    publicationDate: toIsoDate(row["dataPublicacao"]),
    buyerNif: toStr(row["nifEntidade"]),
    buyerName: toStr(row["designacaoEntidade"]),
    description: toStr(row["descricaoAnuncio"]),
    announcementUrl: toStr(row["url"]),
    drNumber: toStr(row["numDR"]),
    drSeries: toStr(row["serie"]),
    actType: toStr(row["tipoActo"]),
    contractKind: toStr(row["tiposContrato"]),
    basePriceEUR: toNumber(row["PrecoBase"]),
    cpvs: toStr(row["CPVs"]),
    procedureModel: toStr(row["modeloAnuncio"]),
    environmentalCriteria: toStr(row["CriterAmbient"]),
    bidDeadlineDays: (() => {
      const n = toNumber(row["PrazoPropostas"]);
      return n === null ? null : Math.trunc(n);
    })(),
    procedureDocsUrl: toStr(row["PecasProcedimento"]),
    sourceId: "base_anuncios" as const,
    sourceUrl,
    fetchedAt,
    ingestorVersion: INGESTOR_VERSION,
  };
}

async function ingestYear(year: number) {
  const fetchedAt = new Date().toISOString();
  console.log(`→ BASE anúncios ${year}`);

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

  const outDir = "datasets/anuncios";
  const outPath = `${outDir}/anuncios-${year}.ndjson`;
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
    const validated = AnuncioBase.safeParse(normalized);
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
    const pd = validated.data.publicationDate;
    if (pd) {
      if (!minMaxDate.min || pd < minMaxDate.min) minMaxDate.min = pd;
      if (!minMaxDate.max || pd > minMaxDate.max) minMaxDate.max = pd;
    }
    if (parsed % 5_000 === 0) console.log(`    … ${parsed} rows written`);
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
    minPublicationDate: minMaxDate.min,
    maxPublicationDate: minMaxDate.max,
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
  console.log(`  size:       ${(sizeBytes / 1024 / 1024).toFixed(1)} MB`);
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
    console.error("Usage: bun run src/scrapers/base-anuncios.ts <year | range>");
    console.error("  e.g.: bun run src/scrapers/base-anuncios.ts 2012-2026");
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

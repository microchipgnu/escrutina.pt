/**
 * Ingest BASE Entidades from dados.gov.pt (IMPIC). This is a single
 * cumulative directory of every entity that has ever appeared in a
 * Portal BASE contract (as buyer or supplier), not a yearly split.
 *
 * Usage: bun run src/scrapers/base-entidades.ts
 *
 * Writes:
 *   raw/base/entidades.xlsx                         — cached source
 *   datasets/base-entidades/entidades.ndjson        — canonical NDJSON
 *   datasets/base-entidades/index.json              — {rowCount, size, fetchedAt}
 */

import { createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import ExcelJS from "exceljs";
import { BaseEntidade, type BaseEntidade as BaseEntidadeT } from "@/core/types";
import { toNumber, toString as toStr } from "@/sources/base/normalize";

const INGESTOR_VERSION = "base-entidades@0.1.0";
const UA =
  "escrutina-pt-bot/0.1 (civic-tech research; contact: contact@escrutina.pt)";

const DATASET_SLUG = "contratos-publicos-portal-base-impic-entidades";
const KNOWN_RESOURCE_ID = "fff99122-a6f7-40b1-8787-21a1b4e324eb";

interface DatasetResource {
  title: string;
  format: string;
  url: string;
  id: string;
  filesize?: number;
}

async function resolveDownloadUrl(): Promise<string> {
  try {
    const res = await fetch(
      `https://dados.gov.pt/api/1/datasets/${DATASET_SLUG}/`,
      { headers: { "User-Agent": UA } },
    );
    if (res.ok) {
      const json = (await res.json()) as { resources: DatasetResource[] };
      const hit = json.resources.find(
        (r) =>
          r.format?.toLowerCase() === "xlsx" && r.title === "entidades.xlsx",
      );
      if (hit?.url) return hit.url;
    }
  } catch (e) {
    console.warn(`  API resolution failed (${(e as Error).message})`);
  }
  return `https://dados.gov.pt/pt/datasets/r/${KNOWN_RESOURCE_ID}`;
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function downloadXlsx(): Promise<{ path: string; url: string }> {
  await mkdir("raw/base", { recursive: true });
  const path = "raw/base/entidades.xlsx";
  const url = await resolveDownloadUrl();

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
  sourceUrl: string,
  fetchedAt: string,
): BaseEntidadeT | null {
  const nif = toStr(row["nifEntidade"]);
  const name = toStr(row["desigEntidade"]);
  if (!nif || !name) return null;

  return {
    schemaVersion: 1 as const,
    nif,
    name,
    totalContracts: (() => {
      const n = toNumber(row["numContratos"]);
      return n === null ? 0 : Math.trunc(n);
    })(),
    supplierCount: (() => {
      const n = toNumber(row["totAdjudicatario"]);
      return n === null ? 0 : Math.trunc(n);
    })(),
    supplierTotalEUR: toNumber(row["totValorContratIni"]) ?? 0,
    buyerCount: (() => {
      const n = toNumber(row["totAdjudicante"]);
      return n === null ? 0 : Math.trunc(n);
    })(),
    buyerTotalEUR: toNumber(row["totAdjudicanteValorContratIni"]) ?? 0,
    countryName: toStr(row["descPais"]),
    countryCode: toStr(row["AliasPais"]),
    sourceId: "base_entidades" as const,
    sourceUrl,
    fetchedAt,
    ingestorVersion: INGESTOR_VERSION,
  };
}

async function main() {
  const fetchedAt = new Date().toISOString();
  console.log(`→ BASE entidades`);

  const { path: xlsxPath, url: sourceUrl } = await downloadXlsx();

  console.log(`  reading XLSX...`);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(xlsxPath);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error("no worksheets in XLSX");

  const headers: string[] = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (cell, colIdx) => {
    headers[colIdx - 1] = String(cell.value ?? "");
  });

  const outDir = "datasets/base-entidades";
  const outPath = `${outDir}/entidades.ndjson`;
  await mkdir(outDir, { recursive: true });
  const outStream = createWriteStream(outPath);

  let parsed = 0;
  let rejected = 0;
  let withNif = 0;
  let foreign = 0;

  const rowCount = ws.rowCount;
  for (let r = 2; r <= rowCount; r++) {
    const row = ws.getRow(r);
    const obj: Record<string, unknown> = {};
    row.eachCell({ includeEmpty: false }, (cell, colIdx) => {
      const header = headers[colIdx - 1];
      if (header) obj[header] = cell.value;
    });
    const normalized = normalizeRow(obj, sourceUrl, fetchedAt);
    if (!normalized) {
      rejected++;
      continue;
    }
    const validated = BaseEntidade.safeParse(normalized);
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
    if (validated.data.nif !== "-" && /^\d{9}$/.test(validated.data.nif))
      withNif++;
    if (validated.data.countryCode && validated.data.countryCode !== "PT")
      foreign++;
    if (parsed % 50_000 === 0) console.log(`    … ${parsed} rows written`);
  }
  await new Promise<void>((resolve) => outStream.end(resolve));

  const sizeBytes = (await stat(outPath)).size;

  const indexPath = `${outDir}/index.json`;
  const indexJson = {
    schemaVersion: 1,
    snapshot: {
      rowCount: parsed,
      rejected,
      withPortugueseNif: withNif,
      foreignEntities: foreign,
      sizeBytes,
      fetchedAt,
      sourceUrl,
      ingestorVersion: INGESTOR_VERSION,
    },
  };
  await writeFile(indexPath, JSON.stringify(indexJson, null, 2) + "\n", "utf8");

  console.log("");
  console.log(`✓ ${outPath}`);
  console.log(`  parsed:        ${parsed.toLocaleString("pt-PT")}`);
  console.log(`  rejected:      ${rejected}`);
  console.log(`  w/ PT NIF:     ${withNif.toLocaleString("pt-PT")}`);
  console.log(`  foreign:       ${foreign.toLocaleString("pt-PT")}`);
  console.log(`  size:          ${(sizeBytes / 1024 / 1024).toFixed(1)} MB`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Report which local BASE files are behind dados.gov.pt, without downloading.
 *
 * Usage: bun run src/scrapers/base-freshness.ts [--adopt]
 *
 *   --adopt   Write sidecars claiming the current local files match upstream.
 *             Only for when you know the raw file is already current and just
 *             predates sidecars — it suppresses the re-download.
 *
 * IMPIC republishes every yearly file in place (including historical years,
 * which get backfilled corrections), so "we have contratos2019.xlsx" says
 * nothing about whether it's the same contratos2019.xlsx they serve today.
 */

import { stat } from "node:fs/promises";
import {
  checkStaleness,
  resolveResource,
  writeMetaForExisting,
} from "@/sources/base/download";

const FIRST_YEAR = 2012;
const YEARS = Array.from(
  { length: new Date().getFullYear() - FIRST_YEAR + 1 },
  (_, i) => FIRST_YEAR + i,
);

interface Target {
  label: string;
  dataset: string;
  title: string;
  path: string;
}

const TARGETS: Target[] = [
  ...YEARS.map((y) => ({
    label: `contratos ${y}`,
    dataset: "66d72d488ca4b7cb2de28712", // contratos-publicos-portal-base-impic-contratos-de-2012-a-2026
    title: `contratos${y}.xlsx`,
    path: `raw/base/contratos${y}.xlsx`,
  })),
  ...YEARS.map((y) => ({
    label: `anuncios ${y}`,
    dataset: "66d72fbc58cd7a63dae28712", // contratos-publicos-portal-base-impic-anuncios-de-2012-a-2026
    title: `anuncios${y}.xlsx`,
    path: `raw/base/anuncios${y}.xlsx`,
  })),
  ...YEARS.map((y) => ({
    label: `modcontra ${y}`,
    dataset: "668d65dbcb1b953e80198435", // contratos-publicos-portal-base-impic-modificacoes-contratuais-de-2012-a-2026
    title: `modcontra${y}.xlsx`,
    path: `raw/base/modcontra${y}.xlsx`,
  })),
  {
    label: "entidades",
    dataset: "67d80b2c4750b888116940fb", // contratos-publicos-portal-base-impic-entidades
    title: "entidades.xlsx",
    path: "raw/base/entidades.xlsx",
  },
];

async function localSize(path: string): Promise<number | null> {
  try {
    return (await stat(path)).size;
  } catch {
    return null;
  }
}

async function main() {
  const adopt = process.argv.slice(2).includes("--adopt");
  const stale: string[] = [];
  const missing: string[] = [];

  console.log(
    `${"file".padEnd(18)} ${"local".padStart(9)} ${"upstream".padStart(9)} ${"published".padStart(10)}  status`,
  );
  console.log("─".repeat(72));

  for (const t of TARGETS) {
    let resource;
    try {
      resource = await resolveResource(t.dataset, t.title, undefined);
    } catch (e) {
      console.log(`${t.label.padEnd(18)} ${(e as Error).message}`);
      continue;
    }
    const verdict = await checkStaleness(t.path, resource);
    const size = await localSize(t.path);
    const up = resource.filesize ?? 0;
    const mb = (n: number | null) => (n === null ? "—" : `${(n / 1e6).toFixed(1)}MB`);

    let status: string;
    if (size === null) {
      status = "MISSING";
      missing.push(t.label);
    } else if (verdict.stale) {
      status = `STALE — ${verdict.reason}`;
      stale.push(t.label);
    } else {
      status = "ok";
    }

    console.log(
      `${t.label.padEnd(18)} ${mb(size).padStart(9)} ${mb(up).padStart(9)} ` +
        `${(resource.upstreamModified ?? "?").slice(0, 10).padStart(10)}  ${status}`,
    );

    if (adopt && size !== null) await writeMetaForExisting(t.path, resource);
  }

  console.log("");
  console.log(`stale:   ${stale.length}`);
  console.log(`missing: ${missing.length}`);
  if (adopt) {
    console.log("\n--adopt: sidecars written; these files now count as current.");
  } else if (stale.length || missing.length) {
    console.log("\nRefresh with: bun run refresh");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

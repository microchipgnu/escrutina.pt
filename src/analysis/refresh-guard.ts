/**
 * Sanity checks after `scripts/refresh.sh`, before anything is committed or
 * published. Compares the refreshed datasets with the last committed version
 * (git HEAD) and exits 1 when something looks broken rather than merely changed.
 *
 * Why: on 2026-12-06 IMPIC changed the BASE buyer/supplier format and the old
 * parser produced 0 suppliers for every year. Every pipeline step "succeeded";
 * only the numbers showed it. A partially re-written parlamento NDJSON was
 * another silent failure. These checks catch both classes.
 *
 * Usage: bun run src/analysis/refresh-guard.ts
 */

import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, readdirSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

// Every year sat at 87.5–91.1% after the December 2026 refresh.
const MIN_SUPPLIER_RATIO = 0.8;
// Upstream corrections can shrink counts a little; a parse failure collapses them.
const MAX_CORPUS_DROP = 0.02;
const MAX_DERIVED_DROP = 0.05;

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}
const checks: Check[] = [];
const check = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });

function committed<T>(path: string): T | null {
  try {
    const out = execFileSync("git", ["show", `HEAD:${path}`], {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    });
    return JSON.parse(out) as T;
  } catch {
    return null;
  }
}

const current = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const fmt = (n: number) => n.toLocaleString("en-US");

async function countLines(path: string): Promise<number> {
  let n = 0;
  for await (const chunk of createReadStream(path)) {
    const buf = chunk as Buffer;
    for (let i = 0; i < buf.length; i++) if (buf[i] === 10) n++;
  }
  return n;
}

async function invalidJsonLines(path: string): Promise<number> {
  let bad = 0;
  const rl = createInterface({ input: createReadStream(path, { encoding: "utf8" }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    try {
      JSON.parse(line);
    } catch {
      bad++;
    }
  }
  return bad;
}

// ── BASE contratos ───────────────────────────────────────────
interface YearInfo {
  rowCount: number;
  withSupplier: number;
}
type ContratosIndex = { years: Record<string, YearInfo> };

const CONTRATOS_INDEX = "datasets/contratos/index.json";
const cur = current<ContratosIndex>(CONTRATOS_INDEX).years;
const prev = committed<ContratosIndex>(CONTRATOS_INDEX)?.years ?? {};

for (const [year, info] of Object.entries(cur).sort()) {
  const ratio = info.rowCount ? info.withSupplier / info.rowCount : 0;
  check(
    `contratos ${year}: suppliers parsed`,
    info.rowCount > 0 && ratio >= MIN_SUPPLIER_RATIO,
    `${fmt(info.withSupplier)} / ${fmt(info.rowCount)} = ${pct(ratio)} (min ${pct(MIN_SUPPLIER_RATIO)})`,
  );
  const ndjson = `datasets/contratos/contratos-${year}.ndjson`;
  if (existsSync(ndjson)) {
    const lines = await countLines(ndjson);
    check(`contratos ${year}: NDJSON complete`, lines === info.rowCount, `${fmt(lines)} lines, index says ${fmt(info.rowCount)}`);
  }
}
for (const year of Object.keys(prev)) {
  if (!(year in cur)) check(`contratos ${year}: still present`, false, "year dropped from the index");
}
const total = (y: Record<string, YearInfo>) => Object.values(y).reduce((a, v) => a + v.rowCount, 0);
check(
  "contratos: total",
  total(cur) >= total(prev) * (1 - MAX_CORPUS_DROP),
  `${fmt(total(prev))} → ${fmt(total(cur))}`,
);

// ── EpT politicos ────────────────────────────────────────────
// ept-batch-all only adds or rewrites entries, never removes them.
const ENTRIES = "datasets/politicos/entries";
const entriesNow = readdirSync(ENTRIES).filter((f) => f.endsWith(".json")).length;
const entriesBefore = execFileSync("git", ["ls-tree", "--name-only", "HEAD", `${ENTRIES}/`], { encoding: "utf8" })
  .split("\n")
  .filter((f) => f.endsWith(".json")).length;
check("politicos: entries", entriesNow >= entriesBefore, `${fmt(entriesBefore)} → ${fmt(entriesNow)}`);

// ── parlamento ───────────────────────────────────────────────
for (const f of readdirSync("datasets/parlamento").filter((f) => f.endsWith(".ndjson")).sort()) {
  const bad = await invalidJsonLines(`datasets/parlamento/${f}`);
  check(`parlamento ${f}: valid NDJSON`, bad === 0, bad ? `${bad} unparseable lines` : "ok");
}

// ── site rollups ─────────────────────────────────────────────
type Corpus = Record<string, unknown>;
const STATS = "datasets/rollups/stats.json";
const corpusNow = current<{ corpus: Corpus }>(STATS).corpus;
const corpusBefore = committed<{ corpus: Corpus }>(STATS)?.corpus ?? {};
for (const key of ["politicos", "politicosWithLinks", "companiesWithContracts", "totalTrackedSupplierEUR"]) {
  const a = Number(corpusBefore[key] ?? 0);
  const b = Number(corpusNow[key] ?? 0);
  check(`rollups: ${key}`, b > 0 && b >= a * (1 - MAX_DERIVED_DROP), `${fmt(Math.round(a))} → ${fmt(Math.round(b))}`);
}
const lastBefore = String(corpusBefore.lastContractDate ?? "");
const lastNow = String(corpusNow.lastContractDate ?? "");
check("rollups: lastContractDate", lastNow >= lastBefore, `${lastBefore || "—"} → ${lastNow}`);

// ── report ───────────────────────────────────────────────────
const failed = checks.filter((c) => !c.ok);
for (const c of checks) console.log(`${c.ok ? "ok  " : "FAIL"}  ${c.name.padEnd(42)} ${c.detail}`);
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
if (failed.length) {
  console.error(`\n✗ refresh guard: ${failed.length} check(s) failed — not committing or publishing this data.`);
  process.exit(1);
}

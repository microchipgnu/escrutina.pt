/**
 * Batch-ingest all titulares listed in a seed file (default: parlamento deputies).
 *
 * Usage: bun run src/scrapers/ept-batch.ts [--limit N] [--force] [--seed path]
 *
 *   --limit N   Only process the first N seeds (useful for trial runs).
 *   --force     Re-ingest even if a dataset file already exists.
 *   --seed P    Seed file path. Default: datasets/politicos/seed/parlamento-deputados.json
 *
 * Writes per-holder files to datasets/politicos/entries/<holderId>.json and a
 * batch report to datasets/politicos/seed/batch-report-<timestamp>.json.
 *
 * Name matching: seeds have short names (e.g. "Ana Silva"); EpT has longer
 * canonical names (e.g. "Ana Maria Rebelo Silva"). We tokenize both, strip
 * accents/diacritics, and require every seed token to appear in the EpT name.
 * If exactly one holder matches → use it. Otherwise → log and skip.
 */

import { readFile, writeFile, mkdir } from "node:fs/promises";
import {
  getAllHolders,
  getHoldersByContext,
  type Lookup,
} from "@/sources/ept/api";
import { ingestHolder } from "@/sources/ept/ingest";
import { TitularSeedList } from "@/core/types";

/**
 * EpT context filter for current-XVII-legislature Assembleia deputies.
 * Returns ~261 holders (vs 11,235 unfiltered) — almost-always unambiguous
 * matches for parlamento seed names.
 */
const AR_XVII_CONTEXT = { entityId: 4508, boardId: 2 };

interface Args {
  limit: number | null;
  force: boolean;
  seedPath: string;
}

function parseArgs(argv: string[]): Args {
  const a: Args = {
    limit: null,
    force: false,
    seedPath: "datasets/politicos/seed/parlamento-deputados.json",
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--limit") {
      const n = parseInt(argv[++i] ?? "", 10);
      if (Number.isNaN(n) || n < 1) {
        console.error("--limit expects a positive integer");
        process.exit(2);
      }
      a.limit = n;
    } else if (arg === "--force") {
      a.force = true;
    } else if (arg === "--seed") {
      const p = argv[++i];
      if (!p) {
        console.error("--seed expects a path");
        process.exit(2);
      }
      a.seedPath = p;
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  return a;
}

function tokenize(name: string): Set<string> {
  return new Set(
    name
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .replace(/[^a-z\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean),
  );
}

interface MatchResult {
  status: "matched" | "ambiguous" | "unmatched";
  holder?: Lookup;
  candidates?: Lookup[];
}

function findCandidates(
  seedTokens: Set<string>,
  tokenizedHolders: Array<{ tokens: Set<string>; holder: Lookup }>,
): Lookup[] {
  const out: Lookup[] = [];
  for (const { tokens, holder } of tokenizedHolders) {
    let allPresent = true;
    for (const t of seedTokens) {
      if (!tokens.has(t)) {
        allPresent = false;
        break;
      }
    }
    if (allPresent) out.push(holder);
  }
  return out;
}

/**
 * Match a seed name against two holder pools:
 *   1. The narrow pool (role-filtered EpT holders) — preferred.
 *   2. The full pool — fallback only when narrow returns zero candidates.
 *
 * This handles the case where EpT's context filter misses a deputy (e.g. a
 * replacement who hasn't yet filed an XVII-legislature declaration) while
 * still keeping common-name deputies unambiguous.
 */
function matchSeedToHolder(
  seedName: string,
  narrow: Array<{ tokens: Set<string>; holder: Lookup }>,
  full: Array<{ tokens: Set<string>; holder: Lookup }>,
): MatchResult & { pool: "narrow" | "full" | "none" } {
  const seedTokens = tokenize(seedName);
  if (seedTokens.size < 2) return { status: "unmatched", pool: "none" };

  const narrowHits = findCandidates(seedTokens, narrow);
  if (narrowHits.length === 1)
    return { status: "matched", holder: narrowHits[0]!, pool: "narrow" };
  if (narrowHits.length > 1)
    return { status: "ambiguous", candidates: narrowHits, pool: "narrow" };

  // Zero in the narrow pool → try the full pool as fallback.
  const fullHits = findCandidates(seedTokens, full);
  if (fullHits.length === 0) return { status: "unmatched", pool: "none" };
  if (fullHits.length === 1)
    return { status: "matched", holder: fullHits[0]!, pool: "full" };
  return { status: "ambiguous", candidates: fullHits, pool: "full" };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const batchStartedAt = new Date().toISOString();

  console.log(`→ reading seeds: ${args.seedPath}`);
  const seedJson = JSON.parse(await readFile(args.seedPath, "utf8"));
  const seedList = TitularSeedList.parse(seedJson);
  console.log(`  ${seedList.seeds.length} seeds loaded`);

  console.log("→ fetching EpT holders lists (narrow + full)");
  const [narrowHolders, allHolders] = await Promise.all([
    getHoldersByContext(AR_XVII_CONTEXT),
    getAllHolders(),
  ]);
  const tokenizedNarrow = narrowHolders.map((h) => ({
    tokens: tokenize(h.label),
    holder: h,
  }));
  const tokenizedFull = allHolders.map((h) => ({
    tokens: tokenize(h.label),
    holder: h,
  }));
  console.log(
    `  narrow (XVII-leg Assembleia): ${narrowHolders.length}  full: ${allHolders.length}`,
  );

  const seeds = args.limit ? seedList.seeds.slice(0, args.limit) : seedList.seeds;
  console.log(
    `→ processing ${seeds.length} seed(s)${args.force ? " (force)" : ""}`,
  );
  console.log("");

  const report = {
    startedAt: batchStartedAt,
    finishedAt: "",
    seedsTotal: seeds.length,
    matched: [] as Array<{ seedId: string; seedName: string; holderId: number; holderName: string }>,
    ingested: [] as Array<{ seedId: string; holderId: number; sizeBytes: number; declarations: number; nifPresent: boolean }>,
    skipped: [] as Array<{ seedId: string; holderId: number }>,
    ambiguous: [] as Array<{ seedId: string; seedName: string; candidates: Lookup[] }>,
    unmatched: [] as Array<{ seedId: string; seedName: string }>,
    errors: [] as Array<{ seedId: string; holderId: number | null; error: string }>,
  };

  for (let i = 0; i < seeds.length; i++) {
    const seed = seeds[i]!;
    const prefix = `[${String(i + 1).padStart(3, " ")}/${seeds.length}]`;

    const match = matchSeedToHolder(seed.name, tokenizedNarrow, tokenizedFull);
    if (match.status === "unmatched") {
      console.log(`${prefix} ⊘ unmatched: ${seed.name}`);
      report.unmatched.push({ seedId: seed.seedId, seedName: seed.name });
      continue;
    }
    if (match.status === "ambiguous") {
      console.log(
        `${prefix} ? ambiguous (${match.pool}): ${seed.name} (${match.candidates!.length} candidates)`,
      );
      report.ambiguous.push({
        seedId: seed.seedId,
        seedName: seed.name,
        candidates: match.candidates!,
      });
      continue;
    }

    const holder = match.holder!;
    report.matched.push({
      seedId: seed.seedId,
      seedName: seed.name,
      holderId: holder.value,
      holderName: holder.label,
    });

    try {
      const result = await ingestHolder(holder.value, {
        skipIfExists: !args.force,
      });
      if (result.skipped) {
        console.log(`${prefix} ↷ skip ${holder.label} (already ingested)`);
        report.skipped.push({ seedId: seed.seedId, holderId: holder.value });
      } else {
        const kb = (result.sizeBytes / 1024).toFixed(1);
        console.log(
          `${prefix} ✓ ${holder.label.padEnd(55).slice(0, 55)} ${kb.padStart(6)}KB  decls=${String(result.declarations).padStart(2)}  nif=${result.nifPresent ? "y" : "n"}`,
        );
        report.ingested.push({
          seedId: seed.seedId,
          holderId: holder.value,
          sizeBytes: result.sizeBytes,
          declarations: result.declarations,
          nifPresent: result.nifPresent,
        });
      }
    } catch (e) {
      const msg = (e as Error).message ?? String(e);
      console.log(`${prefix} ✗ error ${holder.label}: ${msg}`);
      report.errors.push({
        seedId: seed.seedId,
        holderId: holder.value,
        error: msg,
      });
    }
  }

  report.finishedAt = new Date().toISOString();
  const reportPath = `datasets/politicos/seed/batch-report-${batchStartedAt.replace(/[:.]/g, "-")}.json`;
  await mkdir("datasets/politicos/seed", { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n", "utf8");

  console.log("");
  console.log("=== batch summary ===");
  console.log(`seeds:      ${seeds.length}`);
  console.log(`matched:    ${report.matched.length}`);
  console.log(`  ingested: ${report.ingested.length}`);
  console.log(`  skipped:  ${report.skipped.length}`);
  console.log(`ambiguous:  ${report.ambiguous.length}`);
  console.log(`unmatched:  ${report.unmatched.length}`);
  console.log(`errors:     ${report.errors.length}`);
  const totalKB = report.ingested.reduce((a, r) => a + r.sizeBytes, 0) / 1024;
  console.log(`data size:  ${totalKB.toFixed(1)} KB new this run`);
  console.log(`report:     ${reportPath}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Batch-ingest EVERY titular in the EpT public API — not just parlamento seeds.
 *
 * Usage: bun run src/scrapers/ept-batch-all.ts [--limit N] [--force] [--offset N]
 *
 *   --limit N    Only process the first N holders (default: all).
 *   --offset N   Skip the first N holders (useful with --limit for chunked runs).
 *   --refresh    Re-check holders we already have and re-ingest only those whose
 *                declaration set changed. Two cheap API calls per unchanged
 *                holder, versus a full re-crawl.
 *   --force      Re-ingest every holder unconditionally (~12h).
 *
 * This is a long-running operation (~12 hours at serial pace for ~11k holders).
 * Resumable: reruns skip holders whose file already exists. Errors are logged
 * per-holder but do not abort the batch.
 *
 * Writes to datasets/politicos/entries/<holderId>.json and a final report to
 * datasets/politicos/seed/batch-all-report-<timestamp>.json.
 */

import { writeFile, mkdir } from "node:fs/promises";
import { getAllHolders } from "@/sources/ept/api";
import { ingestHolder } from "@/sources/ept/ingest";

interface Args {
  limit: number | null;
  offset: number;
  force: boolean;
  refresh: boolean;
}

function parseArgs(argv: string[]): Args {
  const a: Args = { limit: null, offset: 0, force: false, refresh: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--limit") {
      const n = parseInt(argv[++i] ?? "", 10);
      if (Number.isNaN(n) || n < 1) {
        console.error("--limit expects a positive integer");
        process.exit(2);
      }
      a.limit = n;
    } else if (arg === "--offset") {
      const n = parseInt(argv[++i] ?? "", 10);
      if (Number.isNaN(n) || n < 0) {
        console.error("--offset expects a non-negative integer");
        process.exit(2);
      }
      a.offset = n;
    } else if (arg === "--force") {
      a.force = true;
    } else if (arg === "--refresh") {
      a.refresh = true;
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  return a;
}

function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h > 0 ? `${h}h${m}m` : m > 0 ? `${m}m${ss}s` : `${ss}s`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const startedAt = Date.now();
  const startedIso = new Date(startedAt).toISOString();

  console.log("→ fetching full EpT holder list");
  const allHolders = await getAllHolders();
  console.log(`  ${allHolders.length} holders total`);

  const slice = allHolders
    .slice(args.offset)
    .slice(0, args.limit ?? undefined);
  console.log(
    `→ processing ${slice.length} holders${args.offset ? ` (offset ${args.offset})` : ""}${args.force ? " (force)" : args.refresh ? " (refresh)" : ""}`,
  );
  console.log("");

  const stats = {
    total: slice.length,
    ingested: 0,
    skipped: 0,
    unchanged: 0,
    noDeclarations: 0,
    errors: 0,
  };
  const errors: Array<{ holderId: number; name: string; error: string }> = [];
  const noDecls: number[] = [];

  for (let i = 0; i < slice.length; i++) {
    const h = slice[i]!;
    const pos = i + 1;
    const prefix = `[${String(pos).padStart(5, " ")}/${slice.length}]`;

    try {
      const r = await ingestHolder(h.value, {
        skipIfExists: !args.force,
        refreshIfChanged: args.refresh && !args.force,
      });
      if (r.skipped) {
        stats.skipped++;
        if (r.unchanged) stats.unchanged++;
      } else {
        stats.ingested++;
        console.log(
          `${prefix} ✓ ${h.label.slice(0, 55).padEnd(55)} decls=${String(r.declarations).padStart(2)} ${(r.sizeBytes / 1024).toFixed(0).padStart(4)}KB`,
        );
      }
    } catch (e) {
      const msg = (e as Error).message ?? String(e);
      if (/no declarations/.test(msg)) {
        stats.noDeclarations++;
        noDecls.push(h.value);
      } else {
        stats.errors++;
        errors.push({ holderId: h.value, name: h.label, error: msg });
        console.log(`${prefix} ✗ ${h.label.slice(0, 50)}: ${msg}`);
      }
    }

    // Progress heartbeat every 100 holders
    if (pos % 100 === 0) {
      const elapsed = Date.now() - startedAt;
      const rate = pos / (elapsed / 1000);
      const remainingSec = (slice.length - pos) / rate;
      console.log(
        `   ── ${pos}/${slice.length} (${(pos / slice.length * 100).toFixed(1)}%)  ` +
        `ingested=${stats.ingested}  skipped=${stats.skipped}  ` +
        `unchanged=${stats.unchanged}  ` +
        `noDecls=${stats.noDeclarations}  errors=${stats.errors}  ` +
        `elapsed=${formatDuration(elapsed)}  eta=${formatDuration(remainingSec * 1000)}`,
      );
    }
  }

  const finishedAt = Date.now();
  const report = {
    startedAt: startedIso,
    finishedAt: new Date(finishedAt).toISOString(),
    durationMs: finishedAt - startedAt,
    totalHolders: allHolders.length,
    processed: slice.length,
    offset: args.offset,
    limit: args.limit,
    stats,
    errors,
    holdersWithoutDeclarations: noDecls,
  };
  const reportPath = `datasets/politicos/seed/batch-all-report-${startedIso.replace(/[:.]/g, "-")}.json`;
  await mkdir("datasets/politicos/seed", { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n", "utf8");

  console.log("");
  console.log("=== batch-all summary ===");
  console.log(`processed:   ${slice.length}`);
  console.log(`ingested:    ${stats.ingested}`);
  console.log(`skipped:     ${stats.skipped}`);
  console.log(`unchanged:   ${stats.unchanged}`);
  console.log(`noDecls:     ${stats.noDeclarations}`);
  console.log(`errors:      ${stats.errors}`);
  console.log(`duration:    ${formatDuration(finishedAt - startedAt)}`);
  console.log(`report:      ${reportPath}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

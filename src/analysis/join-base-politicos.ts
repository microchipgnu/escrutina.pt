/**
 * Cross-check: find contracts in BASE where a supplier or competitor NIF
 * matches a company NIF declared by a politico in their EpT declarations.
 *
 * Sources of politico↔company links:
 *   - Activities list         → companies the politico worked for
 *   - Shareholdings list      → companies the politico owns part of
 *   - Supports/benefits list  → entities that supported them
 *   - Other activities list   → training / association-type entities
 *   - Top-level NIF           → the titular's own NIF (ENI edge case)
 *
 * Output: a NDJSON of lead records, each carrying the declared context
 * (role, company name, start/end dates) alongside the matched contract.
 *
 * Note: this is triage material, not publishable claims. Many matches will
 * be benign — the point is to surface candidates for a human to review.
 */

import { createReadStream } from "node:fs";
import { readdir, readFile, mkdir } from "node:fs/promises";
import { createInterface } from "node:readline";
import { Politico, type Contrato, type Politico as PoliticoT } from "@/core/types";
import { collectNifEntries, type NifEntry } from "@/analysis/lib/declared-links";

interface Lead {
  leadId: string;
  detectedAt: string;
  politicoHolderId: number;
  politicoName: string;
  matchedNif: string;
  nifSource: NifEntry["source"];
  declaredContext?: NifEntry["declaredContext"];
  side: "supplier" | "competitor" | "buyer";
  flags: string[];
  contract: {
    contractId: number;
    procedureType: string | null;
    contractValue: number | null;
    signingDate: string | null;
    buyerName: string | null;
    buyerNif: string | null;
    supplierNames: string[];
    supplierNifs: string[];
    object: string | null;
  };
}

const HIGH_VALUE_THRESHOLD = 30_000;
const AJUSTE_DIRETO_RE = /ajuste\s+direto|negocia[cç][aã]o|consulta\s+pr[ée]via/i;

function normalizeName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Identity of the human behind a holder record.
 *
 * EpT issues a holderId per *titularidade*, not per person, so someone holding
 * two offices has two holder files carrying overlapping declaration IDs. Left
 * alone they emit duplicate leads and rank as two identical (politico ×
 * company) pairs, so we collapse them and keep the union of their declarations.
 *
 * NIF alone is not safe to collapse on: the register contains a NIF shared by
 * two unmistakably different people (a source-side error), and merging those
 * would attribute one politician's declared interests to another. Requiring the
 * name to match too costs nothing — every genuine duplicate carries an
 * identical name — and refuses the bad merge.
 */
function personKeyOf(p: PoliticoT): string {
  return p.nif ? `nif:${p.nif}::${normalizeName(p.name)}` : `holder:${p.holderId}`;
}

/** Of several records for one person, prefer the fullest; tie-break for stability. */
function canonicalRecord(records: PoliticoT[]): PoliticoT {
  return records.reduce((best, r) => {
    if (r.declarations.length !== best.declarations.length) {
      return r.declarations.length > best.declarations.length ? r : best;
    }
    return r.holderId < best.holderId ? r : best;
  });
}

async function loadPoliticosIndex(dir: string): Promise<{
  index: Map<string, NifEntry[]>;
  stats: {
    politicos: number;
    holderFiles: number;
    mergedDuplicates: number;
    nifCollisions: number;
    bySource: Record<string, number>;
  };
}> {
  const index = new Map<string, NifEntry[]>();
  // Sorted so the canonical pick is deterministic across runs.
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  const stats = {
    politicos: 0,
    holderFiles: 0,
    mergedDuplicates: 0,
    nifCollisions: 0,
    bySource: {} as Record<string, number>,
  };

  const byPerson = new Map<string, PoliticoT[]>();
  const namesByNif = new Map<string, Map<string, number[]>>();
  for (const file of files) {
    const raw = JSON.parse(await readFile(`${dir}/${file}`, "utf8")) as unknown;
    const parsed = Politico.safeParse(raw);
    if (!parsed.success) continue;
    stats.holderFiles++;
    const key = personKeyOf(parsed.data);
    const arr = byPerson.get(key) ?? [];
    arr.push(parsed.data);
    byPerson.set(key, arr);

    if (parsed.data.nif) {
      const seenNames = namesByNif.get(parsed.data.nif) ?? new Map<string, number[]>();
      const holders = seenNames.get(parsed.data.name) ?? [];
      holders.push(parsed.data.holderId);
      seenNames.set(parsed.data.name, holders);
      namesByNif.set(parsed.data.nif, seenNames);
    }
  }

  // One NIF held by two different names means the source register is wrong
  // about one of them. We keep them separate rather than guess, but it should
  // not pass silently — the declared interests underneath are unattributable.
  for (const [nif, names] of namesByNif) {
    if (names.size < 2) continue;
    stats.nifCollisions++;
    console.warn(`  ⚠ NIF ${nif} claimed by ${names.size} different names — not merged:`);
    for (const [name, holders] of names) {
      console.warn(`      holder ${holders.join(", ")}: ${name}`);
    }
  }

  for (const records of byPerson.values()) {
    stats.politicos++;
    stats.mergedDuplicates += records.length - 1;
    const canonical = canonicalRecord(records);

    // Union across the person's holder files. Shared declarations appear in
    // more than one, so drop links we have already seen. The key spans the
    // whole declared row, not just the declaration: one declaration can list
    // the same company twice for genuinely different roles or periods, and
    // those are distinct links that must both survive.
    const seen = new Set<string>();
    for (const rec of records) {
      for (const { nif, entry } of collectNifEntries(rec)) {
        const c = entry.declaredContext;
        const dedupKey = [
          nif,
          entry.source,
          c?.declarationId ?? "",
          c?.declaredEntityName ?? "",
          c?.declaredRole ?? "",
          c?.declaredStartDate ?? "",
          c?.declaredEndDate ?? "",
          c?.declaredValue ?? "",
        ].join("::");
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);

        stats.bySource[entry.source] = (stats.bySource[entry.source] ?? 0) + 1;
        const arr = index.get(nif) ?? [];
        // Attach the canonical record so every lead for this person carries
        // one holderId — otherwise ranking splits them apart again.
        arr.push({ ...entry, politico: canonical });
        index.set(nif, arr);
      }
    }
  }

  return { index, stats };
}

function flagsFor(c: Contrato, side: "supplier" | "competitor" | "buyer"): string[] {
  const f: string[] = [];
  if (c.procedureType && AJUSTE_DIRETO_RE.test(c.procedureType)) f.push("ajuste_direto");
  if (typeof c.contractValue === "number" && c.contractValue >= HIGH_VALUE_THRESHOLD) {
    f.push("high_value");
  }
  f.push(`${side}_match`);
  return f;
}

async function main() {
  const startedAt = Date.now();
  const detectedAt = new Date().toISOString();

  console.log("→ indexing politicos (template-aware)…");
  const { index, stats } = await loadPoliticosIndex("datasets/politicos/entries");
  console.log(
    `  ${stats.politicos} politicos loaded` +
      (stats.mergedDuplicates
        ? ` (${stats.holderFiles} holder files; ${stats.mergedDuplicates} duplicate-titularidade records merged)`
        : ""),
  );
  console.log(`  ${index.size} distinct NIFs indexed`);
  for (const [source, n] of Object.entries(stats.bySource).sort((a, b) => b[1] - a[1])) {
    console.log(`    ${source.padEnd(28)} ${n}`);
  }

  console.log("\n→ streaming contratos (all years)…");
  await mkdir("leads", { recursive: true });
  const outPath = `leads/base-politicos-${detectedAt.replace(/[:.]/g, "-")}.ndjson`;
  const out = Bun.file(outPath).writer();

  let contractsScanned = 0;
  let leadsEmitted = 0;
  const bySource: Record<string, number> = {};
  const flagCounts: Record<string, number> = {};
  const sideCount: Record<string, number> = {};
  const totalValueBySource: Record<string, number> = {};
  const leadsByYear: Record<string, number> = {};

  const contratosDir = "datasets/contratos";
  const yearFiles = (await readdir(contratosDir))
    .filter((f) => /^contratos-\d{4}\.ndjson$/.test(f))
    .sort();
  console.log(`  found ${yearFiles.length} year files`);

  for (const file of yearFiles) {
    const year = file.match(/contratos-(\d{4})/)?.[1] ?? "?";
    console.log(`  → ${file}`);
    const stream = createReadStream(`${contratosDir}/${file}`, { encoding: "utf8" });
    const rl = createInterface({ input: stream, crlfDelay: Infinity });

    for await (const line of rl) {
      if (!line.trim()) continue;
      contractsScanned++;
      const c = JSON.parse(line) as Contrato;

      // We skip buyer-side matches: they're almost always "the politico works
      // at the buying entity (a ministry, a hospital, a câmara)" which is
      // disclosure, not signal. The interesting sides are supplier + competitor.
      const checks: Array<{ nif: string; side: "supplier" | "competitor" | "buyer" }> = [];
      for (const s of c.suppliers) checks.push({ nif: s.nif, side: "supplier" });
      for (const s of c.competitors) checks.push({ nif: s.nif, side: "competitor" });

      for (const check of checks) {
        const matches = index.get(check.nif);
        if (!matches) continue;
        for (const entry of matches) {
          const flags = flagsFor(c, check.side);
          const lead: Lead = {
            leadId: `${c.contractId}::${entry.politico.holderId}::${check.side}::${entry.source}::${check.nif}`,
            detectedAt,
            politicoHolderId: entry.politico.holderId,
            politicoName: entry.politico.name,
            matchedNif: check.nif,
            nifSource: entry.source,
            declaredContext: entry.declaredContext,
            side: check.side,
            flags,
            contract: {
              contractId: c.contractId,
              procedureType: c.procedureType,
              contractValue: c.contractValue,
              signingDate: c.signingDate,
              buyerName: c.buyer?.name ?? null,
              buyerNif: c.buyer?.nif ?? null,
              supplierNames: c.suppliers.map((s) => s.name),
              supplierNifs: c.suppliers.map((s) => s.nif),
              object: c.object,
            },
          };
          out.write(JSON.stringify(lead) + "\n");
          leadsEmitted++;
          bySource[entry.source] = (bySource[entry.source] ?? 0) + 1;
          sideCount[check.side] = (sideCount[check.side] ?? 0) + 1;
          leadsByYear[year] = (leadsByYear[year] ?? 0) + 1;
          for (const f of flags) flagCounts[f] = (flagCounts[f] ?? 0) + 1;
          if (check.side === "supplier" && typeof c.contractValue === "number") {
            totalValueBySource[entry.source] =
              (totalValueBySource[entry.source] ?? 0) + c.contractValue;
          }
        }
      }

      if (contractsScanned % 100_000 === 0) {
        console.log(`    … ${contractsScanned} contracts scanned, ${leadsEmitted} leads`);
      }
    }
  }
  await out.end();

  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log("");
  console.log("=== summary ===");
  console.log(`contracts scanned: ${contractsScanned}`);
  console.log(`leads emitted:     ${leadsEmitted}`);
  console.log(`by source:`);
  for (const [source, n] of Object.entries(bySource).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${source.padEnd(28)} ${n}`);
  }
  console.log(`by side:`);
  for (const [side, n] of Object.entries(sideCount).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${side.padEnd(28)} ${n}`);
  }
  console.log(`flags:`);
  for (const [flag, n] of Object.entries(flagCounts).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${flag.padEnd(28)} ${n}`);
  }
  console.log(`total contract value of supplier matches (EUR):`);
  for (const [source, v] of Object.entries(totalValueBySource).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${source.padEnd(28)} ${v.toFixed(0).padStart(15)} €`);
  }
  console.log(`leads by year:`);
  for (const [year, n] of Object.entries(leadsByYear).sort((a, b) => a[0].localeCompare(b[0]))) {
    console.log(`  ${year} ${String(n).padStart(8)}`);
  }
  console.log(`elapsed: ${elapsed}s`);
  console.log(`output:  ${outPath}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

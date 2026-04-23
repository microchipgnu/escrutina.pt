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
import { Politico, type Politico as PoliticoT, type Contrato } from "@/core/types";
import {
  COMPANY_NIF_TEMPLATES,
  LIST_TEMPLATES,
  type TemplateKind,
} from "@/sources/ept/list-templates";

interface NifEntry {
  politico: PoliticoT;
  source: "top_level_nif" | "declared_activity" | "declared_shareholding" | "declared_support" | "declared_other_activity";
  declaredContext?: {
    kind: TemplateKind;
    templateLabel: string;
    declaredEntityName: string | null;
    declaredRole: string | null;
    declaredStartDate: string | null;
    declaredEndDate: string | null;
    declaredValue: string | null;
    declarationId: number;
  };
}

const SOURCE_BY_KIND: Record<TemplateKind, NifEntry["source"]> = {
  activities: "declared_activity",
  shareholdings: "declared_shareholding",
  supports_benefits: "declared_support",
  other_activities: "declared_other_activity",
  real_estate: "top_level_nif",
  joint_property_co_owners: "top_level_nif",
  other_situations: "top_level_nif",
};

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

function nineDigit(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return /^\d{9}$/.test(s) ? s : null;
}

function collectNifEntries(politico: PoliticoT): Array<{ nif: string; entry: NifEntry }> {
  const out: Array<{ nif: string; entry: NifEntry }> = [];

  if (politico.nif) {
    out.push({ nif: politico.nif, entry: { politico, source: "top_level_nif" } });
  }

  for (const decl of politico.content) {
    for (const row of decl.lists) {
      const template = LIST_TEMPLATES[row.templateUuid];
      if (!template?.nifCol) continue;
      if (!COMPANY_NIF_TEMPLATES.includes(row.templateUuid as never)) continue;

      const nif = nineDigit(row.cells[template.nifCol]);
      if (!nif) continue;

      const nameVal = template.entityNameCol ? row.cells[template.entityNameCol] : null;
      const roleVal = template.roleCol ? row.cells[template.roleCol] : null;
      const startVal = template.startDateCol ? row.cells[template.startDateCol] : null;
      const endVal = template.endDateCol ? row.cells[template.endDateCol] : null;
      const valueVal = template.valueCol ? row.cells[template.valueCol] : null;

      out.push({
        nif,
        entry: {
          politico,
          source: SOURCE_BY_KIND[template.kind],
          declaredContext: {
            kind: template.kind,
            templateLabel: template.label,
            declaredEntityName: nameVal !== null && nameVal !== undefined ? String(nameVal).trim() : null,
            declaredRole: roleVal !== null && roleVal !== undefined ? String(roleVal).trim() : null,
            declaredStartDate: startVal !== null && startVal !== undefined ? String(startVal).trim() : null,
            declaredEndDate: endVal !== null && endVal !== undefined ? String(endVal).trim() : null,
            declaredValue: valueVal !== null && valueVal !== undefined ? String(valueVal).trim() : null,
            declarationId: decl.declarationId,
          },
        },
      });
    }
  }
  return out;
}

async function loadPoliticosIndex(dir: string): Promise<{
  index: Map<string, NifEntry[]>;
  stats: { politicos: number; bySource: Record<string, number> };
}> {
  const index = new Map<string, NifEntry[]>();
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json"));
  const stats = { politicos: 0, bySource: {} as Record<string, number> };

  for (const file of files) {
    const raw = JSON.parse(await readFile(`${dir}/${file}`, "utf8")) as unknown;
    const parsed = Politico.safeParse(raw);
    if (!parsed.success) continue;
    stats.politicos++;

    for (const { nif, entry } of collectNifEntries(parsed.data)) {
      stats.bySource[entry.source] = (stats.bySource[entry.source] ?? 0) + 1;
      const arr = index.get(nif) ?? [];
      arr.push(entry);
      index.set(nif, arr);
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
  console.log(`  ${stats.politicos} politicos loaded`);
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

/**
 * Rank politico × company pairs by contract value + declared relationship strength.
 *
 * Reads the latest supplier+competitor leads NDJSON, aggregates across the
 * (holderId, matchedNif) pair, classifies into tiers, and prints the top of
 * each tier. Also writes `leads/top-ranked.json` for programmatic consumption.
 *
 * Tiers:
 *   A — politico declared shareholding in the company (strongest signal)
 *   B — politico declared activity with director-level role keyword
 *   C — other activities / supports / employee-level activities
 */

import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { readdir, writeFile } from "node:fs/promises";

const DIRECTOR_ROLE_RE =
  /\b(admin|administrador|administradora|gerente|presid|presidente|diretor|diretora|s[óo]cio|s[óo]cia|CEO|vogal|fundador|cofundador|dono|propriet[aá]ri)/i;

interface Lead {
  politicoHolderId: number;
  politicoName: string;
  matchedNif: string;
  nifSource: string;
  declaredContext?: {
    kind: string;
    declaredEntityName: string | null;
    declaredRole: string | null;
    declaredEndDate: string | null;
  };
  side: string;
  flags: string[];
  contract: {
    contractId: number;
    procedureType: string | null;
    contractValue: number | null;
    signingDate: string | null;
    buyerName: string | null;
    buyerNif: string | null;
    object: string | null;
  };
}

interface Pair {
  politicoHolderId: number;
  politicoName: string;
  companyNif: string;
  companyNames: Set<string>;
  contractIds: Set<number>;
  totalValue: number;
  ajusteDiretoCount: number;
  ajusteDiretoValue: number;
  distinctBuyers: Set<string>;
  nifSources: Set<string>;
  declaredRoles: Set<string>;
  declaredKinds: Set<string>;
  ongoingRelationship: boolean;
  firstYear: number;
  lastYear: number;
  topBuyer: { nif: string; name: string; value: number } | null;
}

async function latestLeadsFile(): Promise<string> {
  const files = (await readdir("leads"))
    .filter((f) => f.startsWith("base-politicos-") && f.endsWith(".ndjson"))
    .sort();
  const last = files.at(-1);
  if (!last) throw new Error("no leads file");
  return `leads/${last}`;
}

function hasDirectorRole(roles: Set<string>): boolean {
  for (const r of roles) {
    if (DIRECTOR_ROLE_RE.test(r)) return true;
  }
  return false;
}

function formatEUR(n: number): string {
  return new Intl.NumberFormat("pt-PT", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  }).format(n);
}

function pct(a: number, b: number): string {
  if (b === 0) return "  0%";
  return `${((a / b) * 100).toFixed(0).padStart(3, " ")}%`;
}

async function main() {
  const path = process.argv[2] ?? (await latestLeadsFile());
  console.log(`→ ${path}\n`);

  const pairs = new Map<string, Pair>();

  const rl = createInterface({
    input: createReadStream(path, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });
  let leadsRead = 0;
  let suppliersRead = 0;

  for await (const line of rl) {
    if (!line.trim()) continue;
    leadsRead++;
    const lead = JSON.parse(line) as Lead;
    if (lead.side !== "supplier") continue;
    suppliersRead++;

    const key = `${lead.politicoHolderId}::${lead.matchedNif}`;
    let p = pairs.get(key);
    if (!p) {
      p = {
        politicoHolderId: lead.politicoHolderId,
        politicoName: lead.politicoName,
        companyNif: lead.matchedNif,
        companyNames: new Set(),
        contractIds: new Set(),
        totalValue: 0,
        ajusteDiretoCount: 0,
        ajusteDiretoValue: 0,
        distinctBuyers: new Set(),
        nifSources: new Set(),
        declaredRoles: new Set(),
        declaredKinds: new Set(),
        ongoingRelationship: false,
        firstYear: 3000,
        lastYear: 0,
        topBuyer: null,
      };
      pairs.set(key, p);
    }

    if (lead.declaredContext?.declaredEntityName) {
      p.companyNames.add(lead.declaredContext.declaredEntityName);
    }
    if (lead.declaredContext?.declaredRole) {
      p.declaredRoles.add(lead.declaredContext.declaredRole);
    }
    if (lead.declaredContext?.kind) p.declaredKinds.add(lead.declaredContext.kind);
    p.nifSources.add(lead.nifSource);
    if (
      lead.declaredContext &&
      (lead.declaredContext.declaredEndDate === null ||
        lead.declaredContext.declaredEndDate === "" ||
        lead.declaredContext.declaredEndDate === undefined)
    ) {
      p.ongoingRelationship = true;
    }

    // Only count each contract once per pair (leads can fire multiple times for
    // the same contract if politico has multiple declared links to the same NIF).
    if (!p.contractIds.has(lead.contract.contractId)) {
      p.contractIds.add(lead.contract.contractId);
      const value = lead.contract.contractValue ?? 0;
      p.totalValue += value;

      if (lead.contract.signingDate) {
        const yr = parseInt(lead.contract.signingDate.slice(0, 4), 10);
        if (Number.isFinite(yr)) {
          if (yr < p.firstYear) p.firstYear = yr;
          if (yr > p.lastYear) p.lastYear = yr;
        }
      }
      if (lead.contract.procedureType?.includes("Ajuste Direto")) {
        p.ajusteDiretoCount++;
        p.ajusteDiretoValue += value;
      }
      if (lead.contract.buyerNif) p.distinctBuyers.add(lead.contract.buyerNif);
    }
  }

  console.log(`  ${leadsRead} leads read (${suppliersRead} supplier-side)`);
  console.log(`  ${pairs.size} distinct (politico × company) pairs\n`);

  const allPairs = Array.from(pairs.values());

  // Tier A: shareholder
  const tierA = allPairs
    .filter((p) => p.nifSources.has("declared_shareholding"))
    .sort((a, b) => b.totalValue - a.totalValue);

  // Tier B: director-level activity (not shareholder)
  const tierB = allPairs
    .filter(
      (p) =>
        !p.nifSources.has("declared_shareholding") &&
        (p.nifSources.has("declared_activity") ||
          p.nifSources.has("declared_other_activity")) &&
        hasDirectorRole(p.declaredRoles),
    )
    .sort((a, b) => b.totalValue - a.totalValue);

  // Tier C: activity w/o director role + supports
  const tierC = allPairs
    .filter(
      (p) =>
        !p.nifSources.has("declared_shareholding") &&
        !(
          (p.nifSources.has("declared_activity") ||
            p.nifSources.has("declared_other_activity")) &&
          hasDirectorRole(p.declaredRoles)
        ),
    )
    .sort((a, b) => b.totalValue - a.totalValue);

  console.log(`=== Tier A (shareholder): ${tierA.length} pairs ===`);
  printTier(tierA.slice(0, 30));

  console.log(`\n=== Tier B (director-level activity): ${tierB.length} pairs ===`);
  printTier(tierB.slice(0, 30));

  console.log(`\n=== Tier C (employee / other): ${tierC.length} pairs ===`);
  printTier(tierC.slice(0, 15));

  // Write top 100 of each tier as JSON for downstream processing
  const ranked = {
    generatedAt: new Date().toISOString(),
    sourceLeadsFile: path,
    tiers: {
      A: tierA.slice(0, 100).map(serializePair),
      B: tierB.slice(0, 100).map(serializePair),
      C: tierC.slice(0, 100).map(serializePair),
    },
  };
  const outPath = "leads/top-ranked.json";
  await writeFile(outPath, JSON.stringify(ranked, null, 2) + "\n", "utf8");
  console.log(`\n✓ ${outPath}`);
}

function serializePair(p: Pair) {
  return {
    politicoHolderId: p.politicoHolderId,
    politicoName: p.politicoName,
    companyNif: p.companyNif,
    companyNames: Array.from(p.companyNames),
    contractCount: p.contractIds.size,
    totalValueEUR: Math.round(p.totalValue),
    ajusteDiretoCount: p.ajusteDiretoCount,
    ajusteDiretoValueEUR: Math.round(p.ajusteDiretoValue),
    ajusteDiretoPct: p.totalValue > 0 ? p.ajusteDiretoValue / p.totalValue : 0,
    distinctBuyers: p.distinctBuyers.size,
    nifSources: Array.from(p.nifSources),
    declaredRoles: Array.from(p.declaredRoles),
    ongoingRelationship: p.ongoingRelationship,
    firstYear: p.firstYear === 3000 ? null : p.firstYear,
    lastYear: p.lastYear === 0 ? null : p.lastYear,
  };
}

function printTier(rows: Pair[]) {
  for (const p of rows) {
    const company = Array.from(p.companyNames)[0] ?? "—";
    const role = Array.from(p.declaredRoles)[0] ?? "—";
    const years = `${p.firstYear === 3000 ? "?" : p.firstYear}-${p.lastYear === 0 ? "?" : p.lastYear}`;
    const adPct = pct(p.ajusteDiretoValue, p.totalValue);
    const ongoing = p.ongoingRelationship ? "●" : " ";
    console.log(
      `  ${formatEUR(p.totalValue).padStart(14)} ${ongoing} ` +
        `${String(p.contractIds.size).padStart(4)} contratos · AD ${adPct} · ` +
        `${String(p.distinctBuyers.size).padStart(3)} adj. · ${years}`,
    );
    console.log(
      `    ${p.politicoName.slice(0, 52).padEnd(52)}  →  ${company.slice(0, 48)}`,
    );
    console.log(`    papel: ${role.slice(0, 80)}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Three-way enrichment: take ranked (politico × company) pairs from
 * `leads/top-ranked.json` and, for each politico who is also an Assembleia
 * da República deputy in any of legislatures XIV–XVII, attach their
 * parliamentary activity (party history, sponsored bills, interventions).
 *
 * Output:
 *   leads/politicos-with-parliamentary-activity.json
 *
 * Match strategy: name-token subset match. Politico's tokens (after
 * lowercase + diacritic strip) must all appear in either the deputy's
 * `parliamentaryName` or `fullName`. Ambiguous matches (multiple BIDs)
 * are kept but flagged.
 */

import { readdir, readFile, writeFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import {
  ParlamentoDeputyActivity,
  type ParlamentoDeputyActivity as ParlamentoT,
} from "@/core/types";

interface RankedPair {
  politicoHolderId: number;
  politicoName: string;
  companyNif: string;
  companyNames: string[];
  contractCount: number;
  totalValueEUR: number;
  ajusteDiretoCount: number;
  ajusteDiretoValueEUR: number;
  ajusteDiretoPct: number;
  distinctBuyers: number;
  nifSources: string[];
  declaredRoles: string[];
  ongoingRelationship: boolean;
  firstYear: number | null;
  lastYear: number | null;
}

interface RankedFile {
  generatedAt: string;
  sourceLeadsFile: string;
  tiers: { A: RankedPair[]; B: RankedPair[]; C: RankedPair[] };
}

function tokenize(name: string): Set<string> {
  return new Set(
    name
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .replace(/[^a-z\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length > 1),
  );
}

async function loadDeputyIndex(dir = "datasets/parlamento"): Promise<{
  byBid: Map<number, ParlamentoT[]>;
  nameTokensByBid: Map<number, Set<string>>;
}> {
  const files = (await readdir(dir))
    .filter((f) => f.startsWith("atividade-") && f.endsWith(".ndjson"))
    .sort();

  const byBid = new Map<number, ParlamentoT[]>();

  for (const f of files) {
    const stream = createReadStream(`${dir}/${f}`, { encoding: "utf8" });
    const rl = createInterface({ input: stream, crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.trim()) continue;
      const parsed = ParlamentoDeputyActivity.safeParse(JSON.parse(line));
      if (!parsed.success) continue;
      const a = parsed.data;
      const arr = byBid.get(a.deputyBid) ?? [];
      arr.push(a);
      byBid.set(a.deputyBid, arr);
    }
  }

  // Build a name-tokens index per BID — union of parliamentary + full names
  // across all legislatures the deputy served in.
  const nameTokensByBid = new Map<number, Set<string>>();
  for (const [bid, activities] of byBid) {
    const tokens = new Set<string>();
    for (const a of activities) {
      for (const t of tokenize(a.parliamentaryName)) tokens.add(t);
      if (a.fullName) for (const t of tokenize(a.fullName)) tokens.add(t);
    }
    nameTokensByBid.set(bid, tokens);
  }
  return { byBid, nameTokensByBid };
}

function matchPoliticoToDeputies(
  politicoName: string,
  nameTokensByBid: Map<number, Set<string>>,
): number[] {
  const pTokens = tokenize(politicoName);
  if (pTokens.size < 2) return []; // overcautious to avoid false positives

  const matches: number[] = [];
  for (const [bid, dTokens] of nameTokensByBid) {
    let allPresent = true;
    for (const t of pTokens) {
      if (!dTokens.has(t)) {
        allPresent = false;
        break;
      }
    }
    if (allPresent) matches.push(bid);
  }
  return matches;
}

function summarizeActivity(activities: ParlamentoT[]) {
  const allParties = new Set<string>();
  const partyHistory: Array<{
    party: string;
    legislature: string;
    startDate: string | null;
    endDate: string | null;
  }> = [];
  let totalInitiatives = 0;
  let totalInterventions = 0;
  let totalCommittees = 0;

  for (const a of activities) {
    totalInitiatives += a.initiativeCount;
    totalInterventions += a.interventionCount;
    totalCommittees += a.committeeCount;
    for (const p of a.partyHistory) {
      allParties.add(p.party);
      partyHistory.push({
        party: p.party,
        legislature: a.legislature,
        startDate: p.startDate,
        endDate: p.endDate,
      });
    }
  }

  // Up to 10 sponsored bills + 10 interventions, sampled across legislatures
  const initiatives = activities
    .flatMap((a) =>
      a.initiatives.map((i) => ({
        legislature: i.legislature,
        type: i.typeDescription ?? i.type,
        title: i.title,
        iniId: i.iniId,
      })),
    )
    .slice(0, 10);
  const interventions = activities
    .flatMap((a) =>
      a.interventions.map((i) => ({
        date: i.date,
        legislature: i.legislature,
        subject: (i.subject ?? i.topic ?? "").slice(0, 240),
      })),
    )
    .slice(0, 10);

  return {
    legislaturesServed: activities.map((a) => a.legislature),
    parties: Array.from(allParties),
    partyHistory,
    totalInitiatives,
    totalInterventions,
    totalCommittees,
    sampleInitiatives: initiatives,
    sampleInterventions: interventions,
  };
}

async function main() {
  console.log("→ loading parlamento deputy index…");
  const { byBid, nameTokensByBid } = await loadDeputyIndex();
  console.log(`  ${byBid.size} unique deputies (across XIV–XVII)`);

  console.log("→ loading ranked leads…");
  const ranked = JSON.parse(
    await readFile("leads/top-ranked.json", "utf8"),
  ) as RankedFile;

  type Enriched = {
    tier: "A" | "B" | "C";
    politicoHolderId: number;
    politicoName: string;
    company: { nif: string; declaredNames: string[] };
    contracts: {
      count: number;
      totalEUR: number;
      ajusteDiretoPct: number;
      distinctBuyers: number;
      yearRange: [number | null, number | null];
    };
    declaredRoles: string[];
    matchedDeputyBids: number[];
    matchAmbiguous: boolean;
    parliamentary: ReturnType<typeof summarizeActivity> | null;
  };

  const results: Enriched[] = [];

  for (const tier of ["A", "B", "C"] as const) {
    for (const pair of ranked.tiers[tier]) {
      const bids = matchPoliticoToDeputies(pair.politicoName, nameTokensByBid);
      if (bids.length === 0) continue; // not a deputy in any of XIV–XVII

      const ambiguous = bids.length > 1;
      const acts = bids.flatMap((b) => byBid.get(b) ?? []);
      const summary = summarizeActivity(acts);

      results.push({
        tier,
        politicoHolderId: pair.politicoHolderId,
        politicoName: pair.politicoName,
        company: { nif: pair.companyNif, declaredNames: pair.companyNames },
        contracts: {
          count: pair.contractCount,
          totalEUR: pair.totalValueEUR,
          ajusteDiretoPct: pair.ajusteDiretoPct,
          distinctBuyers: pair.distinctBuyers,
          yearRange: [pair.firstYear, pair.lastYear],
        },
        declaredRoles: pair.declaredRoles,
        matchedDeputyBids: bids,
        matchAmbiguous: ambiguous,
        parliamentary: summary,
      });
    }
  }

  // Sort: A first then B then C; within each, by total contract value desc.
  const tierOrder: Record<string, number> = { A: 0, B: 1, C: 2 };
  results.sort((a, b) => {
    const t = tierOrder[a.tier]! - tierOrder[b.tier]!;
    if (t !== 0) return t;
    return b.contracts.totalEUR - a.contracts.totalEUR;
  });

  const byTier = { A: 0, B: 0, C: 0 };
  for (const r of results) byTier[r.tier]++;

  console.log("");
  console.log(`=== ${results.length} (politico × company) pairs match a deputy ===`);
  console.log(`  Tier A: ${byTier.A}`);
  console.log(`  Tier B: ${byTier.B}`);
  console.log(`  Tier C: ${byTier.C}`);

  console.log("\n=== Top 20 matched (sorted: tier, then contract value) ===\n");
  for (const r of results.slice(0, 20)) {
    const company = r.company.declaredNames[0] ?? "—";
    const role = r.declaredRoles[0] ?? "—";
    const eur = new Intl.NumberFormat("pt-PT", {
      style: "currency",
      currency: "EUR",
      maximumFractionDigits: 0,
    }).format(r.contracts.totalEUR);
    console.log(
      `[${r.tier}] ${r.politicoName.slice(0, 50).padEnd(50)} → ${company.slice(0, 36)}`,
    );
    console.log(
      `     ${eur} · ${r.contracts.count} contratos · ${(r.contracts.ajusteDiretoPct * 100).toFixed(0)}% AD${r.matchAmbiguous ? "  ⚠ AMBIGUOUS" : ""}`,
    );
    console.log(
      `     parlamento: ${r.parliamentary!.parties.join(",")} (${r.parliamentary!.legislaturesServed.join(",")})  ` +
        `bills=${r.parliamentary!.totalInitiatives}  intervs=${r.parliamentary!.totalInterventions}  cmts=${r.parliamentary!.totalCommittees}`,
    );
    console.log(`     declared role: ${role.slice(0, 70)}`);
    console.log("");
  }

  const outPath = "leads/politicos-with-parliamentary-activity.json";
  await writeFile(
    outPath,
    JSON.stringify(
      {
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        sourceLeadsFile: ranked.sourceLeadsFile,
        sourceParlamentoFiles: "datasets/parlamento/atividade-*.ndjson",
        results,
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  console.log(`✓ ${outPath}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

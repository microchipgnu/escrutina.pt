/**
 * Produce a human-readable top-N view of leads for triage.
 *
 * Filtering defaults (override via flags):
 *   - side = supplier only (by far the most signal-heavy)
 *   - confidence: declared_shareholding is strongest, then activity/other
 *   - sort by contract value desc
 */

import { readdir, readFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

interface Lead {
  leadId: string;
  politicoHolderId: number;
  politicoName: string;
  matchedNif: string;
  nifSource: string;
  declaredContext?: {
    kind: string;
    templateLabel: string;
    declaredEntityName: string | null;
    declaredRole: string | null;
    declaredStartDate: string | null;
    declaredEndDate: string | null;
    declaredValue: string | null;
  };
  side: string;
  flags: string[];
  contract: {
    contractId: number;
    procedureType: string | null;
    contractValue: number | null;
    signingDate: string | null;
    buyerName: string | null;
    supplierNames: string[];
    object: string | null;
  };
}

async function latestLeadsFile(): Promise<string> {
  const files = (await readdir("leads"))
    .filter((f) => f.startsWith("base-politicos-") && f.endsWith(".ndjson"))
    .sort();
  const last = files.at(-1);
  if (!last) throw new Error("no leads file found");
  return `leads/${last}`;
}

async function main() {
  const path = process.argv[2] ?? (await latestLeadsFile());
  console.log(`→ ${path}`);
  const rl = createInterface({
    input: createReadStream(path, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  const leads: Lead[] = [];
  for await (const line of rl) {
    if (!line.trim()) continue;
    const l = JSON.parse(line) as Lead;
    if (l.side !== "supplier") continue;
    leads.push(l);
  }

  console.log(`\n${leads.length} supplier-matches total\n`);

  // Tier A: declared shareholdings (strongest signal)
  const shareholdings = leads.filter((l) => l.nifSource === "declared_shareholding");
  console.log(`=== Tier A — ${shareholdings.length} contracts to companies politicos own shares in ===`);
  console.log(`    (sort: contract value desc, top 15)\n`);
  shareholdings
    .sort((a, b) => (b.contract.contractValue ?? 0) - (a.contract.contractValue ?? 0))
    .slice(0, 15)
    .forEach((l) => printLead(l));

  // Tier B: declared activities that are ongoing (no end date)
  const ongoingActivities = leads.filter(
    (l) =>
      l.nifSource === "declared_activity" &&
      (l.declaredContext?.declaredEndDate === null ||
        l.declaredContext?.declaredEndDate === "" ||
        l.declaredContext?.declaredEndDate === undefined),
  );
  console.log(`\n=== Tier B — ${ongoingActivities.length} contracts to companies politicos currently work for / direct ===`);
  console.log(`    (no declared end date; sort: ajuste_direto + high_value + value desc, top 20)\n`);
  ongoingActivities
    .sort((a, b) => {
      const aScore = (a.flags.includes("ajuste_direto") ? 1e12 : 0) + (a.flags.includes("high_value") ? 1e9 : 0) + (a.contract.contractValue ?? 0);
      const bScore = (b.flags.includes("ajuste_direto") ? 1e12 : 0) + (b.flags.includes("high_value") ? 1e9 : 0) + (b.contract.contractValue ?? 0);
      return bScore - aScore;
    })
    .slice(0, 20)
    .forEach((l) => printLead(l));

  // Politicos with the highest total contract value (supplier side)
  console.log(`\n=== Tier C — Politicos by total contract value flowing to their declared suppliers (top 20) ===\n`);
  const byPolitico = new Map<number, { name: string; total: number; leadCount: number; declaredKinds: Set<string> }>();
  for (const l of leads) {
    const v = l.contract.contractValue ?? 0;
    const entry = byPolitico.get(l.politicoHolderId) ?? {
      name: l.politicoName,
      total: 0,
      leadCount: 0,
      declaredKinds: new Set<string>(),
    };
    entry.total += v;
    entry.leadCount += 1;
    if (l.declaredContext?.kind) entry.declaredKinds.add(l.declaredContext.kind);
    byPolitico.set(l.politicoHolderId, entry);
  }
  Array.from(byPolitico.entries())
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, 20)
    .forEach(([holderId, e]) => {
      console.log(
        `  ${e.name.padEnd(60).slice(0, 60)}  leads=${String(e.leadCount).padStart(4)}  €${e.total.toFixed(0).padStart(12)}  (${Array.from(e.declaredKinds).join(",")})`,
      );
    });
}

function printLead(l: Lead) {
  const val = l.contract.contractValue ?? 0;
  const date = l.contract.signingDate?.slice(0, 10) ?? "—";
  const proc = (l.contract.procedureType ?? "—").slice(0, 22);
  const supplier = l.contract.supplierNames[0]?.slice(0, 40) ?? "—";
  const buyer = (l.contract.buyerName ?? "—").slice(0, 35);
  const obj = (l.contract.object ?? "—").replace(/\s+/g, " ").slice(0, 60);
  const declEntity = (l.declaredContext?.declaredEntityName ?? "—").slice(0, 32);
  const declRole = (l.declaredContext?.declaredRole ?? "—").slice(0, 25);
  console.log(
    `  ${date}  €${val.toFixed(0).padStart(11)}  ${proc.padEnd(22)}`,
  );
  console.log(
    `     politico:  ${l.politicoName.slice(0, 45).padEnd(45)}  declared: ${declRole} @ ${declEntity}`,
  );
  console.log(
    `     supplier:  ${supplier.padEnd(40)}  buyer: ${buyer}`,
  );
  console.log(`     object:    ${obj}`);
  console.log("");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/** Test support: the two search files made from the committed snapshot, as the site build makes them. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { caseSummary, type CaseSource } from "./case-summary.ts";
import type { HolderRollup, SearchIndex, SiteStats } from "./publication.ts";
import { buildContracts, buildExplorer, type EntityFile } from "./search-files.ts";

const ROOT = join(import.meta.dir, "../../..");
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));

export function publishedFiles() {
  const real = read("datasets/rollups/search-index.json") as SearchIndex;
  const stats = read("datasets/rollups/stats.json") as SiteStats;
  const sources = readdirSync(join(ROOT, "findings")).filter((f) => f.endsWith(".json")).map((f) => read(`findings/${f}`) as CaseSource).filter((f) => f.status === "published");
  const files = real.e.map(([nif]) => read(`datasets/rollups/empresas/${nif}.json`) as EntityFile);
  const people = real.p.map(([id]) => read(`datasets/rollups/politicos/${id}.json`) as HolderRollup);
  const cases = sources.map(caseSummary);
  return {
    real, stats, sources, files, people,
    index: buildExplorer(real, files, people, cases),
    contracts: buildContracts(real, files, stats.feeds.recentTrackedContracts, sources.map((f, i) => ({ summary: cases[i]!, contracts: f.contracts.supplier }))),
  };
}

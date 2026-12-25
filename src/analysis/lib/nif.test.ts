/**
 * Personal tax numbers over the whole snapshot: what the pages write of every
 * entity, buyer and holder. A failure says where and how many, never which.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buyerEntities, buyerPairs, buyerShares } from "./buyer.ts";
import { buyersChart, buyerTable, contractTable, discountChart, procedureChart, suppliedTotal, yearsChart, type EntityActivity, type EntityContract } from "./entity.ts";
import { groupViews, recentRows, shareGroups } from "./home.ts";
import { isPersonalNif, publicNif } from "./nif.ts";
import { holderTables, overlapEntities, overlapViews } from "./overlap.ts";
import type { BuyerRollup, HolderRollup, SearchIndex, SiteStats } from "./publication.ts";
import { parseSearchIndex, suggest } from "./search-suggestions.ts";

const ROLLUPS = join(import.meta.dir, "../../../datasets/rollups");
const read = (path: string) => JSON.parse(readFileSync(join(ROLLUPS, path), "utf8"));
const all = <T>(folder: string): T[] => readdirSync(join(ROLLUPS, folder)).map((f) => read(`${folder}/${f}`));

type Activity = EntityActivity & Record<"supplierTop" | "buyerTop" | "competitorTop", EntityContract[]>;
interface Entity { nif: string; canonicalName: string | null; declaredNames: string[]; activity: Activity }

test("only an organisation's own number is shown", () => {
  expect(["501082522", "600037100", "103783792", "299999990", "000000000", "50108252", "", null, undefined].map(publicNif))
    .toEqual(["501082522", "600037100", null, null, null, null, null, null, null]);
});

test("personal numbers: 1 to 4, 70, 74, 75 and 8; of the others, those from 5 to 9 may be shown", () => {
  for (const start of ["1", "2", "3", "4", "70", "74", "75", "80", "81", "87", "89"]) {
    const nif = start.padEnd(9, "0");
    expect([start, isPersonalNif(nif), publicNif(nif)]).toEqual([start, true, null]);
  }
  for (const start of ["5", "6", "71", "72", "77", "79", "90", "91", "98", "99"]) {
    const nif = start.padEnd(9, "0");
    expect([start, isPersonalNif(nif), publicNif(nif)]).toEqual([start, false, nif]);
  }
  // Nobody's number, and not one to show.
  for (const filler of ["000000000", "081000000"]) expect([isPersonalNif(filler), publicNif(filler)]).toEqual([false, null]);
  for (const other of [null, undefined, "", "ES12345678", "50108252", "5010825220", " 501082522"]) expect(publicNif(other)).toBeNull();
});

describe("personal numbers in the snapshot", () => {
  const entities = all<Entity>("empresas");
  const buyers = all<BuyerRollup>("adjudicantes");
  const holders = all<HolderRollup>("politicos");
  const index = read("search-index.json") as SearchIndex;
  const stats = read("stats.json") as SiteStats;
  const axis = stats.corpus.contractYears;
  const until = stats.corpus.lastContractDate;
  const stamp = { sources: ["BASE" as const], date: "2026-12-16" };
  const pages = { entity: new Set(index.e.map(([nif]) => nif)), holder: new Set(index.p.map(([id]) => id)) };
  const buyerPages = new Set(index.b.map(([nif]) => nif));

  const parties = entities.flatMap(({ nif, activity: a }) =>
    [nif, ...[...a.supplierTop, ...a.buyerTop, ...a.competitorTop].map((c) => c.otherPartyNif), ...a.topBuyers.map((b) => b.nif)]);
  const personal = new Set(parties.filter((nif) => nif && isPersonalNif(nif)));

  /** How many times a personal number is written. Page addresses are not text. */
  const leaks = (made: unknown) =>
    (JSON.stringify(made, (key, value) => (key === "hrefs" || key === "href" ? undefined : value)).match(/(?<!\d)\d{9}(?!\d)/g) ?? []).filter((n) => personal.has(n)).length;

  test("the snapshot has the cases this looks for", () => {
    const starting = (start: string) => index.e.filter(([nif]) => nif.startsWith(start)).length;
    expect(["70", "74", "75", "80", "87"].map(starting)).toEqual([0, 2, 0, 1, 1]);
    const rows = entities.flatMap(({ activity: a }) => [...a.supplierTop, ...a.buyerTop, ...a.competitorTop]).filter((c) => c.otherPartyNif && isPersonalNif(c.otherPartyNif));
    expect(rows).toHaveLength(5);
    expect(leaks([...personal])).toBe(personal.size);
  });

  test("entity pages: subject, charts, files and every other party", () => {
    const written = entities.map(({ nif, canonicalName, declaredNames, activity: a }) => {
      const subject = { nif, name: canonicalName ?? declaredNames[0] ?? "", stamp, activity: a };
      const charts = suppliedTotal(a).count > 0
        ? [yearsChart(subject, axis, until), procedureChart(subject), buyersChart(subject, buyerPages), discountChart(subject, stats.viz.discountBucketBounds, stats.viz.discountBaseline)]
        : [];
      return leaks([declaredNames, charts, buyerTable(a, buyerPages), contractTable(a.supplierTop, "Adjudicante", buyerPages), contractTable(a.buyerTop, "Fornecedora", buyerPages), contractTable(a.competitorTop, "Adjudicante", buyerPages)]);
    });
    expect(written.filter(Boolean).length).toBe(0);
  });

  test("buyer pages: bars, tables and pairs", () => {
    const written = buyers.map(({ tracked }) =>
      leaks([buyerShares(tracked, "valor", pages), buyerShares(tracked, "contratos", pages), buyerEntities(tracked, pages), buyerPairs(tracked, pages)]));
    expect(written.filter(Boolean).length).toBe(0);
  });

  test("holder pages: chart, marks and tables", () => {
    const written = holders.map((h) => {
      const drawn = overlapEntities(h, axis, until);
      // `nif` stays on the entity for its address; what is drawn and listed comes from the rest.
      return leaks([drawn.map(({ nif, ...rest }) => rest), overlapViews(drawn, h.eptUrl, "2026"), holderTables(h, axis)]);
    });
    expect(written.filter(Boolean).length).toBe(0);
  });

  test("home page and search box; no such number finds anything", () => {
    expect(leaks([groupViews(shareGroups(stats.viz.tierAPairs), stats.viz.tierAPairs), recentRows(stats.feeds.recentTrackedContracts)])).toBe(0);
    const suggestions = parseSearchIndex(index, index.generatedAt.slice(0, 10));
    expect(leaks(suggestions.entries.map(({ name, detail, nif }) => [name, detail, nif]))).toBe(0);
    expect([...personal].filter((n) => suggest(suggestions, n!).some((s) => s.kind !== "externa")).length).toBe(0);
  });
});

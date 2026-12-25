/**
 * Personal tax numbers over the whole snapshot: what the pages write of every
 * entity, buyer and holder. A failure says where and how many, never which.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buyerEntities, buyerPairs, buyerShares, shareMeasures } from "./buyer.ts";
import { buyersChart, buyerTable, contractTable, discountChart, hasAmounts, procedureChart, procedureTypes, suppliedTotal, yearsChart, yearTable, type EntityActivity, type EntityContract } from "./entity.ts";
import { groupViews, recentRows, shareGroups } from "./home.ts";
import { AMOUNT_NOT_SHOWN, amountOf, isPersonalNif, publicNif } from "./nif.ts";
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

test("an amount beside a personal number is not shown; one that is not known stays unknown", () => {
  expect(["740000002", "100000000", "501082522", "000000000", null, undefined].map((nif) => amountOf(nif, 5))).toEqual([AMOUNT_NOT_SHOWN, AMOUNT_NOT_SHOWN, 5, 5, 5, 5]);
  expect(amountOf("740000002", null)).toBeNull();
  expect(amountOf("740000002", 0)).toBe(AMOUNT_NOT_SHOWN);
});

type Company = BuyerRollup["tracked"]["companies"][number];
const byCount = (a: Company, b: Company) => b.contractCount - a.contractCount || a.name.localeCompare(b.name, "pt") || (a.nif < b.nif ? -1 : 1);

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

  /** Every chart and list of a page, as the page asks for them. */
  const pageOf = ({ nif, canonicalName, declaredNames, activity: a }: Entity) => {
    const subject = { nif, name: canonicalName ?? declaredNames[0] ?? "", stamp, activity: a };
    const amounts = hasAmounts(nif);
    return {
      charts: suppliedTotal(a).count > 0
        ? [yearsChart(subject, axis, until), procedureChart(subject), buyersChart(subject, buyerPages), discountChart(subject, stats.viz.discountBucketBounds, stats.viz.discountBaseline)]
        : [],
      others: [buyerTable(a, buyerPages, amounts), yearTable(a, amounts), procedureTypes(a.byProcedureType, amounts)],
      contracts: [contractTable(a.supplierTop, "Adjudicante", buyerPages, amounts), contractTable(a.buyerTop, "Fornecedora", buyerPages, amounts), contractTable(a.competitorTop, "Adjudicante", buyerPages, amounts)],
    };
  };

  test("entity pages: subject, charts, files and every other party", () => {
    const written = entities.map((e) => leaks([e.declaredNames, pageOf(e)]));
    expect(written.filter(Boolean).length).toBe(0);
  });

  test("no published row has a personal number, and an entity with one has no amount", () => {
    const own = entities.filter((e) => isPersonalNif(e.nif));
    expect([own.length, own.filter((e) => e.activity.perYear.length > 0).length]).toEqual([301, 1]);
    const priced = own.map(pageOf).filter((page) => /€|\beuros?\b|_eur\b|"eur"|valor/i.test(JSON.stringify(page)));
    expect(priced.length).toBe(0);

    // The rows of the other pages, found again by the number of the contract.
    let rows = 0;
    const amounts = new Set<unknown>();
    let place = 0;
    for (const e of entities.filter((each) => !isPersonalNif(each.nif))) {
      const { contracts } = pageOf(e);
      [e.activity.supplierTop, e.activity.buyerTop, e.activity.competitorTop].forEach((list, i) => {
        const hidden = new Set(list.filter((c) => c.otherPartyNif && isPersonalNif(c.otherPartyNif)).map((c) => String(c.id)));
        const { columns, rows: made } = contracts[i]!;
        made.forEach((row, at) => {
          if (!hidden.has(String(row.cells.id))) return;
          rows++;
          for (const { key } of columns.filter((c) => c.type === "eur")) if (row.cells[key] !== null) amounts.add(row.cells[key]);
          if (at < made.length - hidden.size) place++;
        });
      });
    }
    expect([rows, [...amounts], place]).toEqual([5, [AMOUNT_NOT_SHOWN], 0]);

    const beside = buyers.flatMap(({ tracked }) => buyerEntities(tracked, pages).filter((_, i) => isPersonalNif([...tracked.companies].sort(byCount)[i]!.nif)));
    expect(beside.map((r) => r.cells.valor_eur)).toEqual([AMOUNT_NOT_SHOWN]);
    expect(recentRows(stats.feeds.recentTrackedContracts.map((c) => ({ ...c, valueEUR: 5, companyNif: "740000002" }))).every((r) => r.cells.preco === AMOUNT_NOT_SHOWN)).toBe(true);
  });

  test("buyer pages: bars, tables and pairs", () => {
    const written = buyers.map(({ tracked }) =>
      leaks([shareMeasures(tracked).map((measure) => buyerShares(tracked, measure, pages)), buyerEntities(tracked, pages), buyerPairs(tracked, pages)]));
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

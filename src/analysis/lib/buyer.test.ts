import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import index from "../../../datasets/rollups/search-index.json";
import { buyerEntities, buyerPairs, buyerShares, buyerYears, linkFilters, pairScopes, shareMeasures, type Pages } from "./buyer.ts";
import { AMOUNT_NOT_SHOWN, isPersonalNif, publicNif } from "./nif.ts";
import type { BuyerRollup } from "./publication.ts";

const DIR = join(import.meta.dir, "../../../datasets/rollups/adjudicantes");
const buyers = readdirSync(DIR).map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8")) as BuyerRollup);
const tracked = (nif: string) => buyers.find((b) => b.nif === nif)!.tracked;
const pages: Pages = { entity: new Set(index.e.map((r) => String(r[0]))), holder: new Set(index.p.map((r) => Number(r[0]))) };
const MEASURES = ["valor", "contratos"] as const;
const cents = (n: number) => Math.round(n * 100);
const sum = (all: readonly number[]) => all.reduce((n, v) => n + v, 0);

type Tracked = BuyerRollup["tracked"];
const made = (companies: [nif: string, name: string, count: number, value: number, tier?: "A" | "B" | "C"][], over: Partial<Tracked> = {}): Tracked => ({
  contractCount: sum(companies.map((c) => c[2])),
  totalValueEUR: sum(companies.map((c) => cents(c[3]))) / 100,
  perYear: [],
  companies: companies.map(([nif, name, contractCount, totalValueEUR, tier = "A"]) => ({ nif, name, contractCount, totalValueEUR, tier })),
  holders: [],
  ...over,
});

describe("buyer: every published buyer", () => {
  test("the entities close the tracked total, in count and in cents", () => {
    expect(buyers).toHaveLength(index.b.length);
    const open = buyers.filter(({ tracked: t }) =>
      sum(t.companies.map((c) => c.contractCount)) !== t.contractCount ||
      sum(t.companies.map((c) => cents(c.totalValueEUR))) !== cents(t.totalValueEUR));
    expect(open.map((b) => b.nif)).toEqual([]);
  });

  test("dated and undated contracts close it too", () => {
    const without: string[] = [];
    let some = 0;
    for (const { nif, tracked: t } of buyers) {
      const { series, dated, undated } = buyerYears(t);
      expect([nif, dated.count + undated.count, cents(dated.valueEUR) + cents(undated.valueEUR)]).toEqual([nif, t.contractCount, cents(t.totalValueEUR)]);
      expect(series.map((y) => [y.year, y.count, y.valueEUR])).toEqual(t.perYear);
      if (undated.count > 0) some++;
      if (dated.count === 0) without.push(nif);
    }
    expect(some).toBe(266);
    expect(without.sort()).toEqual(["500867666", "500881049", "507310209", "511047380", "600059081", "600081540"]);
  });

  test("the same five entities in both measures, whatever the order of the file, and rows that close the total", () => {
    let ties = 0;
    let counted = 0;
    for (const { nif, tracked: t } of buyers) {
      const wanted = [...t.companies]
        .sort((a, b) => b.contractCount - a.contractCount || a.name.localeCompare(b.name, "pt") || (a.nif < b.nif ? -1 : 1));
      if (wanted.length > 5 && wanted[4]!.contractCount === wanted[5]!.contractCount) ties++;
      const keys = [...wanted.slice(0, 5).map((c, i) => publicNif(c.nif) ?? `linha-${i + 1}`), ...(wanted.length > 5 ? ["outros"] : [])];
      expect([nif, buyerEntities(t, pages).map((r) => r.cells.nif)]).toEqual([nif, wanted.map((c) => publicNif(c.nif))]);
      // Only beside a personal number is there no value to draw.
      const measures = shareMeasures(t);
      expect([nif, measures]).toEqual([nif, t.companies.some((c) => isPersonalNif(c.nif)) ? ["contratos"] : [...MEASURES]]);
      if (measures.length === 1) counted++;
      for (const measure of measures) {
        for (const companies of [t.companies, [...t.companies].reverse()]) {
          const { rows } = buyerShares({ ...t, companies }, measure, pages);
          expect([nif, measure, rows.map((r) => r.key)]).toEqual([nif, measure, keys]);
          expect([nif, cents(sum(rows.map((r) => r.value)))]).toEqual([nif, cents(measure === "valor" ? t.totalValueEUR : t.contractCount)]);
          for (const row of rows) expect([nif, row.key, row.share !== null]).toEqual([nif, row.key, row.value > 0]);
        }
      }
    }
    expect([ties, counted]).toEqual([549, 1]);
  }, 60_000);

  test("one row per pair, holders counted once, and only links to pages that exist", () => {
    for (const { nif, tracked: t } of buyers) {
      const pairs = buyerPairs(t, pages);
      const given = t.holders.flatMap((h) => h.holders.map((p) => `${p.holderId}|${publicNif(h.nif)}`));
      expect([nif, pairs.map((p) => `${p.cells.holderId}|${p.cells.nif}`).sort()]).toEqual([nif, [...new Set(given)].sort()]);
      const [all, ...each] = pairScopes(pairs);
      expect([nif, all!.holders, all!.pairs]).toEqual([nif, new Set(given.map((g) => g.split("|")[0])).size, pairs.length]);
      expect([nif, sum(each.map((s) => s.pairs))]).toEqual([nif, pairs.length]);
      for (const { cells, hrefs } of pairs) {
        expect(pages.holder.has(Number(hrefs!.holder!.split("/")[2]))).toBe(true);
        if (cells.nif) expect(pages.entity.has(hrefs!.entity!.split("/")[2]!)).toBe(true);
        else expect(hrefs!.entity).toBeUndefined();
      }
      expect(JSON.stringify(pairs)).not.toMatch(/€|EUR"|totalValue|contractCount/);
    }
  }, 60_000);
});

describe("buyer: years", () => {
  test("500051062: 4 contracts and 4 866,49 € are outside the years", () => {
    const { dated, undated } = buyerYears(tracked("500051062"));
    expect([dated.count, undated]).toEqual([471, { count: 4, valueEUR: 4866.49 }]);
  });

  test("a year with a net of zero or less is named, a year without contracts is not", () => {
    expect(buyerYears(tracked("501157280")).withoutBar).toEqual([2015]);
    expect(buyerYears(tracked("501442600")).withoutBar).toEqual([]);
  });

  test("refuses years that do not fit in the total", () => {
    const one = (perYear: Tracked["perYear"]) => () => buyerYears(made([["500000001", "A", 1, 5]], { perYear }));
    expect(one([[2024, 1, 5]])).not.toThrow();
    expect(one([[2024, 2, 5]])).toThrow("não cabem");
    expect(one([[2024, 1, 4]])).toThrow("não cabem");
  });
});

describe("buyer: entities", () => {
  const shares = (nif: string, measure: (typeof MEASURES)[number] = "contratos") => buyerShares(tracked(nif), measure, pages);

  test("500734623: a remainder of one is singular in the row and in the legend", () => {
    const { rows, legend } = shares("500734623");
    expect(rows.at(-1)!.cells.entidade).toBe("Outra entidade declarada");
    expect(legend.map((l) => l.label)).toContain("a restante");
    expect(shares("500051070").rows.at(-1)!.cells.entidade).toBe("Outras 156 entidades declaradas");
    expect(shares("500051070").legend.map((l) => l.label)).toContain("restantes, em conjunto");
    expect(shares("500867666").rows).toHaveLength(3);
  });

  test("500636834: an entity at zero keeps its row and figure, without a share", () => {
    const zero = shares("500636834", "valor").rows.filter((r) => r.value <= 0);
    expect(zero.length).toBeGreaterThan(0);
    expect(zero.every((r) => r.share === null && r.cells.valor_eur === r.value)).toBe(true);
  });

  test("a sole trader's number is in no row, key or address", () => {
    const t = made([["200000004", "Ana Lopes", 3, 10], ["500000001", "B", 1, 5]], { holders: [{ nif: "200000004", holders: [{ holderId: 7, name: "Rui" }] }] });
    const all = { entity: new Set(["200000004", "500000001"]), holder: new Set([7]) };
    const said = JSON.stringify([buyerShares(t, "contratos", all).rows, buyerEntities(t, all), buyerPairs(t, all)]);
    expect(said).toContain("Ana Lopes");
    expect(said).not.toContain("200000004");
    expect(said).toContain("/empresas/500000001/");
  });

  test("beside a personal number there is no amount, and the chart of parts only counts", () => {
    const t = made([["740000004", "Herança Lopes", 3, 10], ["500000001", "B", 1, 5]]);
    expect(buyerEntities(t, pages).map((r) => r.cells.valor_eur)).toEqual([AMOUNT_NOT_SHOWN, 5]);
    expect(shareMeasures(t)).toEqual(["contratos"]);
    expect(() => buyerShares(t, "valor", pages)).toThrow("número pessoal");
    expect(shareMeasures(made([["500000001", "B", 1, 5]]))).toEqual(["valor", "contratos"]);
  });

  test("no link to a page that does not exist", () => {
    const t = made([["500000001", "B", 1, 5]], { holders: [{ nif: "500000001", holders: [{ holderId: 7, name: "Rui" }] }] });
    const none = { entity: new Set<string>(), holder: new Set<number>() };
    expect(JSON.stringify([buyerShares(t, "valor", none).rows, buyerEntities(t, none), buyerPairs(t, none)])).not.toContain("/500000001/");
    expect(buyerPairs(t, none)[0]!.hrefs).toEqual({});
  });
});

describe("buyer: pairs", () => {
  const rui = { holderId: 7, name: "Rui" };
  const t = made([["500000001", "A", 1, 1, "B"], ["500000002", "B", 1, 1, "B"], ["500000003", "C", 1, 1, "C"]], {
    holders: [{ nif: "500000001", holders: [rui, rui] }, { nif: "500000002", holders: [rui] }, { nif: "500000003", holders: [rui, { holderId: 8, name: "Rui" }] }],
  });

  test("a holder of several entities counts once, each pair once, by class of the entity", () => {
    expect(pairScopes(buyerPairs(t, pages))).toEqual([
      { link: "", holders: 2, pairs: 4 },
      { link: "Participação social", holders: 0, pairs: 0 },
      { link: "Gestão", holders: 1, pairs: 2 },
      { link: "Atividade", holders: 2, pairs: 2 },
      { link: "Não classificada", holders: 0, pairs: 0 },
    ]);
  });

  test("filters: the three classes always, the unclassified only when there are any", () => {
    const row = (link: string) => ({ cells: { link } });
    expect(linkFilters([row("Gestão")]).map((f) => [f.code, f.count])).toEqual([["A", 0], ["B", 1], ["C", 0]]);
    expect(linkFilters([row("Não classificada")]).at(-1)).toEqual({ code: "N", label: "Não classificada", count: 1 });
  });
});

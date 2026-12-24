import { describe, expect, test } from "bun:test";
import published from "../../../datasets/rollups/stats.json";
import index from "../../../datasets/rollups/search-index.json";
import { chartProblem, type ChartProps } from "./explorer.ts";
import { groupLabel, groupViews, identifierLines, monthRows, recentRows, searchExamples, shareGroups } from "./home.ts";
import type { SearchIndex, SharePair } from "./publication.ts";
import { parseSearchIndex, suggest } from "./search-suggestions.ts";

const { viz, feeds, corpus, generatedAt } = published;
const pairs = viz.tierAPairs as SharePair[];
const pair = (holderId: number, companyNif: string, companyName = `E${companyNif}`): SharePair =>
  ({ holderId, politicoName: `T${holderId}`, companyNif, companyName });

describe("home: months", () => {
  test("a missing month is a zero, across years, and money never enters the rows", () => {
    const rows = monthRows([["2025-11", 3, 99.5], ["2026-02", 1, 10]], "2026-02-28");
    expect(rows.map((r) => [r.key, r.value, r.partial])).toEqual([
      ["2025-11", 3, false], ["2025-12", 0, false], ["2026-01", 0, false], ["2026-02", 1, false],
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/99\.5|EUR/);
  });

  test.each([["2024-02-28", true], ["2024-02-29", false], ["2024-03-01", false]])("February 2024 with data until %s: incomplete %p", (until, partial) => {
    expect(monthRows([["2024-02", 1]], until)[0]!.partial).toBe(partial);
  });

  test("bad input is refused, not drawn", () => {
    for (const row of [["2024-13", 1], ["2024", 1], ["2024-01", -1], ["2024-01", 1.5], ["2024-01", NaN]] as [string, number][]) {
      expect(() => monthRows([row], "2024-12-31")).toThrow("meses");
    }
    expect(() => monthRows([["2024-01", 1], ["2024-01", 2]], "2024-12-31")).toThrow("repetido");
    expect(() => monthRows([["2024-01", 1]], "2024")).toThrow("data dos dados");
    expect(monthRows([], "2024-12-31")).toEqual([]);
  });

  test("published months: one row each, only the last incomplete, elections as a note on their month", () => {
    const rows = monthRows(viz.monthlyTracked as [string, number, number][], corpus.lastContractDate);
    expect(rows.map((r) => [r.key, r.value])).toEqual(viz.monthlyTracked.map(([month, count]) => [month, count] as any));
    expect(rows.filter((r) => r.partial).map((r) => r.key)).toEqual([corpus.lastContractDate.slice(0, 7)]);
    expect(rows.filter((r) => r.election).map((r) => `${r.key} ${r.cells.eleicoes}`)).toEqual([
      "2013-09 autárquicas", "2015-10 legislativas", "2017-10 autárquicas", "2019-10 legislativas", "2021-09 autárquicas",
      "2022-01 legislativas", "2024-03 legislativas", "2025-05 legislativas", "2025-10 autárquicas",
    ]);
  });
});

describe("home: groups", () => {
  test("a chain through shared holders and entities is one group; two names are not a group", () => {
    const chain = [pair(1, "500000001"), pair(1, "500000002"), pair(2, "500000002"), pair(2, "500000003"), pair(9, "500000009")];
    const groups = shareGroups(chain);
    expect(groups.map((g) => [g.entities.length, g.holders.length, g.pairs.length])).toEqual([[3, 2, 4]]);
    expect(groupLabel(groups[0]!)).toBe("3 entidades, 2 titulares");
    expect(groupLabel(shareGroups([pair(1, "500000001"), pair(2, "500000001")])[0]!)).toBe("1 entidade, 2 titulares");
  });

  test("a holder and an entity with the same number stay apart", () => {
    expect(shareGroups([pair(500000001, "500000002"), pair(3, "500000001")])).toEqual([]);
  });

  test("larger first, then by name; the order of the input and repeated pairs change nothing", () => {
    const input = [
      pair(1, "500000001", "Zeta"), pair(1, "500000002", "Água"), pair(2, "500000003", "Beta"), pair(2, "500000004", "Casa"),
      pair(3, "500000005", "Zinco"), pair(3, "500000006", "Zona"), pair(3, "500000007", "Zás"),
    ];
    const groups = shareGroups(input);
    expect(groups.map((g) => g.entities[0]!.name)).toEqual(["Zás", "Água", "Beta"]);
    expect(shareGroups([...input].reverse())).toEqual(groups);
    expect(shareGroups([...input, input[0]!])).toEqual(groups);
  });

  test("published groups: every pair that shares a name, once, in parts that the frame accepts", () => {
    const groups = shareGroups(pairs);
    const times = (key: "holderId" | "companyNif", p: SharePair) => pairs.filter((q) => q[key] === p[key]).length;
    const shared = pairs.filter((p) => times("holderId", p) > 1 || times("companyNif", p) > 1);
    const keys = (some: readonly SharePair[]) => some.map((p) => `${p.holderId} ${p.companyNif}`).sort();
    expect(shared.length).toBeGreaterThan(0);
    expect(keys(groups.flatMap((g) => g.pairs))).toEqual(keys(shared));
    const sizes = groups.map((g) => g.entities.length + g.holders.length);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    expect(shareGroups([...pairs].reverse())).toEqual(groups);

    const views = groupViews(groups, pairs);
    const rows = (n: number) => groups.slice(0, n).reduce((sum, g) => sum + g.pairs.length, 0);
    const total = groups.length;
    expect(views.map((v) => [v.portion, v.extent, v.rows.length])).toEqual([
      ["2", `2 de ${total} grupos`, rows(2)], ["6", `6 de ${total} grupos`, rows(6)], ["todos", `${total} grupos`, shared.length],
    ]);
    for (const v of views) expect(v.sentence).toContain(`${pairs.length} pares titular–entidade. ${pairs.length - shared.length} são pares isolados`);
    const chart: ChartProps = {
      id: "grupos", title: "Grupos", extent: "todos", subject: "Titulares", unit: "um par", file: "inicio", scope: "person",
      stamp: { sources: ["EpT"], date: generatedAt.slice(0, 10) }, views,
    };
    expect(chartProblem(chart)).toBeNull();
  });

  test("few groups: no parts to ask for, and the singular", () => {
    const one = [pair(1, "500000001"), pair(1, "500000002"), pair(2, "500000003")];
    const views = groupViews(shareGroups(one), one);
    expect(views.map((v) => [v.portion, v.extent])).toEqual([[undefined, "1 grupo"]]);
    expect(views[0]!.sentence).toContain("1 par isolado, de um titular e uma entidade, não está desenhado");
  });

  test("a sole trader's number is not in the rows", () => {
    const some = [pair(1, "200000001"), pair(1, "500000002")];
    expect(groupViews(shareGroups(some), some)[0]!.rows.map((r) => r.cells.nif)).toEqual([null, "500000002"]);
  });
});

describe("home: contracts and cover", () => {
  test("recent contracts: every one, linked to Portal BASE, holders only as a number", () => {
    const rows = recentRows(feeds.recentTrackedContracts);
    expect(rows).toHaveLength(feeds.recentTrackedContracts.length);
    rows.forEach((row, i) => {
      const c = feeds.recentTrackedContracts[i]!;
      expect(row.hrefs!.contrato).toBe(`https://www.base.gov.pt/Base4/pt/detalhe/?type=contratos&id=${c.contractId}`);
      expect([row.cells.titulares, row.cells.preco]).toEqual([c.holderCount, c.valueEUR]);
    });
    expect(JSON.stringify(rows)).not.toContain("/politicos/");
  });

  const real = index as unknown as SearchIndex;

  test("the identifiers are published ones of organisations and contracts", () => {
    const lines = identifierLines(feeds.recentTrackedContracts, real, 24, 36);
    const ids = lines.flatMap((line) => line.split(/\s+/));
    const contracts = new Set(feeds.recentTrackedContracts.map((c) => String(c.contractId)));
    const nifs = new Set([...real.e, ...real.b].map(([nif]) => nif));
    expect(ids).toHaveLength(24 * 36);
    expect(ids.filter((id) => !contracts.has(id) && !(nifs.has(id) && /^[56]/.test(id)))).toEqual([]);
    expect(identifierLines(feeds.recentTrackedContracts, real, 24, 36)).toEqual(lines);
  });

  test("numbers of people, estates and fillers are left out", () => {
    const e = ["123456789", "745284418", "808577068", "000000000", "500000001"].map((nif) => [nif, "x", 0, 1, null] as SearchIndex["e"][number]);
    expect(new Set(identifierLines([], { e, b: [] }, 2, 4).join(" ").split(/\s+/))).toEqual(new Set(["500000001"]));
  });

  test("each example has an answer in the published index", () => {
    const examples = searchExamples(feeds.recentTrackedContracts, real);
    expect(examples).toHaveLength(3);
    const parsed = parseSearchIndex(index, generatedAt.slice(0, 10));
    for (const { query } of examples) expect(suggest(parsed, query).length).toBeGreaterThan(0);
    expect(suggest(parsed, examples[0]!.query)[0]!.name).toBe(examples[0]!.query);
  });
});

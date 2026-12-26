import { describe, expect, test } from "bun:test";
import { eptHolderUrl } from "./base-links.ts";
import { caseSummary } from "./case-summary.ts";
import { isPersonalNif } from "./nif.ts";
import { hasCurrencyMarker, rowProblem } from "./person-guard.ts";
import type { SearchIndex } from "./publication.ts";
import { publishedFiles } from "./published-files.ts";
import { buildContracts, buildExplorer, checkContracts, checkExplorer, type EntityFile } from "./search-files.ts";
import { checkSearchIndex, fold, OtherDayError } from "./search-suggestions.ts";

const DAY = "2026-12-16";
const index: SearchIndex = {
  v: 2, generatedAt: `${DAY}T16:24:49.903Z`,
  p: [[7, "Ana Porto", "Vogal", null, 1, "A", 1], [9, "Rui Lima", null, null, 0, null, 0]],
  e: [["501000001", "Porto Editora", 5, 1, "A"], ["740000002", "Herança Lima", 0, 1, "C"]],
  b: [["600000001", "Município do Porto", 5, 1]],
  a: [[8, 7]],
};
const entity = (nif: string, declaredNames: string[], supplierTop: EntityFile["activity"]["supplierTop"] = [], perYear: [number, number][] = []): EntityFile =>
  ({ nif, declaredNames, activity: { supplierTop, perYear: perYear.map(([year, count]) => ({ year, supplier: { count } })) } });
const entities = [
  entity("501000001", ["PORTO  EDITORA", "Pôrto Editora", "Bertrand"], [{ id: 30, date: "2026-01-02", otherPartyName: "Escola A" }, { id: 20, otherPartyName: "Escola B" }], [[2024, 0], [2026, 2]]),
  entity("740000002", ["Herança Lima"], [{ id: 30, date: "2026-01-02", otherPartyName: "Escola A" }]),
];
const holder = (holderId: number, mostRecentDeclarationId: number | null, ...declarations: number[]) =>
  ({ holderId, mostRecentDeclarationId, companies: [{ links: declarations.map((declarationId) => ({ declarationId })) }] });
const holders = [holder(7, 50, 50, 40, 40), holder(9, 40)];
const recent = [{ contractId: 31, date: "2026-02-01", companyNif: "501000001", companyName: "Porto Editora", holderCount: 1, buyerName: "Escola C" }];
const summary = { findingId: "caso-1", title: "Um caso", holderName: "Ana Porto", entityNif: "501000009", entityName: "Bertrand", extractedDate: "2026-05-03" };
const cited = [{ summary, contracts: [
  { contractId: 20, signingDate: "2020-01-01T00:00:00.000Z", buyerName: "Outro nome" },
  { contractId: 10, signingDate: "2019-03-04T00:00:00.000Z", buyerName: "Escola B" },
  { contractId: 10, signingDate: "2019-03-04T00:00:00.000Z", buyerName: "Escola B" },
] }];

const explorer = () => buildExplorer(index, entities, holders, [summary as never]);
const contracts = () => buildContracts(index, entities, recent, cited);
/** The rows with their names and dates written out. */
const told = ({ c, names, dates }: ReturnType<typeof contracts>) =>
  c.map(([id, date, at, buyer, ...suppliers]) => [id, date, dates[at], buyer === null ? null : names[buyer], suppliers.map((s) => names[s])]);

describe("search files: build", () => {
  test("the index keeps every field and gains the explorer", () => {
    const { explorer: added, ...rest } = explorer();
    expect(rest).toEqual(index);
    expect(added).toEqual({
      entities: [{ nif: "501000001", aliases: ["Bertrand"], byYear: [[2026, 2]] }, { nif: null, aliases: [], byYear: [] }],
      cases: [{ id: "caso-1", title: "Um caso", holder: "Ana Porto", entity: "Bertrand", generatedAt: "2026-05-03" }],
      declarations: [{ id: 40, holderId: 7 }, { id: 40, holderId: 9 }, { id: 50, holderId: 7 }],
    });
  });

  test("an entity with a personal number has no value and no place by value; the explorer follows the order", () => {
    const priced: SearchIndex = { ...index, e: [["740000002", "Herança Lima", 9, 1, "C"], index.e[0]!, ["600000003", "Zero", 0, 1, "C"]] };
    const made = buildExplorer(priced, [entities[1]!, entities[0]!, entity("600000003", [])], holders, []);
    expect(made.e).toEqual([index.e[0]!, ["600000003", "Zero", 0, 1, "C"], ["740000002", "Herança Lima", 0, 1, "C"]]);
    expect(made.explorer.entities.map((e) => e.nif)).toEqual(["501000001", "600000003", null]);
    expect(checkExplorer(made)).toBe(made);
  });

  test("one row per contract: listed data first, every supplier, the day of the case only for what is just cited", () => {
    expect(told(contracts())).toEqual([
      [10, "2019-03-04", "2026-05-03", "Escola B", ["Bertrand"]],
      [20, null, DAY, "Escola B", ["Porto Editora", "Bertrand"]],
      [30, "2026-01-02", DAY, "Escola A", ["Porto Editora", "Herança Lima"]],
      [31, "2026-02-01", DAY, "Escola C", ["Porto Editora"]],
    ]);
    expect(contracts().generatedAt).toBe(index.generatedAt);
  });

  test("two suppliers of one name are told once", () => {
    const twins: SearchIndex = { ...index, e: index.e.map(([nif, , ...rest]) => [nif, "Porto Editora", ...rest]) };
    const made = buildContracts(twins, entities, recent, []);
    expect(told(made).find(([id]) => id === 30)![4]).toEqual(["Porto Editora"]);
    expect(checkContracts(made, DAY)).toBe(made);
  });

  test("of two cases that cite a contract, the newest extraction is told, with both suppliers", () => {
    const old = { summary: { ...summary, entityNif: "501000008", entityName: "Antiga", extractedDate: "2025-01-01" }, contracts: [{ contractId: 10, signingDate: null, buyerName: "Escola Z" }] };
    for (const order of [[old, ...cited], [...cited, old]]) {
      expect(told(buildContracts(index, entities, recent, order))[0]).toEqual([10, "2019-03-04", "2026-05-03", "Escola B", ["Bertrand", "Antiga"]]);
    }
  });

  test("a missing collection stops the build", () => {
    expect(() => buildExplorer(index, [], holders, [])).toThrow("entidades");
    expect(() => buildExplorer(index, entities, [], [])).toThrow("titulares");
    expect(() => buildExplorer(index, entities.slice(1), holders, [])).toThrow("mesmas linhas");
    expect(() => buildExplorer(index, [...entities].reverse(), holders, [])).toThrow("mesma ordem");
    expect(() => buildExplorer(index, entities, [holder(7, null), holder(9, null)], [])).toThrow("declarações");
    expect(() => buildContracts(index, [], recent, [])).toThrow("entidades");
    expect(() => buildContracts(index, entities, undefined as never, [])).toThrow("contratos recentes");
  });
});

describe("search files: check", () => {
  const change = (over: object) => checkExplorer({ ...explorer(), explorer: { ...explorer().explorer, ...over } } as SearchIndex);
  const [first, second] = explorer().explorer.entities;
  const one = explorer().explorer.cases[0]!;

  test("what was built passes, also with fields this version does not know", () => {
    expect(checkExplorer(JSON.parse(JSON.stringify(explorer())))).toEqual(explorer());
    change({ more: 1, cases: [{ ...one, more: 1 }] });
    expect(checkContracts(JSON.parse(JSON.stringify(contracts())), DAY)).toEqual(contracts());
    checkContracts({ ...contracts(), more: 1 }, DAY);
  });

  test.each([
    ["no explorer", index as object],
    ["a list instead of the explorer", { ...index, explorer: [] }],
  ])("index with %s is refused", (_, raw) => {
    expect(() => checkExplorer(raw as SearchIndex)).toThrow("sem os dados da pesquisa");
  });

  test.each<[string, object]>([
    ["entities missing", { entities: undefined }],
    ["an entity missing", { entities: [first] }],
    ["entities in another order", { entities: [second, first] }],
    ["a personal number", { entities: [first, { ...second, nif: "740000002" }] }],
    ["an alias that is not text", { entities: [{ ...first, aliases: [5] }, second] }],
    ["a year in text", { entities: [{ ...first, byYear: [["2026", 2]] }, second] }],
    ["a negative count", { entities: [{ ...first, byYear: [[2026, -2]] }, second] }],
    ["a short year", { entities: [{ ...first, byYear: [[2026]] }, second] }],
    ["cases missing", { cases: null }],
    ["a case address that is not one", { cases: [{ ...one, id: "../x" }] }],
    ["a case without a title", { cases: [{ ...one, title: null }] }],
    ["a case without a day", { cases: [{ ...one, generatedAt: "2026" }] }],
    ["declarations missing", { declarations: {} }],
    ["a negative declaration", { declarations: [{ id: -4, holderId: 7 }] }],
    ["a declaration of nobody", { declarations: [{ id: 4, holderId: 77 }] }],
    ["the same case twice", { cases: [one, { ...one, title: "Outro título" }] }],
    ["a declaration twice under one holder", { declarations: [{ id: 40, holderId: 7 }, { id: 40, holderId: 9 }, { id: 40, holderId: 7 }] }],
    ["the same year twice", { entities: [{ ...first, byYear: [[2026, 2], [2025, 1], [2026, 2]] }, second] }],
    ["no declarations", { declarations: [] }],
    ["an amount in the title of a case", { cases: [{ ...one, title: "Um caso de 5 euros" }] }],
    ["an amount in the address of a case", { cases: [{ ...one, id: "caso-de-5-euros" }] }],
    ["an amount beside the holder of a case", { cases: [{ ...one, holder: "Ana Porto · 5 €" }] }],
    ["an amount beside the entity of a case", { cases: [{ ...one, entity: "Bertrand, 5 EUR" }] }],
    ["the same alias twice", { entities: [{ ...first, aliases: ["Bertrand", "Bertrand"] }, second] }],
  ])("explorer with %s is refused", (_, over) => {
    expect(() => change(over)).toThrow("sem os dados da pesquisa");
  });

  test("there may be no published case, and an organisation may have «Euro» in its name", () => {
    expect(change({ cases: [] }).explorer.cases).toEqual([]);
    change({ entities: [{ ...first, aliases: ["Euro Livros"] }, second] });
    const made = contracts();
    checkContracts({ ...made, names: made.names.map((name) => `Euro ${name}`) }, DAY);
  });

  test("an amount beside a personal number is refused", () => {
    const e: SearchIndex["e"] = [index.e[0]!, ["740000002", "Herança Lima", 7, 1, "C"]];
    expect(() => checkExplorer({ ...explorer(), e } as SearchIndex)).toThrow("sem os dados da pesquisa");
  });

  test.each(["5 €", "100 EUR", "5 euros"])("an amount in a name beside a personal number is refused, in that of an organisation it stays: %s", (amount) => {
    const named = (at: number, over: object) => {
      const made = explorer();
      const e = made.e.map((row, i) => (i === at && "name" in over ? [row[0], over.name, ...row.slice(2)] : row));
      const entities = made.explorer.entities.map((row, i) => (i === at && "aliases" in over ? { ...row, ...over } : row));
      return () => checkExplorer({ ...made, e, explorer: { ...made.explorer, entities } } as unknown as SearchIndex);
    };
    const at = explorer().e.findIndex(([nif]) => isPersonalNif(nif));
    for (const over of [{ name: `Herança ${amount}` }, { aliases: [`Herança ${amount}`] }]) {
      expect(named(at, over)).toThrow("sem os dados da pesquisa");
      expect(named(1 - at, over)).not.toThrow();
    }
  });

  test("a declaration under two holders is two rows", () => {
    expect(change({ declarations: [{ id: 40, holderId: 7 }, { id: 40, holderId: 9 }] }).explorer.declarations).toHaveLength(2);
  });

  test.each<[string, Partial<SearchIndex>]>([
    ["a holder twice", { p: [...index.p, index.p[0]!] }],
    ["an entity twice", { e: [...index.e, index.e[0]!] }],
    ["a buyer twice", { b: [...index.b, index.b[0]!] }],
    ["the same number leading to two holders", { a: [[8, 7], [8, 9]] }],
    ["a number that leads to nobody", { a: [[8, 77]] }],
    ["a repeated number with a row of its own", { a: [[9, 7]] }],
  ])("index with %s is refused", (_, over) => {
    expect(checkSearchIndex(index, DAY)).toBe(index);
    expect(() => checkSearchIndex({ ...index, ...over }, DAY)).toThrow("índice inválido");
  });

  const file = contracts();
  const row = file.c[0]!;
  test.each<[string, unknown]>([
    ["nothing", null], ["a list", []], ["another version", { ...file, v: 2 }], ["no time", { ...file, generatedAt: undefined }], ["a bad time", { ...file, generatedAt: "ontem" }],
    ["no names", { ...file, names: undefined }], ["a name that is not text", { ...file, names: [...file.names.slice(1), 5] }],
    ["no dates", { ...file, dates: "x" }], ["a bad date in the list", { ...file, dates: ["2026-13-01"] }],
    ["no rows", { ...file, c: undefined }], ["an empty list", { ...file, c: [] }],
    ["a short row", { ...file, c: [row.slice(0, 4)] }], ["a row that is not one", { ...file, c: [{}] }],
    ["a number in text", { ...file, c: [["10", ...row.slice(1)]] }], ["a negative number", { ...file, c: [[-10, ...row.slice(1)]] }],
    ["the same contract twice", { ...file, c: [row, row] }],
    ["a day that does not exist", { ...file, c: [[10, "2026-02-30", ...row.slice(2)]] }], ["a year alone", { ...file, c: [[10, "2026", ...row.slice(2)]] }],
    ["a data date out of the list", { ...file, c: [[10, null, 9, ...row.slice(3)]] }], ["a buyer out of the list", { ...file, c: [[10, null, 0, 99, 0]] }],
    ["a negative supplier", { ...file, c: [[10, null, 0, 0, -1]] }],
    ["the same supplier twice", { ...file, c: [[10, null, 0, 0, 1, 1]] }], ["the same name twice", { ...file, names: [...file.names, file.names[0]] }],
    ["the same data date twice", { ...file, dates: [...file.dates, file.dates[0]] }],
  ])("contracts with %s are refused", (_, raw) => {
    expect(() => checkContracts(raw, DAY)).toThrow("contratos inválidos");
  });

  test("a file from another day is told apart from a broken one", () => {
    expect(() => checkContracts(contracts(), "2026-12-15")).toThrow(OtherDayError);
    expect(() => checkSearchIndex(explorer(), "2026-12-15")).toThrow(OtherDayError);
  });
});

describe("search files: the published snapshot", () => {
  const { real, stats, sources, files, people, index: built, contracts: listed } = publishedFiles();
  const day = real.generatedAt.slice(0, 10);

  test("every existing field is as published, and the browser accepts both files", () => {
    const { explorer: _, e, ...rest } = built;
    const { e: before, ...others } = real;
    expect(rest).toEqual(others);
    // One entity with a personal number had a value. It has none now, nor a place among those that do.
    const priced = before.flatMap(([nif, , value], at) => (isPersonalNif(nif) && value !== 0 ? [at] : []));
    expect(priced).toHaveLength(1);
    const [nif, name, , ...counts] = before[priced[0]!]!;
    const without = (all: SearchIndex["e"]) => all.filter((row) => row[0] !== nif);
    expect(JSON.stringify(without(e)) === JSON.stringify(without(before))).toBe(true);
    const now = e.findIndex((row) => row[0] === nif);
    expect(JSON.stringify(e[now]) === JSON.stringify([nif, name, 0, ...counts])).toBe(true);
    expect([e[now - 1]![2], e[now - 1]![0] < nif, nif < e[now + 1]![0]]).toEqual([0, true, true]);
    expect(e.filter((row) => isPersonalNif(row[0]) && row[2] !== 0).length).toBe(0);
    expect(built.explorer.entities[now]!.byYear.length).toBe(1);
    expect(checkExplorer(checkSearchIndex(built, day))).toBe(built);
    expect(checkContracts(listed, day)).toBe(listed);
  });

  test("no name, office or case of the snapshot is refused, row by row", () => {
    const refused = (rows: [keys: Parameters<typeof rowProblem>[0], cells: object][]) => rows.filter(([keys, cells]) => rowProblem(keys, { cells }) !== null);
    expect(built.p).toHaveLength(8286);
    expect(refused(built.p.map(([id, holder, office]) => [["holder", "holderId", "office"], { holder, holderId: String(id), office }]))).toEqual([]);
    expect(refused(built.explorer.cases.map((c) => [["case", "holder", "entity"], { case: c.title, holder: c.holder, entity: c.entity }]))).toEqual([]);
    // One bad row anywhere is enough, the last one included.
    const last = built.p.length - 1;
    for (const at of [1, 2]) expect(() => checkSearchIndex({ ...built, p: built.p.map((row, i) => (i === last ? row.map((cell, j) => (j === at ? "Vogal · 5 euros" : cell)) : row)) }, day)).toThrow("índice inválido");
  });

  test("a repeated record or year in the snapshot is refused, and the whole one keeps its sums", () => {
    const at = built.e.findIndex(([nif]) => nif === "500697370");
    const { byYear } = built.explorer.entities[at]!;
    expect(byYear.reduce((n, [, count]) => n + count, 0)).toBe(7476);
    const again = (over: Partial<typeof built.explorer>) => () => checkExplorer({ ...built, explorer: { ...built.explorer, ...over } } as SearchIndex);
    const { entities: own, cases, declarations } = built.explorer;
    expect(again({})).not.toThrow();
    expect(again({ entities: own.map((row, i) => (i === at ? { ...row, byYear: [...byYear, byYear[0]!] } : row)) })).toThrow("sem os dados da pesquisa");
    expect(again({ cases: [...cases, cases[0]!] })).toThrow("sem os dados da pesquisa");
    expect(again({ declarations: [...declarations, declarations[0]!] })).toThrow("sem os dados da pesquisa");
    expect(declarations.filter((d) => d.id === 12834).map((d) => d.holderId)).toEqual([10480, 11726]);
  });

  test("declarations: 10 563 numbers, 20 of them under two holders, each with its row", () => {
    const { declarations } = built.explorer;
    const filed = new Map<number, typeof declarations>();
    for (const d of declarations) filed.set(d.id, [...(filed.get(d.id) ?? []), d]);
    expect([filed.size, declarations.length, [...filed.values()].filter((d) => d.length === 2).length]).toEqual([10563, 10583, 20]);
    const name = new Map(real.p.map(([id, own]) => [id, own]));
    expect([...filed].filter(([, d]) => new Set(d.map((r) => name.get(r.holderId))).size > 1).map(([id]) => id)).toEqual([12834, 12962]);
    expect([...filed].filter(([id, d]) => name.has(id) && d.every((r) => r.holderId !== id))).toHaveLength(5706);
    for (const { holderId, eptUrl } of people) expect(eptUrl).toBe(eptHolderUrl(holderId));
  });

  test("contracts: the union, once each, with its dates and every supplier", () => {
    const names = new Map(real.e.map(([nif, own]) => [nif, own]));
    const wanted = new Map<number, Set<string>>();
    const add = (id: number, nif: string) => wanted.set(id, (wanted.get(id) ?? new Set()).add(nif));
    files.forEach((f) => f.activity.supplierTop.forEach((c) => add(c.id, f.nif)));
    stats.feeds.recentTrackedContracts.forEach((c) => add(c.contractId, c.companyNif));
    const current = new Set(wanted.keys());
    const citedNames = new Map(sources.flatMap((f) => f.contracts.supplier.filter((c) => !current.has(c.contractId)).map((c) => [c.contractId, caseSummary(f).entityName])));
    for (const f of sources) for (const c of f.contracts.supplier) add(c.contractId, f.company.nif);
    expect(listed.c.map(([id, , , , ...suppliers]) => [id, suppliers.map((s) => listed.names[s]).sort()]))
      .toEqual([...wanted].sort(([a], [b]) => a - b).map(([id, suppliers]) => [id, citedNames.has(id) ? [citedNames.get(id)] : [...suppliers].map((nif) => names.get(nif)).sort()]));
    const count = (check: (row: (typeof listed.c)[number]) => boolean) => listed.c.filter(check).length;
    expect([listed.c.length, count((c) => c[1] === null), count((c) => c.length > 5), count((c) => c[2] > 0)]).toEqual([37667, 542, 167, 81]);
    const asWritten = new Map(files.flatMap((f) => f.activity.supplierTop.map((c) => [c.id, c.otherPartyName])));
    expect(count(([id, , , buyer]) => asWritten.has(id) && asWritten.get(id) !== listed.names[buyer!])).toBe(0);
  });

  test("aliases never repeat the name, and no figure of money or personal number is added", () => {
    const { entities: added } = built.explorer;
    expect(added.filter((a, i) => a.aliases.some((alias) => fold(alias) === fold(built.e[i]![1])))).toEqual([]);
    expect(added.filter((a) => a.nif === null)).toHaveLength(real.e.filter(([nif]) => isPersonalNif(nif) || !/^[5-9]/.test(nif)).length);
    const personal = new Set(real.e.map(([nif]) => nif).filter(isPersonalNif));
    const text = JSON.stringify([built.explorer, listed]);
    expect((text.match(/(?<!\d)\d{9}(?!\d)/g) ?? []).filter((n) => personal.has(n)).length).toBe(0);
    const keys = [...new Set([...text.matchAll(/"(\w+)":/g)].map((m) => m[1]))].sort();
    expect(keys).toEqual(["aliases", "byYear", "c", "cases", "dates", "declarations", "entities", "entity", "generatedAt", "holder", "holderId", "id", "names", "nif", "title", "v"]);
    expect(built.explorer.cases.filter((c) => hasCurrencyMarker(c.title))).toEqual([]);
  });
});

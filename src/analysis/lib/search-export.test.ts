import { describe, expect, test } from "bun:test";
import { datasetProblem, exportFile, fieldsOf, recordsOf, type Dataset } from "./export.ts";
import { AMOUNT_NOT_SHOWN, isPersonalNif } from "./nif.ts";
import type { Stamp } from "./person-guard.ts";
import { publishedFiles } from "./published-files.ts";
import { listDataset, listedContracts, searchDataset } from "./search-export.ts";
import { EMPTY_CATALOG, PAGE_SIZE, readQuery, search, TYPES, withContracts, withIndex } from "./search-results.ts";

const { index, contracts } = publishedFiles();
const catalog = withContracts(withIndex(EMPTY_CATALOG, index), contracts);
const day = index.generatedAt.slice(0, 10);
const stamp: Stamp = { sources: ["EpT", "BASE"], date: day, until: "2026-12-05" };
const years = [2012, 2026] as const;
const asked = (query: string) => search(catalog, readQuery(new URLSearchParams(query)));
const found = (query: string): Dataset => searchDataset(asked(query), years, stamp);
const keys = (d: Dataset) => fieldsOf(d).map((f) => f.key);

describe("export: search and lists of the published files", () => {
  test.each([
    ["tipo=k", 37_667], ["tipo=e&lig=B&ord=valor&page=2", 2_670], ["q=porto", 3_183], ["tipo=d&q=12834", 2], ["q=zzzzqqqq", 0],
  ])("%s has the whole selection: %i rows, and passes the guard", (query, rows) => {
    const d = found(query);
    expect([d.rows.length, datasetProblem(d)]).toEqual([rows, null]);
    expect(d.rows.length).toBe(asked(query).total);
  });

  test("a page of the search opens the file with the first page, in the order of the pages", () => {
    const names = (query: string) => found(query).rows.map((r) => r.cells.entidade);
    const all = names("tipo=e&lig=B&ord=valor&page=2");
    expect(all).toEqual(names("tipo=e&lig=B&ord=valor"));
    expect(all.slice(PAGE_SIZE, 2 * PAGE_SIZE)).toEqual(asked("tipo=e&lig=B&ord=valor&page=2").hits.e.map((h) => h.record.name));
    const values = recordsOf(found("tipo=e&lig=B&ord=valor")).map((r) => r.valor_eur);
    expect(values.findIndex((v) => v === null)).toBe(922);
    expect(values.slice(922).every((v) => v === null)).toBe(true);
  });

  test("contracts: those without a date and those with several suppliers", () => {
    const rows = recordsOf(found("tipo=k"));
    expect([rows.filter((r) => r.data === null).length, rows.filter((r) => String(r.fornecedoras).includes(" · ")).length]).toEqual([542, 167]);
    expect(recordsOf(listedContracts(contracts, years, stamp))).toEqual(rows);
  });

  test("results of every type have four fields, and say why", () => {
    const d = found("q=porto");
    expect(keys(d)).toEqual(["tipo", "identificador", "nome", "porque"]);
    expect(d.coverage).toContain("Com um tipo escolhido");
    expect(exportFile(d, "csv").text).not.toMatch(/€|valor/);
    expect(new Set(d.rows.map((r) => r.cells.tipo)).size).toBeGreaterThan(3);
    const why = recordsOf(d).filter((r) => !/porto/i.test(String(r.nome).normalize("NFD")));
    expect(why.length).toBeGreaterThan(0);
    expect(why.every((r) => /porto/i.test(String(r.porque).normalize("NFD")))).toBe(true);
    expect(recordsOf(found("")).filter((r) => r.porque !== null).length).toBe(0);
  });

  test.each(["", "q=porto", "ord=nome", "ord=lig", "q=porto&ord=lig"])("the order said of every type is that of each one: «%s»", (query) => {
    const all = asked(query);
    const said = found(query).order;
    const withRows = TYPES.filter((type) => all.hits[type].length > 0);
    expect(withRows.length).toBeGreaterThan(3);
    for (const type of withRows) {
      const own = `${query}&tipo=${type}`;
      expect(said).toContain(found(own).order);
      expect(all.selection.filter((h) => h.record.type === type).map((h) => h.record)).toEqual(asked(own).selection.map((h) => h.record));
    }
  });

  test("types with the same order share a sentence, and those without rows are not named", () => {
    expect(found("q=porto&ord=lig&lig=A").order).toBe("Por tipo. Em cada um: N.º de ligações, do maior para o menor, depois por nome");
    expect(found("ord=lig").order).toBe(
      "Por tipo. Titulares, Entidades declaradas e Adjudicantes: N.º de ligações, do maior para o menor, depois por nome. " +
      "Contratos: Mais recentes, na mesma data por nome do adjudicante; sem data de assinatura no fim. Casos e Declarações: Relevância, depois por nome",
    );
    expect(found("q=zzzzqqqq").order).toBe("Por tipo");
  });

  test("lists: whole, with their fields", () => {
    const [p, e, b] = (["titulares", "entidades", "adjudicantes"] as const).map((list) => listDataset(list, index, years, stamp));
    expect([p, e, b].map((d) => [d!.rows.length, datasetProblem(d!)])).toEqual([[8_286, null], [5_746, null], [2_100, null]]);
    expect(keys(p!).some((k) => /valor|eur/.test(k))).toBe(false);
    const rows = recordsOf(e!);
    expect([null, "sem contratos", AMOUNT_NOT_SHOWN].map((note) => rows.filter((r) => r.valor_nota === note).length)).toEqual([1_885, 3_860, 1]);
    expect(rows.every((r) => (r.valor_eur === null) === (r.valor_nota !== null))).toBe(true);
    expect(keys(e!)).toContain("contratos_por_ano");
  });

  test("only the yearly counts of entities say which year they are of", () => {
    const says = (d: Dataset) => d.coverage.includes("ano de registo no Portal BASE");
    expect([found("tipo=e"), found("tipo=e&q=porto"), listDataset("entidades", index, years, stamp)].map(says)).toEqual([true, true, true]);
    expect([found(""), ...TYPES.filter((type) => type !== "e").map((type) => found(`tipo=${type}`)), listDataset("titulares", index, years, stamp), listDataset("adjudicantes", index, years, stamp)].some(says)).toBe(false);
  });

  test("no file has the number of a person", () => {
    const personal = new Set([...index.e, ...index.b].map(([nif]) => nif).filter(isPersonalNif));
    expect(personal.size).toBeGreaterThan(0);
    for (const d of [found(""), found("tipo=e"), found("tipo=b"), listDataset("entidades", index, years, stamp), listDataset("adjudicantes", index, years, stamp)]) {
      const shown = exportFile(d, "json").text.match(/(?<!\d)\d{9}(?!\d)/g) ?? [];
      expect(shown.filter((n) => personal.has(n)).length).toBe(0);
    }
  });
});

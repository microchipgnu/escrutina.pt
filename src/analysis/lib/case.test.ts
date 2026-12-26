import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { caseOverlap, caseTables, citedText } from "./case.ts";
import { caseSummary, citedOffices, OMITTED, type CaseSource, type CitedContract } from "./case-summary.ts";
import { LANE, officeSpans, SPOUSE } from "./overlap.ts";
import { hasCurrencyMarker } from "./person-guard.ts";

const ROOT = join(import.meta.dir, "../../..");
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));

/** Invented from end to end. */
const row = (contractId: number, signingDate: string | null, more: Partial<CitedContract> = {}): CitedContract => ({
  contractId, signingDate, procedureType: "Consulta Prévia", buyerName: "Município de Exemplo", buyerNif: "500000001", object: "Obra", ...more,
});
const invented = (supplier: CitedContract[]): CaseSource => ({
  findingId: "2026-01-exemplo",
  generatedAt: "2026-05-03T15:39:55.090Z",
  politico: { holderId: 1, name: "Ana Exemplo", eptTitularUrl: "https://entidadetransparencia.pt/x", officeHistory: [] },
  company: { nif: "500000009", declaredNames: ["Exemplo, Lda"] },
  declaredLinks: [],
  contracts: { supplier },
  sources: [],
});
const yearsOf = (f: CaseSource, key: "contracts" | "records" = "contracts") =>
  caseOverlap(f, 2012).views![0]!.rows.flatMap(({ cells }) => ("lane" in cells && cells.lane === LANE.contratos ? [[cells.year, cells[key]]] : []));

describe("case: cited rows", () => {
  test("contracts, or records when a number repeats, in agreement", () => {
    const said = (contracts: number, uniqueContracts: number) => citedText({ contracts, uniqueContracts });
    expect([said(145, 145), said(1, 1), said(0, 0)]).toEqual(["145 contratos", "1 contrato", "0 contratos"]);
    expect([said(124, 123), said(2, 1)]).toEqual(["124 registos, 123 contratos distintos", "2 registos, 1 contrato distinto"]);
  });

  test("rows without a year on the axis are said, and still count", () => {
    const f = invented([row(1, "2024-02-01T00:00:00.000Z"), row(2, null), row(3, null), row(4, "2011-12-31T00:00:00.000Z"), row(5, "2026-01-02T00:00:00.000Z")]);
    const { outside, views, entity } = caseOverlap(f, 2012);
    expect(yearsOf(f)).toEqual([["2024", 1], ["2026", 1]]);
    expect(outside).toBe("Fora do eixo: 2 registos sem data de assinatura e 1 registo assinado fora de 2012–2026. Contam no total citado, não nas barras.");
    expect([entity.contracts, views![0]!.filter.endsWith(outside!)]).toEqual([5, true]);
    expect(caseOverlap(invented([row(1, "2024-02-01"), row(2, null)]), 2012).outside).toBe("Fora do eixo: 1 registo sem data de assinatura. Conta no total citado, não nas barras.");
  });

  test("no dated row, no chart", () => {
    const { views, outside } = caseOverlap(invented([row(1, null)]), 2012);
    expect(views).toBeNull();
    expect(outside).toStartWith("Fora do eixo: 1 registo sem data");
  });

  test("the year of the extraction is the last one, and incomplete", () => {
    const f = invented([row(1, "2025-01-01"), row(2, "2026-01-01")]);
    const { axis, entity } = caseOverlap(f, 2012);
    expect([axis, entity.marks.map((m) => m.partial)]).toEqual([[2012, 2026], [false, true]]);
  });
});

describe("case: tables", () => {
  const f = invented([
    row(1, "2025-01-01", { buyerName: "MUNICIPIO EXEMPLO" }), row(2, null), row(2, null), row(3, "2024-01-01"),
    row(4, "2023-01-01", { buyerNif: "123456789", buyerName: "Rui Exemplo", object: "Por 5 €" }),
    row(5, "2023-01-01", { buyerNif: "500000002", buyerName: "Outro", object: "Por 5 \x80" }),
    row(6, "2022-01-01", { buyerNif: "500000002", buyerName: "Outro", object: "Lar \x96 Polo", procedureType: null }),
  ]);
  const tables = caseTables(f, (nif) => nif === "500000001");

  test("one line per cited row; those that share a number are told apart", () => {
    expect(tables.contracts).toHaveLength(7);
    expect(tables.contracts.map(({ cells }) => cells.note ?? null)).toEqual([null, "registo 1 de 2 deste contrato", "registo 2 de 2 deste contrato", null, null, null, null]);
    expect(new Set(tables.contracts.map(({ cells }) => `${cells.contractId}|${cells.note}`)).size).toBe(7);
    expect(tables.repeated).toEqual([{ contractId: 2, times: 2 }]);
    expect(tables.contracts[0]!.hrefs!.contractId).toBe("https://www.base.gov.pt/Base4/pt/detalhe/?type=contratos&id=1");
  });

  test("an amount in a record is left out and marked, also in the old encoding", () => {
    expect(tables.contracts.slice(4).map(({ cells }) => cells.object)).toEqual([OMITTED, OMITTED, "Lar – Polo"]);
    expect(tables.omitted).toBe(true);
  });

  test("a buyer is one line by NIF, under its usual name; a person's number is not shown", () => {
    expect(tables.buyers.map(({ cells, hrefs }) => [cells.buyer, cells.buyerNif, cells.records, cells.contracts, hrefs!.buyer])).toEqual([
      ["Município de Exemplo", "500000001", 4, 3, "/adjudicantes/500000001/"],
      ["Outro", "500000002", 2, 2, undefined],
      ["Rui Exemplo", null, 1, 1, undefined],
    ] as never);
  });

  test("without repeated numbers there are no records to tell apart", () => {
    const { contractColumns, buyerColumns } = caseTables(invented([row(1, null)]), () => false);
    expect([...contractColumns, ...buyerColumns].map((c) => c.key).filter((key) => key === "note" || key === "records")).toEqual([]);
  });
});

describe("case: published", () => {
  test.each([
    ["2026-04-celia-marques-odraude", 7073, "contracts", 145, 145, 36],
    ["2026-04-rodrigues-pinheiro-territorio-xxi", 4960, "records", 124, 123, 59],
  ] as const)("%s: chart and tables add up to the cited rows", (id, holder, key, records, contracts, buyers) => {
    const f = read(`findings/${id}.json`) as CaseSource;
    const { views, outside } = caseOverlap(f, 2012);
    const sum = (values: readonly unknown[]) => values.reduce<number>((n, v) => n + Number(v ?? 0), 0);
    expect(sum(yearsOf(f, key).map(([, n]) => n))).toBe(records);
    expect(outside).toBeNull();
    // A case counts by signing date: the words of a titular's page are not its own.
    expect(JSON.stringify(views)).not.toContain("ano de registo");
    expect(views![0]!.sentence).toBe(
      "Cargos do titular, ligações que declarou a esta entidade e contratos públicos da entidade como fornecedora, no mesmo eixo de tempo. " +
      `Só entra o que está na extração citada: ${citedText({ contracts: records, uniqueContracts: contracts })}. Nenhum contrato é do titular.`,
    );
    expect(views![0]!.columns.map((c) => c.key)).toContain(key);
    const tables = caseTables(f, () => true);
    expect([tables.contracts.length, tables.buyers.length, sum(tables.buyers.map((b) => b.cells.contracts)), tables.omitted]).toEqual([records, buyers, contracts, false]);
    expect(tables.buyers).toHaveLength(caseSummary(f).buyers);
    expect(hasCurrencyMarker(JSON.stringify([views, tables]))).toBe(false);
    // The cited offices give the same spans as the titular's page.
    expect(officeSpans(citedOffices(f))).toEqual(officeSpans(read(`datasets/rollups/politicos/${holder}.json`).offices));
  });

  test("what was declared as the spouse's is said to be so", () => {
    const { entity } = caseOverlap(read("findings/2026-04-rodrigues-pinheiro-territorio-xxi.json"), 2012);
    const links = entity.marks.filter((m) => m.lane === "ligacao");
    expect(links.map((m) => [m.declarationId, m.detail!.includes(SPOUSE)])).toEqual([[689, true], [691, true], [2742, true], [3056, false], [4368, false], [6653, false], [6655, false]]);
  });
});

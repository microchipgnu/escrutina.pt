import { describe, expect, test } from "bun:test";
import { AMOUNT_NOT_SHOWN, isPersonalNif } from "./nif.ts";
import { assertDataTable, type DataTableProps } from "./person-guard.ts";
import { publishedFiles } from "./published-files.ts";
import { EMPTY_CATALOG, readQuery, search, TYPES, withContracts, withIndex } from "./search-results.ts";
import { resultTable } from "./search-tables.ts";

const { index, contracts, stats } = publishedFiles();
const catalog = withContracts(withIndex(EMPTY_CATALOG, index), contracts);
const find = (address: string) => search(catalog, readQuery(new URLSearchParams(address)));
const table = (type: (typeof TYPES)[number], address: string) => resultTable(type, find(address).hits[type], stats.corpus.contractYears);

describe("search tables", () => {
  // Under every type the hits are not cut into pages: the whole snapshot.
  const all = TYPES.map((type) => [type, table(type, "")] as const);

  test("every row of the snapshot passes the guard of its table", () => {
    for (const [type, { absent: _, notes, ...props }] of all) {
      expect([type, props.rows.length, notes.length]).toEqual([type, find("").counts[type]!, props.rows.length]);
      assertDataTable({ ...props, id: type, caption: "Resultados", empty: "Nada", stamp: { sources: ["EpT"], date: "2026-12-16" } } as DataTableProps);
    }
  });

  test("only entities have an amount, and only with contracts", () => {
    for (const [type, { columns }] of all) expect([type, columns.some((c) => "type" in c && c.type === "eur")]).toEqual([type, type === "e"]);
    const rows = Object.fromEntries(all).e!.rows as { cells: Record<string, unknown> }[];
    expect(rows.every(({ cells }) => (cells.valor_eur === null) === (cells.contratos === 0) && (cells.por_ano === null) === (cells.contratos === 0))).toBe(true);
    expect(table("e", "").absent).toEqual({ valor_eur: "sem contratos" });
    expect(table("e", "q=511025971").rows[0]!.cells).toMatchObject({ contratos: 1, valor_eur: 0 });
  });

  test("beside a personal number the amount is not shown, and does not order the row", () => {
    const { hits: { e: hits } } = find("");
    const rows = Object.fromEntries(all).e!.rows as { cells: Record<string, unknown> }[];
    const own = hits.flatMap((h, i) => (isPersonalNif(String(h.record.id)) && rows[i]!.cells.contratos !== 0 ? [rows[i]!.cells.valor_eur] : []));
    expect(own).toEqual([AMOUNT_NOT_SHOWN]);
    // By value it is after every amount, 0 € included, among those without one, by name.
    const ordered = Array.from({ length: 58 }, (_, i) => find(`tipo=e&ord=valor&page=${i + 1}`).hits.e).flat().map((h) => h.record as unknown as { id: string; place: number; contracts: number });
    const at = ordered.findIndex((r) => isPersonalNif(r.id) && r.contracts > 0);
    expect([ordered.length, ordered.findIndex((r) => r.id === "511025971") < at, ordered[at - 1]!.contracts, ordered[at - 1]!.place < ordered[at]!.place, ordered[at]!.place < ordered[at + 1]!.place]).toEqual([5746, true, 0, true, true]);
  });

  test("no cell has a personal number", () => {
    for (const [type, { rows }] of all) {
      const numbers = rows.flatMap(({ cells }) => Object.values(cells)).filter((v) => typeof v === "string" && /^\d{9}$/.test(v) && isPersonalNif(v));
      expect([type, numbers.length]).toEqual([type, 0]);
    }
  });

  test("a contract says every supplier, and that it has no date", () => {
    const two = contracts.c.find((c) => c.length > 5)!;
    const { rows } = table("k", `q=BASE ${two[0]}`);
    expect(rows[0]!.cells).toMatchObject({ fornecedoras: two.slice(4).map((at) => contracts.names[at as number]).join(" · ") });
    const undated = contracts.c.find((c) => c[1] === null)!;
    const { rows: [row], absent } = table("k", `q=BASE ${undated[0]}`);
    expect([(row!.cells as Record<string, unknown>).data, absent.data]).toEqual([null, "sem data de assinatura"]);
  });

  test("a declaration opens at the source and names its holder", () => {
    const { rows, notes } = table("d", "q=5204");
    expect(rows.map((r) => r.hrefs)).toEqual([{ declarationId: "https://entidadetransparencia.pt/titularidades/holder-5708/declaracoes", holder: "/politicos/5708/" }]);
    expect(notes).toEqual(["5204 é o n.º da declaração na EpT"]);
  });
});

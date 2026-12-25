/** One reading of a file for everyone who asks: what comes from a forgotten one is not used. */
import { afterEach, describe, expect, test } from "bun:test";
import { suggest } from "../../src/analysis/lib/search-suggestions";
import { reader } from "../src/scripts/reader";
import { drawTable } from "../src/scripts/results-table";
import { searchIndex } from "../src/scripts/search-data";

const DAY = "2026-12-16";
const realFetch = globalThis.fetch;
/** Each request waits here for its answer. */
let requests: ((body: unknown, status?: number) => void)[] = [];
const hold = () => {
  requests = [];
  globalThis.fetch = (() => new Promise((done) => requests.push((body, status = 200) => done(new Response(JSON.stringify(body), { status }))))) as unknown as typeof fetch;
};
afterEach(() => void (globalThis.fetch = realFetch));

const file = () => {
  hold();
  return reader("/x.json", (raw) => {
    if (raw === "bad") throw new Error("inválido");
    return raw as string;
  });
};

describe("search data: reader", () => {
  test("one request serves everyone until it is forgotten, and a failure is asked again", async () => {
    const source = file();
    const both = [source.read(DAY), source.read(DAY)];
    requests[0]!("bad");
    for (const read of both) await expect(read).rejects.toThrow("inválido");
    const again = source.read(DAY);
    requests[1]!("good");
    expect([await again, await source.read(DAY), requests.length]).toEqual(["good", "good", 2]);
    source.forget();
    void source.read(DAY);
    expect(requests).toHaveLength(3);
  });

  test.each([["good", "old", 200], ["refused", "bad", 200], ["failed", "", 503]])("a forgotten reading that ends late, %s, gives way to the newer one", async (_, body, status) => {
    const source = file();
    const first = source.read(DAY);
    source.forget();
    const second = source.read(DAY);
    requests[1]!("new");
    expect(await second).toBe("new");
    requests[0]!(body, status);
    expect([await first, await source.read(DAY), requests.length]).toEqual(["new", "new", 2]);
  });

  test("a forgotten reading with no newer one is not used", async () => {
    const source = file();
    const first = source.read(DAY);
    source.forget();
    requests[0]!("old");
    await expect(first).rejects.toThrow("abandonada");
  });

  test("whoever listens is told, with the reading already gone", async () => {
    const source = file();
    void source.read(DAY);
    let told = 0;
    source.onForget(() => {
      told++;
      void source.read(DAY);
    });
    source.forget();
    expect([told, requests.length]).toEqual([1, 2]);
  });
});

describe("search data: index", () => {
  const index = (office: string, over: object = {}) => ({
    v: 2, generatedAt: `${DAY}T16:24:49.903Z`, p: [[7, "Ana Porto", office, null, 1, "A", 1]], e: [["501000001", "Editora", 5, 1, "A"]], b: [["600000001", "Município", 5, 1]], a: [], ...over,
  });
  const explorer = { entities: [{ nif: "501000001", aliases: [], byYear: [[2026, 1]] }], cases: [], declarations: [{ id: 4, holderId: 7 }] };
  const detail = async () => suggest((await searchIndex.read(DAY)).suggestions(), "ana")[0]!.detail;

  test("the suggestions live and die with their reading", async () => {
    hold();
    searchIndex.forget();
    const before = detail();
    requests[0]!(index("Cargo antigo"));
    expect(await before).toStartWith("Cargo antigo");
    const { suggestions, whole } = await searchIndex.read(DAY);
    expect([suggestions() === suggestions(), whole]).toEqual([true, null]);
    searchIndex.forget();
    const after = detail();
    requests[1]!(index("Vogal", { explorer }));
    expect(await after).toStartWith("Vogal");
    expect((await searchIndex.read(DAY)).whole!.explorer.declarations).toHaveLength(1);
    expect(requests).toHaveLength(2);
    searchIndex.forget();
  });

  test("a bad case is refused before the box or the page has anything of the file", async () => {
    hold();
    const read = searchIndex.read(DAY);
    requests[0]!(index("Vogal", { explorer: { ...explorer, cases: [{ id: "caso", title: "5 euros", holder: "Ana", entity: "Editora", generatedAt: DAY }] } }));
    await expect(read).rejects.toThrow("sem os dados da pesquisa");
  });
});

test("results table: the guard refuses a row before any of it is drawn", () => {
  const table = { scope: "person", columns: [{ key: "office", kind: "office", label: "Cargo" }], rows: [{ cells: { office: "Cargo · 5 euros" } }], absent: {}, notes: [null] };
  // There is no document here: a table that was drawn first would fail in another way.
  expect(() => drawTable(table as never, { labelledBy: "x", caption: "Titulares", stamp: { sources: ["EpT"], date: DAY } })).toThrow("DataTable recusado (marca de moeda)");
});

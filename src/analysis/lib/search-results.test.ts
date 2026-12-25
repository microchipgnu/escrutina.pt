import { describe, expect, test } from "bun:test";
import { isPersonalNif } from "./nif.ts";
import { hasCurrencyMarker } from "./person-guard.ts";
import type { ContractsFile, ExplorerIndex } from "./search-files.ts";
import {
  addressOf, asksForContracts, EMPTY_CATALOG, hrefOf, LINK_CODES, NO_BUYER, ordersOf, PAGE_SIZE, readQuery, readTerms, search, TYPES, withContracts, withIndex,
  type Catalog, type Results, type Type,
} from "./search-results.ts";
import { publishedFiles } from "./published-files.ts";

const index: ExplorerIndex = {
  v: 2, generatedAt: "2026-12-16T16:24:49.903Z",
  p: [
    [7, "Ana Porto", "Vogal", null, 3, "A", 1], [20, "Zé Lima", null, null, 9, "A", 0], [9, "Zé Lima", "Vogal", null, 2, "B", 2], [5204, "Rui Sá", null, null, 1, "X", 1],
  ],
  e: [["501000001", "Porto Editora, Lda.", 5, 1, "A"], ["501000002", "Sociedade do Porto", 90, 4, "B"], ["201000003", "Oficina Lima", 0, 1, "C"], ["511025971", "Zero 2000", 0, 1, "C"]],
  b: [["501000001", "Porto Editora", 5, 1], ["600000001", "Município do Porto", 5, 3]],
  a: [[8, 7]],
  explorer: {
    entities: [
      { nif: "501000001", aliases: ["Bertrand e Filhos"], byYear: [[2026, 2]] }, { nif: "501000002", aliases: [], byYear: [] },
      { nif: null, aliases: ["Bertrand"], byYear: [] }, { nif: "511025971", aliases: [], byYear: [[2020, 1]] },
    ],
    cases: [{ id: "caso-1", title: "Um caso", holder: "Ana Porto", entity: "Bertrand", generatedAt: "2026-05-03" }],
    declarations: [{ id: 40, holderId: 7 }, { id: 40, holderId: 9 }, { id: 5204, holderId: 7 }],
  },
};
const listed: ContractsFile = {
  v: 1, generatedAt: index.generatedAt, dates: ["2026-12-16", "2026-05-03"], names: ["Escola A", "Escola B", "Porto Editora", "Lima, Lda."],
  c: [[10, null, 0, 0, 2], [20, "2026-01-02", 1, 1, 2, 3], [30, "2026-01-02", 0, 0, 2], [40, "2026-02-01", 0, null, 3]],
};
const small = withContracts(withIndex(EMPTY_CATALOG, index), listed);
const ask = (address: string, catalog: Catalog = small) => search(catalog, readQuery(new URLSearchParams(address)));
const ids = (results: Results, type: Type) => results.hits[type].map((h) => h.record.id);
const all = (results: Results) => Object.fromEntries(TYPES.map((t) => [t, ids(results, t)]));

describe("search results: address", () => {
  test("a view and its address say the same", () => {
    for (const address of ["", "?q=porto", "?q=a%26b&tipo=e&lig=A,C&com=1&ord=valor&page=3", "?tipo=k", "?tipo=b&ord=lig", "?lig=B"]) {
      expect(addressOf(readQuery(new URLSearchParams(address)))).toBe(`/pesquisa/${address}`);
    }
  });

  test("what does not exist, or does not apply to the type, is the usual", () => {
    for (const bad of ["tipo=x", "lig=Z", "com=2", "ord=preco", "page=0", "page=-1", "page=1.5", "page=x", "page=2", "ord=valor", "tipo=pp", "q=%20%20"]) {
      expect([bad, addressOf(readQuery(new URLSearchParams(bad)))]).toEqual([bad, "/pesquisa/"]);
    }
    for (const type of ["b", "k", "c", "d"]) expect(addressOf(readQuery(new URLSearchParams(`tipo=${type}&lig=A&com=1&ord=valor`)))).toBe(`/pesquisa/?tipo=${type}`);
    expect(addressOf(readQuery(new URLSearchParams("tipo=p&ord=valor")))).toBe("/pesquisa/?tipo=p");
    expect(readQuery(new URLSearchParams("lig=C,Z,A,A&tipo=p")).links).toEqual(["A", "C"]);
    expect(readQuery(new URLSearchParams("tipo=p&page=99999999999999999999")).page).toBe(1);
  });

  test("a long query is cut by whole characters, and every query has an address", () => {
    const usual = readQuery(new URLSearchParams());
    const typed = (q: string) => new URL(addressOf({ ...usual, q }), "http://x").searchParams.get("q");
    expect(typed("a".repeat(250))).toBe("a".repeat(200));
    expect(typed(`${"a".repeat(199)}\u{1F600}b`)).toBe(`${"a".repeat(199)}\u{1F600}`);
    expect(typed("\u{1F600}".repeat(250))).toBe("\u{1F600}".repeat(200));
    expect(typed("porto \ud83d")).toBe("porto");
    expect(typed("\ude00porto")).toBe("porto");
  });

  test("the contracts are asked for where they are shown or counted", () => {
    const asks = (address: string) => asksForContracts(readQuery(new URLSearchParams(address)));
    expect(["", "q=a", "tipo=k", "com=1"].map(asks)).toEqual([true, true, true, true]);
    expect(["tipo=p", "tipo=e", "tipo=b", "tipo=c", "tipo=d", "lig=A"].map(asks)).toEqual(Array(6).fill(false));
  });
});

describe("search results: matching", () => {
  test("every word, in any order, without accents or case, over names and aliases", () => {
    expect(all(ask("q=PÔRTO"))).toEqual({ p: [7], e: ["501000001", "501000002"], b: ["501000001", "600000001"], k: [30, 20, 10], c: ["caso-1"], d: [40, 5204] });
    expect(ids(ask("q=lda editora, porto"), "e")).toEqual(["501000001"]);
    expect(ask("q=porto inexistente").total).toBe(0);
    expect(ask("q=---").total).toBe(0);
    // The words may be spread over the buyer and the suppliers, and not over two aliases.
    expect(ids(ask("q=lima escola"), "k")).toEqual([20]);
    expect(ids(ask("q=bertrand oficina"), "e")).toEqual([]);
  });

  test("an alias that answers is said; a name that answers needs no explanation", () => {
    const { hits } = ask("q=bertrand");
    expect(hits.e.map((h) => [h.record.id, h.why])).toEqual([["201000003", "Também declarada como «Bertrand»"], ["501000001", "Também declarada como «Bertrand e Filhos»"]]);
    expect(ask("q=porto").hits.e.every((h) => h.why === null)).toBe(true);
  });

  test("a number is said for what it is on each record", () => {
    const { hits, outside } = ask("q=5204");
    expect(hits.p.map((h) => [h.record.id, h.why])).toEqual([[5204, "5204 é o n.º de titular na EpT"]]);
    expect(hits.d.map((h) => [h.record.name, h.why])).toEqual([["Ana Porto", "5204 é o n.º da declaração na EpT"]]);
    expect(outside.contract).toEqual({ id: "5204", href: "https://www.base.gov.pt/Base4/pt/detalhe/?type=contratos&id=5204" });
    expect(ask("q=8").hits.p.map((h) => [h.record.id, h.why])).toEqual([[7, "O n.º 8 é outro registo deste titular na EpT"]]);
    expect(ids(ask("q=40"), "d")).toEqual([40, 40]);
    expect(ask("q=40").hits.k.map((h) => h.why)).toEqual(["40 é o n.º do contrato no Portal BASE"]);
    expect(ask("q=501 000 001").hits.b.map((h) => h.why)).toEqual(["501000001 é o NIF"]);
    expect(ask("q=6000").hits.b.map((h) => h.why)).toEqual(["O NIF começa por 6000"]);
    // It may also be part of a name.
    expect(ids(ask("q=2000"), "e")).toEqual(["511025971"]);
  });

  test.each<[string, Type[]]>([
    ["EpT 5204", ["p", "d"]], ["ept n.º 5204", ["p", "d"]], ["titular 5204", ["p"]], ["Titular EpT 5204", ["p"]], ["declaração 5204", ["d"]], ["Declaração EpT n.º 5204", ["d"]],
    ["BASE 5204", ["k"]], ["contrato n.º 5204", ["k"]], ["Contrato BASE: 5 204", ["k"]], ["BASE: n.º 5204", ["k"]], ["BASE-5204", ["k"]], ["contratos 5204", ["k"]], ["NIF 5204", ["e", "b"]], ["nif5204", ["e", "b"]], ["NIPC #5204", ["e", "b"]],
  ])("«%s» is only the number of those", (q, types) => {
    expect(readTerms(q)).toEqual({ blank: false, words: [], digits: "5204", types });
  });

  test("a prefix without a number, or with more text, is text", () => {
    for (const q of ["base", "contrato de obra", "nif 5204 porto", "5204 porto", "contratos", "BASE-", "BASE-5204 porto", "-5204"]) expect([q, readTerms(q).digits]).toEqual([q, null]);
    expect(ask("q=EpT 5204").outside.contract).toBeNull();
    expect(ask("q=BASE 77").outside.contract!.id).toBe("77");
    expect(ask("q=BASE 77").total).toBe(0);
  });

  test("every prefix, with every space and mark before the number, is still read", () => {
    for (const prefix of ["titular", "declaração", "EpT", "NIF", "NIPC", "contrato", "contratos", "portal", "BASE", "Portal BASE", "Contrato: BASE", "Portal-BASE"]) {
      for (const mark of ["", " ", ":", "-", ": ", "- ", " :", " - ", " : "]) {
        for (const sign of ["", "n.º ", "nº", "n ", "#"]) expect([prefix, mark, sign, readTerms(`${prefix}${mark}${sign}5 204`)]).toMatchObject([prefix, mark, sign, { words: [], digits: "5204" }]);
      }
    }
  });

  test("200 characters of repeated prefixes are text, and are read at once", () => {
    const typed = ["titular", "declaração", "ept", "nif", "nipc", "contratos", "portal", "base", "nif ept"].flatMap((some) => ["x", "-"].map((end) => `${some} `.repeat(60).slice(0, 199) + end));
    // In a process of its own, stopped after 4 s. Bun gives up on a stalled pattern after about 1 s, and browsers do not: together the 18 take far longer.
    const code = `import { readTerms } from ${JSON.stringify(new URL("./search-results.ts", import.meta.url).href)}; console.log(${JSON.stringify(typed)}.filter((q) => readTerms(q).digits === null).length);`;
    const { exitCode, stdout } = Bun.spawnSync([process.execPath, "-e", code], { timeout: 4000 });
    expect([typed.every((q) => q.length === 200), exitCode, stdout.toString().trim()]).toEqual([true, 0, "18"]);
  }, 10_000);

  test("a number that is a NIF is not a contract; one that is in no list is offered at its source", () => {
    expect(ask("q=501000001").outside).toEqual({ contract: null, entity: null });
    const { outside } = ask("q=999999990");
    expect([outside.contract!.id, outside.entity!.nif]).toEqual(["999999990", "999999990"]);
    expect(ask("q=000000000").outside.contract).toBeNull();
  });

  test("a NIF that a filter hides is still in the lists, and an index that was not read says nothing of one", () => {
    const nothing = { contract: null, entity: null };
    for (const q of ["501000001", "NIF 501 000 001", "501000002", "600000001"]) {
      for (const rest of ["", "&lig=C", "&lig=C&com=1", "&tipo=e&lig=C", "&tipo=e&com=1", "&tipo=b"]) expect([q, rest, ask(`q=${q}${rest}`).outside]).toEqual([q, rest, nothing]);
      expect([q, ask(`q=${q}&tipo=k`).outside]).toMatchObject([q, { contract: { id: q.replace(/\D/g, "") }, entity: null }]);
    }
    for (const unread of [EMPTY_CATALOG, withContracts(EMPTY_CATALOG, listed)]) {
      for (const q of ["501000001", "600000001", "999999990"]) expect([q, ask(`q=${q}`, unread).outside]).toEqual([q, nothing]);
      // What cannot be a NIF, or is said to be a contract, does not wait for the index.
      expect(ask("q=5204", unread).outside.contract!.id).toBe("5204");
      expect(ask("q=BASE 999999990", unread).outside).toMatchObject({ contract: { id: "999999990" }, entity: null });
    }
    // The control: in no list, whatever the filters.
    for (const rest of ["", "&lig=A", "&tipo=e&com=1"]) expect(ask(`q=999999990${rest}`).outside.entity!.nif).toBe("999999990");
  });

  // In a view that is not of contracts, and without «BASE», the number alone is offered as a contract: never, once the index is read, or always.
  test.each<[what: string, number: string, elsewhere: "never" | "read" | "always", isContract: boolean, isUnlisted: boolean]>([
    ["NIF of a listed entity", "501000002", "never", true, false],
    ["NIF of a listed buyer", "600000001", "never", true, false],
    ["NIF in neither list", "999999990", "read", true, true],
    ["personal number", "201000003", "read", true, false],
    ["number of a holder and of a declaration", "5204", "always", true, false],
    ["contract of the subset", "30", "always", true, false],
    ["contract outside it", "77", "always", true, false],
    ["longest number of a contract", "1234567890", "always", true, false],
    ["zero", "0", "never", false, false],
    ["nine zeros", "000000000", "never", false, false],
    ["too long", "12345678901", "never", false, false],
    ["with a letter", "77a", "never", false, false],
  ])("%s, %s: its links in every view, with every prefix, read or not", (_, number, elsewhere, isContract, isUnlisted) => {
    for (const isRead of [true, false]) {
      for (const catalog of isRead ? [small, withIndex(EMPTY_CATALOG, index)] : [EMPTY_CATALOG, withContracts(EMPTY_CATALOG, listed)]) {
        for (const type of [null, ...TYPES]) {
          for (const prefix of ["", "NIF ", "EpT ", "BASE "]) {
            const { contract, entity } = ask(`q=${prefix}${number}${type ? `&tipo=${type}` : ""}`, catalog).outside;
            const offered = type === "k" || prefix === "BASE " ? isContract : prefix === "" && (elsewhere === "always" || (elsewhere === "read" && isRead));
            const unlisted = isUnlisted && isRead && (prefix === "" || prefix === "NIF ");
            const view = [type, prefix, isRead];
            expect([...view, contract?.href, entity?.nif]).toEqual([...view, offered ? `https://www.base.gov.pt/Base4/pt/detalhe/?type=contratos&id=${number}` : undefined, unlisted ? number : undefined]);
          }
        }
      }
    }
  });

  test("a published case is found by its ID", () => {
    for (const q of ["caso-1", "CASO-1", "caso 1"]) expect([q, ask(`q=${q}`).hits.c.map((h) => [h.record.id, h.rank, h.why])]).toEqual([q, [["caso-1", 0, "É o identificador deste caso"]]]);
    expect(ask("q=caso-2").hits.c).toEqual([]);
  });

  test("a personal number finds nothing and is not looked up", () => {
    for (const q of ["201000003", "NIF 201 000 003", "2010"]) {
      expect([q, ask(`q=${q}`).total]).toEqual([q, 0]);
      expect(ask(`q=${q}`).outside.entity).toBeNull();
    }
    expect(ask("q=oficina").hits.e[0]!.record).toMatchObject({ nif: null, href: "/empresas/201000003/" });
  });
});

describe("search results: filters, order and pages", () => {
  test("a row is chosen by the class it shows", () => {
    // EpT 20 has a class and no entity with contracts: it shows none.
    expect(all(ask("lig=A"))).toEqual({ p: [7], e: ["501000001"], b: [], k: [], c: [], d: [] });
    expect(ids(ask("lig=A,B&tipo=p"), "p")).toEqual([7, 9]);
    expect(ask("lig=A").total).toBe(2);
    expect(ask("lig=A").counts).toEqual({ p: 1, e: 1, b: 2, k: 4, c: 1, d: 3 });
    // An unknown class is in none of the three.
    expect(ask("lig=A,B,C&q=5204&tipo=p").total).toBe(0);
  });

  test("«só com contratos» goes by the number of contracts, not by their value", () => {
    expect(ids(ask("com=1&tipo=e"), "e")).toEqual(["501000001", "511025971"]);
    expect(ids(ask("com=1&tipo=p"), "p")).toEqual([7, 5204, 9]);
  });

  test("orders end in name and number, and only entities go by value", () => {
    expect(ids(ask("tipo=p&ord=nome"), "p")).toEqual([7, 5204, 9, 20]);
    expect(ids(ask("tipo=p&ord=lig"), "p")).toEqual([20, 7, 9, 5204]);
    // A real amount, a contract at 0 €, and then who has no contracts, whatever its number in the index.
    expect(ids(ask("tipo=e&ord=valor"), "e")).toEqual(["501000001", "511025971", "201000003", "501000002"]);
    expect(ids(ask("tipo=b&ord=lig"), "b")).toEqual(["600000001", "501000001"]);
    expect(ids(ask("tipo=d"), "d")).toEqual([40, 5204, 40]);
    // Under every type, declarations have no number of links to go by.
    expect(ids(ask("ord=lig"), "d")).toEqual([40, 5204, 40]);
  });

  test("contracts: newest first, undated last, then by buyer and number", () => {
    expect(ids(ask("tipo=k"), "k")).toEqual([40, 30, 20, 10]);
    expect(ids(ask("tipo=k&ord=nome"), "k")).toEqual([40, 10, 30, 20]);
    expect(ask("tipo=k").hits.k[0]!.record).toMatchObject({ name: NO_BUYER, date: "2026-02-01" });
    expect(ask("tipo=k").hits.k[2]!.record).toMatchObject({ dataDate: "2026-05-03", suppliers: ["Porto Editora", "Lima, Lda."] });
  });

  test("a page past the end is the last one", () => {
    expect(ask("tipo=p&page=9")).toMatchObject({ lastPage: 1, query: { page: 1 }, total: 4 });
    expect(ask("tipo=p&page=9&q=nada")).toMatchObject({ lastPage: 1, query: { page: 1 }, total: 0 });
  });

  test("contracts that were not read are not zero", () => {
    const { counts, total, hits } = ask("q=porto", withIndex(EMPTY_CATALOG, index));
    expect([counts.k, total, hits.k]).toEqual([null, 8, []]);
  });

  test("contracts answer without the index, and the types of the index are not zero", () => {
    const { counts, hits } = ask("tipo=k&q=lima", withContracts(EMPTY_CATALOG, listed));
    expect(counts).toEqual({ p: null, e: null, b: null, k: 2, c: null, d: null });
    expect(hits.k.map((h) => h.record.id)).toEqual([40, 20]);
  });
});

describe("search results: the published snapshot", () => {
  const { index: real, contracts } = publishedFiles();
  const catalog = withContracts(withIndex(EMPTY_CATALOG, real), contracts);
  const { p, e, b, explorer } = real;
  const find = (address: string) => ask(address, catalog);
  const rows: Record<Type, string[]> = {
    p: p.map(([id]) => String(id)), e: e.map(([nif]) => nif), b: b.map(([nif]) => nif), k: contracts.c.map(([id]) => String(id)),
    c: explorer.cases.map((c) => c.id), d: explorer.declarations.map((d) => `${d.id} ${d.holderId}`),
  };
  const keyOf = ({ record }: Results["hits"][Type][number]) => (record.type === "d" ? `${record.id} ${record.holderId}` : String(record.id));

  test("both published cases by their ID; a listed entity that a filter hides is not outside the lists", () => {
    for (const { id } of real.explorer.cases) expect([id, find(`q=${id}`).hits.c.map((h) => h.record.id), find(`q=${id}`).total]).toEqual([id, [id], 1]);
    for (const address of ["q=501082522&tipo=e&lig=A", "q=500002274&com=1", "q=501442600&tipo=p"]) expect([address, find(address).total, find(address).outside]).toEqual([address, 0, { contract: null, entity: null }]);
  });

  test("the pages of every type, in every order, have each row once", () => {
    for (const type of TYPES) {
      for (const order of ordersOf(type)) {
        const first = find(`tipo=${type}&ord=${order}`);
        expect([type, order, first.total, first.lastPage]).toEqual([type, order, rows[type].length, Math.ceil(rows[type].length / PAGE_SIZE)]);
        const joined: string[] = [];
        for (let page = 1; page <= first.lastPage; page++) {
          const { hits } = find(`tipo=${type}&ord=${order}&page=${page}`);
          expect(hits[type].length).toBe(page < first.lastPage ? PAGE_SIZE : first.total - PAGE_SIZE * (first.lastPage - 1));
          joined.push(...hits[type].map(keyOf));
        }
        expect([...joined].sort()).toEqual([...rows[type]].sort());
      }
    }
  }, 180_000);

  // The organisation has one contract, at 0 €: the last amount.
  test.each<[selection: string, rows: number, withAmount: number, hasZero: boolean]>([
    ["", 5746, 1885, true], ["&com=1", 1886, 1885, true], ["&lig=A,B,C", 5746, 1885, true], ["&com=1&lig=A,B,C", 1886, 1885, true], ["&lig=B", 2670, 922, true], ["&q=porto", 108, 62, false],
  ])("by value, «%s»: every amount down to 0 €, then who has none by name and number", (selection, count, withAmount, hasZero) => {
    const joined = (order: string) => {
      const { lastPage } = find(`tipo=e${selection}&ord=${order}`);
      return Array.from({ length: lastPage }, (_, i) => ids(find(`tipo=e${selection}&ord=${order}&page=${i + 1}`), "e") as string[]).flat();
    };
    const names = new Intl.Collator("pt", { numeric: true });
    const own = new Map(e.map(([nif, name, value], i) => [nif, { name, amount: explorer.entities[i]!.byYear.length > 0 && !isPersonalNif(nif) ? value : null }]));
    const ofName = (x: string, y: string) => names.compare(own.get(x)!.name, own.get(y)!.name) || (x < y ? -1 : 1);
    const selected = joined("nome");
    const amounts = selected.filter((nif) => own.get(nif)!.amount !== null).sort((x, y) => own.get(y)!.amount! - own.get(x)!.amount! || ofName(x, y));
    const none = selected.filter((nif) => own.get(nif)!.amount === null).sort(ofName);
    const ordered = joined("valor");
    // By position: a failure does not print a personal number.
    expect([ordered.length, new Set(ordered).size, amounts.length, ordered.indexOf("511025971") + 1]).toEqual([count, count, withAmount, hasZero ? withAmount : 0]);
    expect([...amounts, ...none].findIndex((nif, i) => ordered[i] !== nif)).toBe(-1);
  });

  test("every combination of class and contracts agrees with a count made here", () => {
    const contractsOf = explorer.entities.map(({ byYear }) => byYear.reduce((n, [, c]) => n + c, 0));
    for (let chosen = 0; chosen < 8; chosen++) {
      const links = LINK_CODES.filter((_, i) => chosen & (1 << i));
      for (const com of [0, 1]) {
        const { counts, total } = find(`lig=${links}&com=${com}`);
        const wanted = {
          p: p.filter((r) => (!links.length || (r[6] > 0 && links.includes(r[5] as never))) && (!com || r[6] > 0)).length,
          e: e.filter((r, i) => (!links.length || links.includes(r[4] as never)) && (!com || contractsOf[i]! > 0)).length,
          b: b.length, k: 37667, c: 2, d: 10583,
        };
        expect([links, com, counts]).toEqual([links, com, wanted]);
        const all = Object.values(wanted).reduce((x, y) => x + y, 0);
        expect([links, com, total]).toEqual([links, com, links.length ? wanted.p + wanted.e : all]);
        for (const type of ["p", "e"] as const) expect(find(`tipo=${type}&lig=${links}&com=${com}`).total).toBe(wanted[type]);
      }
    }
    expect(find("tipo=e&com=1").total).toBe(1886);
    expect(find("q=511025971&com=1&tipo=e").total).toBe(1);
  }, 60_000);

  test("porto: by name 4 holders, 99 entities and 76 buyers; 9 more entities by an alias", () => {
    const found = find("q=porto");
    expect([found.counts.p, found.counts.e, found.counts.b]).toEqual([4, 108, 76]);
    expect(found.hits.e.filter((h) => h.why).length).toBe(9);
    expect(found.hits.e.find((h) => h.record.id === "501082522")!.why).toBe("Também declarada como «Católica Porto Business School»");
  });

  test("numbers: aliases of holders, a holder that is also a declaration, homonyms, prefixes", () => {
    for (const [other, kept] of real.a) expect(find(`q=${other}`).hits.p.map((h) => h.record.id)).toEqual([kept]);
    const both = find("q=5204");
    expect([both.hits.p.map((h) => h.record.id), both.hits.d.map((h) => (h.record as { holderId: number }).holderId)]).toEqual([[5204], [5708]]);
    for (const pair of [[4968, 6029], [5011, 6034]]) {
      const name = p.find(([id]) => id === pair[0])![1];
      expect(find(`q=${encodeURIComponent(name)}`).hits.p.map((h) => h.record.id)).toEqual(pair);
    }
    expect(find("q=NIF 501 082 522").hits.e.map((h) => h.record.id)).toEqual(["501082522"]);
    expect(find("q=BASE 9327388").hits.k.map((h) => hrefOf(h.record))).toEqual(["https://www.base.gov.pt/Base4/pt/detalhe/?type=contratos&id=9327388"]);
    expect(find("q=declaração 12834").hits.d).toHaveLength(2);
  });

  test("undated contracts close the list", () => {
    const { lastPage, total } = find("tipo=k");
    const pages = Array.from({ length: 7 }, (_, i) => find(`tipo=k&page=${lastPage - i}`).hits.k).reverse().flat();
    const from = pages.findIndex((h) => (h.record as { date: string | null }).date === null);
    expect([pages.length - from, total]).toEqual([542, 37667]);
    expect(pages.slice(from).every((h) => (h.record as { date: string | null }).date === null)).toBe(true);
  });

  test("no personal number matches or is shown, and only entities have an amount", () => {
    const hidden = catalog.records.e!.filter((r) => r.nif === null);
    expect(hidden.length).toBeGreaterThan(300);
    expect(hidden.filter((r) => search(catalog, readQuery(new URLSearchParams({ q: String(r.id) }))).total > 0).length).toBe(0);
    for (const type of ["p", "b", "k", "c", "d"] as const) {
      const said = catalog.records[type]!.flatMap((r) => Object.entries(r).filter(([key]) => !["name", "text", "holder", "entity", "suppliers", "href"].includes(key)));
      expect(said.filter(([key, value]) => /value|eur|preco/i.test(key) || (typeof value === "string" && hasCurrencyMarker(value)))).toEqual([]);
    }
  }, 120_000);
});

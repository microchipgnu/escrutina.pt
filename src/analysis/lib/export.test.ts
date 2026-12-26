import { describe, expect, test } from "bun:test";
import { citationOf, datasetProblem, exportFile, factsOf, fieldsOf, fileBase, previewOf, recordsOf, withoutPersonalNumbers, type Dataset, type Format } from "./export.ts";
import { AMOUNT_NOT_SHOWN } from "./nif.ts";
import { field, type Stamp } from "./person-guard.ts";

const stamp: Stamp = { sources: ["EpT", "BASE"], date: "2026-12-16", until: "2026-12-05" };
const text = (key: string, label = key) => ({ key, label, type: "text" }) as const;
const dataset = (part: Partial<Dataset> = {}): Dataset => ({
  scope: "organisation", name: "Contratos", subject: "Entidade A (NIF 500000001)", unit: "um contrato", filters: [], order: "Por data", coverage: "Todos",
  stamp, columns: [text("nome")], rows: [{ cells: { nome: "Um" } }], file: fileBase(stamp, "entidade-500000001"), ...part,
});
const fileText = (d: Dataset, format: Format) => exportFile(d, format).text;
const CSVS = ["excel", "csv"] as const;

describe("export: formats", () => {
  const priced = dataset({
    columns: [text("nome"), { key: "valor_eur", label: "Valor", type: "eur" }, { key: "parte", label: "Parte", type: "share" }],
    rows: [{ cells: { nome: "Um; dois, três", valor_eur: 1234567.5, parte: 0.125 } }],
    bare: true,
  });

  test("Excel gets a BOM, semicolons and decimal commas; the plain CSV none of them", () => {
    expect(fileText(priced, "excel")).toBe('\uFEFFnome;valor_eur;parte\r\n"Um; dois, três";1234567,5;0,125\r\n');
    expect(fileText(priced, "csv")).toBe('nome,valor_eur,parte\r\n"Um; dois, três",1234567.5,0.125\r\n');
  });

  test("the JSON is one object with the scope, the fields and the rows", () => {
    expect(JSON.parse(fileText(dataset({ filters: ["Só com contratos"], query: "um" }), "json"))).toEqual({
      conjunto: "Contratos · Entidade A (NIF 500000001)", uma_linha_e: "um contrato", filtros: ["Pesquisa: «um»", "Só com contratos"], ordem: "Por data",
      fontes: ["Entidade para a Transparência", "Portal BASE"], data_dos_dados: "2026-12-16", contratos_ate: "2026-12-05",
      campos: ["nome", "fonte", "data_dos_dados", "contratos_ate"],
      linhas: [{ nome: "Um", fonte: "Entidade para a Transparência · Portal BASE", data_dos_dados: "2026-12-16", contratos_ate: "2026-12-05" }],
    });
  });

  test("quotes, separators and line breaks stay inside their cell", () => {
    const d = dataset({ rows: [{ cells: { nome: 'a "b"\r\nc;d,e' } }], bare: true });
    for (const format of CSVS) expect(fileText(d, format)).toEndWith('nome\r\n"a ""b""\r\nc;d,e"\r\n');
    expect(JSON.parse(fileText(d, "json")).linhas[0].nome).toBe('a "b"\r\nc;d,e');
  });

  test.each(["=1+1", "+351", "-2", "@soma", "\tx"])("%j is text in a spreadsheet and is left as it is in JSON", (nome) => {
    const d = dataset({ rows: [{ cells: { nome } }], bare: true });
    for (const format of CSVS) expect(fileText(d, format)).toEndWith(`nome\r\n'${nome}\r\n`);
    expect(JSON.parse(fileText(d, "json")).linhas).toEqual([{ nome }]);
  });

  test("a negative number is a number", () => {
    const d = dataset({ columns: [{ key: "valor_eur", label: "Valor", type: "eur" }], rows: [{ cells: { valor_eur: -2.5 } }], bare: true });
    expect(CSVS.map((f) => fileText(d, f).split("\r\n")[1])).toEqual(["-2,5", "-2.5"]);
  });

  test("yearly counts: only years with contracts, never a time for Excel", () => {
    const d = dataset({
      columns: [{ key: "por_ano", label: "Por ano", type: "series" }], bare: true,
      rows: [{ cells: { por_ano: { from: 2018, to: 2021, counts: [0, 3, 0, 1] } } }, { cells: { por_ano: { from: 2018, to: 2021, counts: [0, 0, 0, 0] } } }, { cells: { por_ano: null } }],
    });
    for (const format of CSVS) expect(fileText(d, format)).toEndWith("contratos_por_ano\r\n2019=3 2021=1\r\n\r\n\r\n");
    expect(JSON.parse(fileText(d, "json")).linhas.map((r: any) => r.contratos_por_ano)).toEqual([{ 2019: 3, 2021: 1 }, null, null]);
  });

  test("an amount that is missing has the words of the page in the next field", () => {
    const d = dataset({
      columns: [{ key: "valor_eur", label: "Valor", type: "eur" }], noted: true, absent: { valor_eur: "sem contratos" }, bare: true,
      rows: [{ cells: { valor_eur: 0 } }, { cells: { valor_eur: null } }, { cells: { valor_eur: AMOUNT_NOT_SHOWN } }],
    });
    expect(recordsOf(d)).toEqual([{ valor_eur: 0, valor_nota: null }, { valor_eur: null, valor_nota: "sem contratos" }, { valor_eur: null, valor_nota: AMOUNT_NOT_SHOWN }]);
    expect(fileText(d, "csv")).toBe(`valor_eur,valor_nota\r\n0,\r\n,sem contratos\r\n,${AMOUNT_NOT_SHOWN}\r\n`);
  });

  test("a row with data of another day says so, and not until when", () => {
    const d = dataset({ columns: [text("nome"), { key: "dados", label: "Dados", type: "date" }], ownDate: "dados", rows: ["2026-12-16", "2026-04-23"].map((dados) => ({ cells: { nome: "x", dados } })) });
    expect(recordsOf(d).map((r) => [r.data_dos_dados, r.contratos_ate])).toEqual([["2026-12-16", "2026-12-05"], ["2026-04-23", null]]);
  });

  test("the preview is the first rows of the file", () => {
    const d = dataset({ rows: Array.from({ length: 7 }, (_, i) => ({ cells: { nome: i ? `=${i}` : "a;b" } })), bare: true });
    expect(previewOf(d, "excel")).toEqual([["a;b"], ["'=1"], ["'=2"], ["'=3"], ["'=4"]]);
    expect(previewOf(d, "json")[1]).toEqual(["=1"]);
  });
});

describe("export: words", () => {
  const facts = (d: Dataset) => Object.fromEntries(factsOf(d));

  test("rows and fields are those of the file", () => {
    const d = dataset();
    expect(facts(d)).toMatchObject({ Linhas: "1 linha, é um contrato", Filtros: "Nenhum", De: "Entidade A (NIF 500000001)", Fontes: "Entidade para a Transparência · Portal BASE" });
    expect(facts(d).Campos).toStartWith(`${fieldsOf(d).length}: nome, fonte`);
    expect(facts(dataset({ rows: [] })).Linhas).toBe("0 linhas. Cada linha é um contrato");
  });

  test("the citation has every part, and filters only when there are any", () => {
    const at = { today: "2026-12-25", address: "https://escrutina.pt/empresas/500000001/?tab=x" };
    expect(citationOf(dataset({ subject: "Entidade A, S.A." }), at)).toBe(
      "escrutina.pt (2026). Contratos. Entidade A, S.A. 1 linha. Fontes: Entidade para a Transparência e Portal BASE, dados de 16 dez 2026; contratos até 5 dez 2026. Consultado a 25 dez 2026. https://escrutina.pt/empresas/500000001/?tab=x",
    );
    const cited = citationOf(dataset({ filters: ["Gestão"], query: "porto", stamp: { sources: ["EpT"], date: "2026-04-23" } }), at);
    expect(cited).toContain("Pesquisa: «porto»; Gestão. 1 linha. Fontes: Entidade para a Transparência, dados de 23 abr 2026. Consultado");
  });
});

describe("export: guard", () => {
  test.each(["123456789", "123 456 789", "1 2345 6789", "123-456-789", "123.456.789"])("a typed personal number is not repeated: %#", (typed) => {
    expect(withoutPersonalNumbers(`a ${typed} b`)).toBe("a [número não mostrado] b");
    const d = dataset({ query: typed });
    for (const said of [JSON.stringify(factsOf(d)), citationOf(d, { today: "2026-12-25", address: "" }), fileText(d, "json")]) expect(said.replace(/\D/g, "")).not.toContain("123456789");
  });

  test("other numbers stay: organisations, contracts, declarations", () => {
    for (const typed of ["501 082 522", "9327388", "BASE 9327388", "5204"]) expect(withoutPersonalNumbers(typed)).toBe(typed);
  });

  test.each([
    ["1234 56789", "#"], ["123/456/789", "#"], ["123,456,789", "#"], ["123, 456, 789", "#"], ["123_456_789", "#"], ["12345/2024", "#"],
    ["2019 123 456 789", "2019 #"], ["123 456 789 2019", "# 2019"], ["500 123 456 789", "500 #"], ["501 082 522, 123456789", "501 082 522, #"],
    // Two that share groups: no part of either is left.
    ["100 123 456 789", "#"],
    ["123456789 e 123/456/789.", "# e #."],
    // Digits of every script; one of them takes two places in a string.
    ["１２３４５６７８９", "#"], ["１２３ 456 ７８９", "#"], ["١٢٣٤٥٦٧٨٩", "#"], ["𝟏𝟐𝟑𝟒𝟓𝟔𝟕𝟖𝟗", "#"], ["2019 １２３４５６７８９", "2019 #"],
    // One of an organisation is only recognised in 0-9.
    ["５０１０８２５２２", "#"], ["501 082 ５２２", "#"],
  ])("a personal number among other numbers or signs: %s", (typed, said) => {
    expect(withoutPersonalNumbers(typed)).toBe(said.replaceAll("#", "[número não mostrado]"));
  });

  test.each(["501/082/522", "912 345 678", "porto 2020", "2019/2020", "2026-12-16", "1234567890", "123 abc 456789", "２０２０", "𝟐𝟎𝟐𝟎 𝟏𝟐"])("typed and repeated as it is: %s", (typed) => {
    expect(withoutPersonalNumbers(typed)).toBe(typed);
  });

  test("long input is read at once", () => {
    const start = performance.now();
    withoutPersonalNumbers("1 ".repeat(20_000) + "x");
    withoutPersonalNumbers("1-. ".repeat(20_000));
    for (const part of ["1", "-", "1/", "123 ", "1a", "１", "１ ", "１２３ ", "１a"]) withoutPersonalNumbers("1" + part.repeat(40_000 / part.length));
    expect(performance.now() - start).toBeLessThan(500);
  });

  test("a personal number in a column or in our own words is refused, an amount in groups is not", () => {
    const nif = { key: "nif", label: "NIF", type: "identifier" } as const;
    expect(datasetProblem(dataset({ columns: [nif], rows: [{ cells: { nif: "123456789" } }] }))).toBe("número pessoal");
    expect(datasetProblem(dataset({ columns: [nif], rows: [{ cells: { nif: "500000001" } }] }))).toBeNull();
    expect(datasetProblem(dataset({ subject: "A (NIF 123456789)" }))).toBe("número pessoal");
    expect(datasetProblem(dataset({ coverage: "Os outros somam 123 456 789 €" }))).toBeNull();
  });

  const people = (part: Partial<Dataset> = {}) => dataset({ scope: "person", subject: "Ana (EpT 1)", columns: [field("holder"), field("contracts")], rows: [{ cells: { holder: "Ana", contracts: 2 } }], ...part });
  test("beside a person there is no amount, column, note or measure", () => {
    expect(datasetProblem(people())).toBeNull();
    expect(datasetProblem(people({ extent: "2012–2026" }))).toBeNull();
    for (const part of [
      { measure: "valor" }, { noted: true }, { coverage: "Somam 5 €" }, { filters: ["5 euros"] }, { rows: [{ cells: { holder: "Ana 5 €", contracts: 2 } }] },
      { columns: [{ key: "valor_eur", label: "Valor", type: "eur" }], rows: [{ cells: { valor_eur: 5 } }] },
    ] as Partial<Dataset>[]) expect(datasetProblem(people(part))).toBeString();
  });

  test("missing words, dates and repeated fields are refused", () => {
    for (const part of [{ order: " " }, { stamp: { sources: [], date: "2026-12-16" } }, { columns: [text("a"), text("a")] }, { columns: [text("fonte")] }, { file: "../x" }, { columns: [{ key: "n", label: "N", type: "count" }], rows: [{ cells: { n: NaN } }] }] as Partial<Dataset>[]) {
      expect(datasetProblem(dataset(part))).toBeString();
    }
  });
});

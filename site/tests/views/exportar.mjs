/**
 * The export panel. The evidence is the bytes of each file: parsed here, and
 * compared with the page and with rows made again from the published files,
 * never with what the panel says of itself.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const routes = ["/exportar/", "/exportar/?conjunto=titulares"];

const FORMATS = { excel: "CSV para Excel", csv: "CSV", json: "JSON" };
const INDEX_FILE = "**/search-index.json";
const CONTRACTS_FILE = "**/search-contracts.json";
const ORIGIN_FIELDS = ["fonte", "data_dos_dados", "contratos_ate"];
const LINKS = { A: "Participação social", B: "Gestão", C: "Atividade" };
const NOT_SHOWN = "valor não mostrado";
const ENTITY_PAGE = "/empresas/501082522/";
const BUYER_PAGE = "/adjudicantes/501442600/";
const HOLDER_PAGE = "/politicos/5204/";
const CASE = "2026-04-celia-marques-odraude";
const MONEY = /€|\beuros?\b|\bvalor\b|valor_|_eur\b/i;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isPersonal = (nif) => /^(?:[1-4]|7[045]|8)/.test(nif);
const shown = (nif) => (/^[5-9]/.test(nif ?? "") && !isPersonal(nif) ? nif : null);

/** Any CSV: quotes are read, never guessed. */
function parse(text, separator) {
  const rows = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') rows.at(-1)[rows.at(-1).length - 1] += c;
      else if (text[i + 1] === '"') rows.at(-1)[rows.at(-1).length - 1] += text[i++];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === separator) rows.at(-1).push("");
    else if (c === "\r" && text[i + 1] === "\n") rows.push([""]), i++;
    else rows.at(-1)[rows.at(-1).length - 1] += c;
  }
  return { complete: same(rows.pop(), [""]), keys: rows[0], rows: rows.slice(1) };
}

/** What a value of the published files must be in each format. */
function written(value, format) {
  if (format === "json") return value;
  if (value === null) return "";
  if (typeof value === "number") return format === "excel" ? String(value).replace(".", ",") : String(value);
  if (typeof value === "object") return Object.entries(value).map(([year, n]) => `${year}=${n}`).join(" ");
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export default async function exportar(kit) {
  const { ROOT, DIST, CAPTURES, SIZES, THEMES, INDEX, STATS, ENTITY, DATES, UNTIL, DATED, AXIS, cents, inWords, check, session, contrastReport, targetReport, overflowReport } = kit;
  const json = (path) => JSON.parse(readFileSync(path, "utf8"));
  const rollup = (path) => json(join(ROOT, "datasets/rollups", path));
  const served = { index: json(join(DIST, "search-index.json")), contracts: json(join(DIST, "search-contracts.json")) };
  const count = (n) => `${n.toLocaleString("pt-PT")} ${n === 1 ? "linha" : "linhas"}`;
  const BOTH = ["Entidade para a Transparência · Portal BASE", ...DATES];
  const BASE = ["Portal BASE", ...DATES];
  const seriesOf = (byYear) => { const some = byYear.filter(([, n]) => n > 0); return some.length ? Object.fromEntries(some) : null; };

  /* ──────────── Panel ──────────── */

  const panelOf = (page) => page.locator("[data-painel-exportar]");
  const openPanel = async (page) => {
    await page.getByRole("button", { name: "Exportar e citar" }).first().click();
    await panelOf(page).locator("[data-pronto]").waitFor();
  };
  const pick = async (page, key) => {
    await panelOf(page).locator(`[name=conjunto][value="${key}"]`).check();
    await panelOf(page).locator("[data-pronto]").waitFor();
  };

  /** The bytes of one format, and what the panel said of them. */
  async function take(page, format) {
    const panel = panelOf(page);
    await panel.getByRole("button", { name: FORMATS[format], exact: true }).click();
    const said = await panel.evaluate((p) => ({
      button: p.querySelector("[data-descarregar]").textContent, name: p.querySelector("[data-nome-ficheiro]").textContent, citation: p.querySelector("[data-citacao]").textContent,
      facts: Object.fromEntries([...p.querySelectorAll("[data-factos] > div")].map((d) => [d.children[0].textContent, d.children[1].textContent])),
      preview: [...p.querySelectorAll("table tr")].map((tr) => [...tr.cells].map((c) => c.textContent)), counted: p.querySelector("[data-conta-previa]").textContent,
      text: p.innerText, warned: /não constitui, por si, indício de ilegalidade/.test(p.innerText),
    }));
    // Chromium drops downloads past ten in one second.
    await page.waitForTimeout(100);
    const [file] = await Promise.all([page.waitForEvent("download"), panel.locator("[data-descarregar]").click()]);
    const text = readFileSync(await file.path(), "utf8");
    if (format === "json") {
      const whole = JSON.parse(text);
      return { said, name: file.suggestedFilename(), text, whole, keys: whole.campos, rows: whole.linhas.map((r) => Object.values(r)), sound: whole.linhas.every((r) => same(Object.keys(r), whole.campos)) };
    }
    const bom = text.startsWith("\uFEFF");
    const { complete, keys, rows } = parse(bom ? text.slice(1) : text, format === "excel" ? ";" : ",");
    return { said, name: file.suggestedFilename(), text, keys, rows, sound: complete && bom === (format === "excel") && rows.every((r) => r.length === keys.length) };
  }

  /** The three files have these keys and rows, and the panel says the same of each. */
  async function checkFiles(page, at, keys, rows, { address } = {}) {
    let last;
    for (const format of Object.keys(FORMATS)) {
      const got = (last = await take(page, format));
      const name = `${at} ${format}`;
      const wanted = rows.map((row) => row.map((v) => written(v, format)));
      const wrong = got.rows.findIndex((row, i) => !same(row, wanted[i]));
      check(`${name}: campos`, same(got.keys, keys), got.keys);
      check(`${name}: as linhas dos ficheiros publicados, por ordem`, got.rows.length === rows.length && wrong === -1, [got.rows.length, rows.length, wrong]);
      check(`${name}: formato`, got.sound && got.name === got.said.name && got.name.endsWith({ excel: "-excel.csv", csv: ".csv", json: ".json" }[format]) && (format === "excel" || !/-excel/.test(got.name)), got.name);
      const { said } = got;
      check(`${name}: o painel, o botão e a citação contam o mesmo`, said.button === `Descarregar · ${count(rows.length)} · ${FORMATS[format]}` && said.facts.Linhas.startsWith(`${count(rows.length)}, `) &&
        said.citation.includes(` ${count(rows.length).replaceAll("\u00a0", " ")}. Fontes: `) && said.facts.Campos.startsWith(`${keys.length}: `) && keys.every((k) => said.facts.Campos.includes(k)) &&
        said.counted.startsWith(`${Math.min(5, rows.length)} de ${count(rows.length)}, ${keys.length} campos`), [said.button, said.facts.Linhas, said.counted, said.citation]);
      check(`${name}: âmbito, ordem, filtros, fontes, datas e aviso`, ["Dados", "Filtros", "Ordem", "Âmbito", "Fontes", "Datas"].every((k) => said.facts[k]?.trim()) && said.warned, said.facts);
      check(`${name}: pré-visualização das primeiras linhas`, same(said.preview[0], keys) && same(said.preview.slice(1),
        wanted.slice(0, 5).map((row) => row.map((v) => (v === null ? "null" : typeof v === "object" ? JSON.stringify(v) : String(v))))), said.preview.slice(0, 2));
      if (address) check(`${name}: a citação acaba na morada`, said.citation.endsWith(` ${address}`), said.citation);
      if (format === "json") {
        const { whole } = got;
        check(`${name}: um objeto com o âmbito`, same(Object.keys(whole), ["conjunto", "uma_linha_e", "filtros", "ordem", "fontes", "data_dos_dados", "contratos_ate", "campos", "linhas"]) &&
          said.facts.Linhas.endsWith(whole.uma_linha_e) && whole.ordem === said.facts.Ordem && (whole.filtros.join("; ") || "Nenhum") === said.facts.Filtros && whole.fontes.join(" · ") === said.facts.Fontes, { ...whole, linhas: 0 });
      }
    }
    return last;
  }

  /** What a table of the page shows, as values: read from its cells, by the type of the column. */
  const tableOf = (page, id) => page.locator(`#${id}`).evaluate((root) => {
    const heads = [...root.querySelectorAll("th[data-coluna]")];
    return {
      heads: heads.map((th) => [th.dataset.coluna, th.dataset.tipo]),
      rows: [...root.querySelectorAll("tbody tr")].map((row) => [...row.cells].map((c) => ({ value: c.dataset.valor ?? "", text: c.textContent.trim(), series: c.querySelector("[data-serie]")?.dataset.serie, years: c.querySelector(".g-mini-anos")?.textContent }))),
    };
  });
  function fromPage({ heads, rows }, origin, noted) {
    const isAmount = ([, type]) => type === "eur";
    const first = noted ? heads.findIndex(isAmount) : -1;
    return {
      keys: [...heads.flatMap(([key, type], i) => [type === "series" ? "contratos_por_ano" : key, ...(i === first ? ["valor_nota"] : [])]), ...ORIGIN_FIELDS],
      rows: rows.map((row) => [...row.flatMap(({ value, text, series, years }, i) => {
        const [, type] = heads[i];
        if (type === "series") return [series ? seriesOf(series.split(" ").map((n, y) => [Number(years.slice(0, 4)) + y, Number(n)])) : null];
        const said = value === "" ? null : ["count", "eur", "share"].includes(type) ? Number(value) : value;
        return [said, ...(i === first ? [said === null && text !== "—" ? text : null] : [])];
      }), ...origin]),
    };
  }

  /* ──────────── Datasets of the published files ──────────── */

  const linkOf = (tier) => LINKS[tier];
  const lists = {
    titulares: {
      keys: ["holder", "holderId", "office", "link", "entities", "suppliers", ...ORIGIN_FIELDS],
      rows: INDEX.p.map(([id, name, office, , entities, link, suppliers]) => [name, String(id), office, suppliers > 0 ? linkOf(link) : null, entities, suppliers, ...BOTH]),
    },
    entidades: {
      keys: ["entidade", "nif", "ligacao", "titulares", "contratos", "contratos_por_ano", "valor_eur", "valor_nota", ...ORIGIN_FIELDS],
      rows: INDEX.e.map(([nif, name, , holders, tier]) => {
        const years = rollup(`empresas/${nif}.json`).activity.perYear.map((y) => [y.year, y.supplier.count, y.supplier.valueEUR]);
        const n = years.reduce((sum, [, c]) => sum + c, 0);
        const value = isPersonal(nif) || n === 0 ? null : cents(years.reduce((sum, [, , v]) => sum + v, 0));
        return { nif, order: value ?? 0, row: [name, shown(nif), linkOf(tier), holders, n, seriesOf(years), value, value !== null ? null : n ? NOT_SHOWN : "sem contratos", ...BOTH] };
      }).sort((a, b) => b.order - a.order || (a.nif < b.nif ? -1 : 1)).map((r) => r.row),
    },
    adjudicantes: {
      keys: ["adjudicante", "nif", "entidades", "valor_eur", ...ORIGIN_FIELDS],
      rows: INDEX.b.toSorted((a, b) => b[2] - a[2] || a[1].localeCompare(b[1], "pt")).map(([nif, name, value, n]) => [name, shown(nif), n, value, ...BOTH]),
    },
  };
  const recent = {
    keys: ["contrato", "data", "adjudicante", "fornecedora", "procedimento", "titulares", "preco", "valor_nota", ...ORIGIN_FIELDS],
    rows: STATS.feeds.recentTrackedContracts.map((c) => [String(c.contractId), c.date, c.buyerName ?? null, c.companyName, c.procedureType ?? null, c.holderCount,
      isPersonal(c.companyNif) ? null : (c.valueEUR ?? null), isPersonal(c.companyNif) ? NOT_SHOWN : null, ...BOTH]),
  };
  const CONTRACT_KEYS = ["contrato", "data", "adjudicante", "fornecedoras", "dados", ...ORIGIN_FIELDS];
  const contractRows = (file) => {
    const { c, names, dates } = file;
    const buyer = (row) => (row[3] === null ? "" : names[row[3]]);
    const { compare } = new Intl.Collator("pt");
    return c.toSorted((a, b) => (a[1] === b[1] ? compare(buyer(a), buyer(b)) || a[3] - b[3] || a[0] - b[0] : (a[1] ?? "") < (b[1] ?? "") ? 1 : -1))
      .map(([id, date, at, buyer, ...suppliers]) => [String(id), date, buyer === null ? null : names[buyer], suppliers.map((s) => names[s]).join(" · "), dates[at],
        "Portal BASE", dates[at], dates[at] === DATES[0] ? DATES[1] : null]);
  };

  async function checkLists() {
    const s = await session("desktop", "dark");
    const { page } = s;
    const asked = [];
    page.on("request", (r) => asked.push(new URL(r.url()).pathname));
    await s.open("/about/");
    const everywhere = new Set(asked.splice(0));
    for (const [path, list] of [["/politicos/", "titulares"], ["/politicos/pagina/2/", "titulares"], ["/empresas/pagina/3/", "entidades"], ["/adjudicantes/", "adjudicantes"]]) {
      await s.open(path);
      await page.waitForTimeout(200);
      // The page itself, its style, fonts and the scripts that every page has.
      check(`exportar ${path}: nenhum pedido novo antes de abrir`, asked.every((p) => p === path || /\.(css|woff2|svg|ico)$/.test(p) || everywhere.has(p)), asked.filter((p) => !everywhere.has(p)));
      asked.length = 0;
      await openPanel(page);
      check(`exportar ${path}: só o índice e o que o lê, ao abrir`, same(asked.filter((p) => !p.endsWith(".js")), ["/search-index.json"]), asked);
      await checkFiles(page, `exportar ${path}`, lists[list].keys, lists[list].rows, { address: page.url() });
      asked.length = 0;
    }
    const tally = Map.groupBy(lists.entidades.rows, (r) => r[7]);
    check("exportar entidades: contas publicadas", same([lists.titulares.rows.length, lists.entidades.rows.length, lists.adjudicantes.rows.length, tally.get(null).length, tally.get("sem contratos").length, tally.get(NOT_SHOWN).length],
      [8286, 5746, 2100, 1885, 3860, 1]));

    await s.open("/exportar/");
    for (const [key, { keys, rows }] of Object.entries({ ...lists, contratos: { keys: CONTRACT_KEYS, rows: contractRows(served.contracts) }, recentes: recent })) {
      await pick(page, key);
      check(`/exportar/ ${key}: a escolha fica na morada`, new URL(page.url()).search === `?conjunto=${key}`, page.url());
      await checkFiles(page, `/exportar/ ${key}`, keys, rows, { address: page.url() });
    }
    await page.goBack();
    check("/exportar/: recuar volta à escolha anterior", (await panelOf(page).locator("[name=conjunto]:checked").inputValue()) === "contratos");
    const cases = json(join(ROOT, `findings/${CASE}.json`));
    await pick(page, "casos");
    const got = await take(page, "json");
    check("/exportar/ casos: cada linha com a data da sua extração", got.rows.length === 2 && got.whole.linhas.every((r) => r.data_dos_dados === r.extractedDate && r.contratos_ate === null) &&
      got.whole.linhas.some((r) => r.extractedDate === cases.generatedAt.slice(0, 10)) && !MONEY.test(got.text), got.whole.linhas);
    await s.context.close();
  }

  async function checkSearch() {
    const s = await session("desktop", "light");
    const { page } = s;
    const entityRows = lists.entidades.rows.filter((r) => r[2] === LINKS.B);
    const byValue = entityRows.toSorted((a, b) => (a[6] === null) - (b[6] === null) || b[6] - a[6] || a[0].localeCompare(b[0], "pt"));
    const severalOf = new Set(served.contracts.c.filter((c) => c.length > 5).map((c) => String(c[0])));
    const seen = () => page.evaluate(() => [...document.querySelectorAll("[data-grupo]:not([hidden]) tbody tr")].map((r) => [...r.cells].map((c) => c.dataset.valor ?? "")));
    for (const [query, size, keys, wanted] of [
      ["?tipo=k", 37_667, CONTRACT_KEYS, contractRows(served.contracts)],
      ["?tipo=e&lig=B&ord=valor&page=2", 2_670, lists.entidades.keys, byValue],
      ["?q=porto", 3_183, ["tipo", "identificador", "nome", "porque"], null],
      ["?q=12834&tipo=d", 2, ["declarationId", "holder", "holderId", ...ORIGIN_FIELDS], null],
    ]) {
      const at = `pesquisa ${query}`;
      await s.open(`/pesquisa/${query}`);
      await page.waitForFunction(() => !/carregar/.test(document.querySelector("[data-resumo]").textContent));
      const rows = await seen();
      const address = page.url();
      await openPanel(page);
      const files = {};
      for (const format of Object.keys(FORMATS)) files[format] = await take(page, format);
      const { excel, csv, json: whole } = files;
      check(`${at}: ${size} linhas nos três`, [excel, csv, whole].every((f) => f.rows.length === size && f.sound && same(f.keys, keys)), [excel.rows.length, csv.keys]);
      check(`${at}: as mesmas linhas nos três`, whole.rows.every((row, i) => same(row.map((v) => written(v, "csv")), csv.rows[i]) && same(row.map((v) => written(v, "excel")), excel.rows[i])));
      if (wanted) {
        // Names that differ only in accents or case may change places: the order of names is checked by the views.
        const id = keys[1] === "nif" ? (r) => `${r[0]}|${r[1]}` : (r) => r[0];
        const left = new Map(wanted.map((r) => [id(r), r]));
        check(`${at}: linhas dos ficheiros publicados`, left.size === size && whole.rows.every((r) => same(r, left.get(id(r)))));
        if (query.includes("ord=valor")) check(`${at}: 922 montantes primeiro, do maior para o menor`, whole.rows.every((r, i) => (i < 922 ? r[6] !== null && (i === 0 || r[6] <= whole.rows[i - 1][6]) : r[6] === null)));
        else check(`${at}: por ordem; 542 sem data, 167 com várias fornecedoras`, same(whole.rows, wanted) && same([wanted.filter((r) => r[1] === null).length, wanted.filter((r) => severalOf.has(r[0])).length], [542, 167]));
        const start = (Number(new URL(address).searchParams.get("page") ?? 1) - 1) * 100;
        check(`${at}: a página no ecrã é a parte certa do ficheiro`, rows.length === 100 && rows.every((r, i) => r[0] === whole.rows[start + i][0]), rows[0]);
      }
      if (query === "?q=porto") {
        check(`${at}: todos com o termo no nome ou na razão, sem montantes`, whole.whole.linhas.every((r) => /porto/i.test(`${/porto/i.test(r.nome) ? r.nome : r.porque}`)) && !MONEY.test(csv.text.split("\r\n")[0]) && !whole.text.includes("€"), whole.whole.linhas.find((r) => !/porto/i.test(`${r.nome} ${r.porque}`)));
        check(`${at}: diz que um tipo dá todos os campos`, excel.said.facts["Âmbito"].includes("leva todos os campos desse tipo"));
      }
      if (query.includes("12834")) check(`${at}: uma linha por titular`, whole.whole.linhas.every((r) => r.declarationId === "12834") && new Set(whole.whole.linhas.map((r) => r.holderId)).size === 2);
      check(`${at}: a morada é a da vista`, csv.said.citation.endsWith(` ${address}`), csv.said.citation);
      await page.keyboard.press("Escape");
      check(`${at}: fechar mantém a vista`, page.url() === address && same(await seen(), rows));
    }

    await s.open("/pesquisa/?q=zzzzqqqq");
    await page.waitForFunction(() => /^0 /.test(document.querySelector("[data-resumo]").textContent));
    await openPanel(page);
    await checkNothing(page, "pesquisa sem resultados");
    await s.context.close();
  }

  async function checkNothing(page, at) {
    const save = panelOf(page).locator("[data-descarregar]");
    let files = 0;
    page.on("download", () => files++);
    for (const name of Object.values(FORMATS)) {
      await panelOf(page).getByRole("button", { name, exact: true }).click();
      check(`${at} ${name}: desativado, e diz porquê`, (await save.isDisabled()) && (await save.innerText()).includes("0 linhas") && (await panelOf(page).getByText("Não há linhas para exportar").isVisible()));
    }
    await save.evaluate((e) => { e.disabled = false; e.click(); });
    await page.waitForTimeout(200);
    check(`${at}: nem forçado sai um ficheiro`, files === 0);
  }

  /** Every table and chart of each kind of page, against its own cells. */
  async function checkPages(size) {
    const s = await session(size, "dark");
    const { page } = s;
    const f = json(join(ROOT, `findings/${CASE}.json`));
    const cited = ["Entidade para a Transparência · Portal BASE", f.generatedAt.slice(0, 10), null];
    const ept = ["Entidade para a Transparência", ...DATES];
    const noted = new Set(["tabela-recentes", "tabela-fornecedora", "tabela-adjudicante", "tabela-concorrente"]);
    for (const [path, least] of [["/", 3], [HOLDER_PAGE, 5], [ENTITY_PAGE, 11], [BUYER_PAGE, 5], [`/findings/${CASE}/`, 4], ["/findings/", 1]]) {
      await s.open(path);
      const actions = page.getByRole("button", { name: "Exportar e citar" });
      check(`${s.label} ${path}: uma ação à vista`, (await actions.count()) === 1 && (await actions.isVisible()));
      await openPanel(page);
      const keys = await panelOf(page).locator("[name=conjunto]").evaluateAll((all) => all.map((e) => e.value));
      const offered = await page.evaluate(() => [...document.querySelectorAll("main [data-tabela]")].filter((t) => !t.closest("[data-figura]")).length + document.querySelectorAll("main [data-figura]").length);
      check(`${s.label} ${path}: todas as tabelas e gráficos`, keys.length === offered && keys.length === least, keys);
      const person = path.startsWith("/politicos") || path.startsWith("/findings");
      for (const key of keys) {
        await pick(page, key);
        const at = `${s.label} ${path} ${key}`;
        const chart = key.startsWith("g-");
        const id = chart ? await page.locator(`#${key} [data-tabela]`).evaluateAll((all) => (all.find((t) => !t.closest("[data-medida][hidden]")) ?? all[0]).id) : key;
        const table = await tableOf(page, id);
        const drawn = chart ? await page.locator(`#${key} summary .ds-conta:not([hidden])`).innerText() : count(table.rows.length);
        const source = (await page.locator(`#${id} .ds-fonte`).textContent()).replace(/\s+/g, " ");
        const origin = path === "/findings/" ? null : path.startsWith("/findings/") ? [source.includes("BASE") ? cited[0] : "Entidade para a Transparência", ...cited.slice(1)]
          : [source.includes("EpT") && source.includes("BASE") ? BOTH[0] : source.includes("BASE") ? BASE[0] : ept[0], DATES[0], source.includes("contratos até") ? DATES[1] : null];
        const wanted = fromPage(table, origin ?? cited, !chart && (noted.has(key) || (key === "tabela-adjudicantes" && path === ENTITY_PAGE) || (key === "tabela-entidades" && path === BUYER_PAGE)));
        if (chart) {
          const total = Number(drawn.replace(/\D/g, ""));
          check(`${at}: só o que está desenhado`, total > 0 && total <= wanted.rows.length && drawn === count(total), drawn);
          wanted.rows = wanted.rows.slice(0, total);
        }
        if (!origin) wanted.rows = wanted.rows.map((r) => r.with(-2, r[table.heads.findIndex(([k]) => k === "extractedDate")]));
        const { text, said } = await checkFiles(page, at, wanted.keys, wanted.rows);
        if (person) {
          check(`${at}: sem montantes no ficheiro nem no painel`, !MONEY.test(text) && !MONEY.test(said.text), (text + said.text).match(/.{0,30}(?:€|\beuros?\b|valor).{0,20}/i)?.[0]);
        }
      }
      await page.keyboard.press("Escape");
    }
    await s.context.close();
  }

  /** Some of the same tables, made again from the published files. */
  async function checkPublished() {
    const s = await session("desktop", "light");
    const { page } = s;
    const compare = async (path, key, keys, rows) => {
      if (!page.url().endsWith(path)) await s.open(path);
      if (!(await panelOf(page).isVisible())) await openPanel(page);
      await pick(page, key);
      await checkFiles(page, `publicado ${path} ${key}`, keys, rows);
    };
    await compare("/", "tabela-recentes", recent.keys, recent.rows);
    check("início: 25 contratos recentes, com a lista recolhida", recent.rows.length === 25 && (await page.locator("#tabela-recentes tbody tr:visible").count()) < 25);

    const { supplierTop } = ENTITY.activity;
    await s.open(ENTITY_PAGE);
    const some = (key) => supplierTop.some((c) => c[key] != null);
    await compare(ENTITY_PAGE, "tabela-fornecedora",
      ["id", "data", "parte", "nif", "objeto", "procedimento", "valor_eur", "valor_nota", ...(some("valueAmendedEUR") ? ["modificado_eur"] : []), ...(some("discountPct") ? ["desconto"] : []), ...ORIGIN_FIELDS],
      supplierTop.map((c) => [String(c.id), c.date ?? null, c.otherPartyName ?? null, shown(c.otherPartyNif), c.object ?? null, c.procedureType ?? null, c.valueEUR ?? null, null,
        ...(some("valueAmendedEUR") ? [c.valueAmendedEUR ?? null] : []), ...(some("discountPct") ? [c.discountPct ?? null] : []), ...BASE]));
    check("entidade: o limite da lista está no âmbito", /100 contratos de maior valor, de 364/.test(await panelOf(page).locator("[data-factos]").innerText()));

    const { companies, holders } = rollup("adjudicantes/501442600.json").tracked;
    const kinds = new Map(companies.map((c) => [c.nif, c]));
    const byName = (a, b) => a.localeCompare(b, "pt");
    await s.open(BUYER_PAGE);
    await compare(BUYER_PAGE, "tabela-entidades", ["entity", "nif", "link", "contratos", "valor_eur", "valor_nota", ...ORIGIN_FIELDS],
      companies.toSorted((a, b) => b.contractCount - a.contractCount || byName(a.name, b.name)).map((c) => [c.name, shown(c.nif), linkOf(c.tier), c.contractCount, isPersonal(c.nif) ? null : c.totalValueEUR, isPersonal(c.nif) ? NOT_SHOWN : null, ...BOTH]));
    await compare(BUYER_PAGE, "tabela-titulares", ["holder", "holderId", "entity", "nif", "link", ...ORIGIN_FIELDS],
      holders.flatMap((h) => h.holders.map((p) => ({ p, c: kinds.get(h.nif) })))
        .sort((a, b) => byName(a.p.name, b.p.name) || a.p.holderId - b.p.holderId || byName(a.c.name, b.c.name)).map(({ p, c }) => [p.name, String(p.holderId), c.name, shown(c.nif), linkOf(c.tier), ...BOTH]));

    const f = json(join(ROOT, `findings/${CASE}.json`));
    await s.open(`/findings/${CASE}/`);
    await openPanel(page);
    await pick(page, "tabela-contratos");
    const got = await take(page, "json");
    check("caso: contratos citados, pela ordem da extração", same(got.whole.linhas.map((r) => [r.contractId, r.signedDate, r.buyer]), f.contracts.supplier.map((c) => [String(c.contractId), c.signingDate?.slice(0, 10) ?? null, c.buyerName])));
    check("caso: a citação tem a data da extração, e não a do sítio", got.said.citation.includes(`dados de ${inWords(f.generatedAt.slice(0, 10).split("-")).replaceAll("\u00a0", " ")}. Consultado a `) && !got.said.citation.includes(DATED.replaceAll("\u00a0", " ")), got.said.citation);
    await s.context.close();
  }

  /** Filters and order of the page, and coming back to it as it was. */
  async function checkViewOf(size, theme) {
    const s = await session(size, theme);
    const { page } = s;
    const at = `${s.label} exportar`;
    const { companies } = rollup("adjudicantes/501442600.json").tracked;
    await s.open(`${BUYER_PAGE}?tab=entidades&lig=B`);
    const head = page.locator("#tabela-entidades th[data-coluna=valor_eur]");
    if (size === "desktop") for (let i = 0; i < 2 && (await head.getAttribute("aria-sort")) !== "ascending"; i++) await head.locator("button").click();
    const sorted = size === "desktop";
    const published = companies.filter((c) => c.tier === "B").sort((a, b) => b.contractCount - a.contractCount || a.name.localeCompare(b.name, "pt"));
    const wanted = sorted ? published.toSorted((a, b) => a.totalValueEUR - b.totalValueEUR) : published;
    const button = page.getByRole("button", { name: "Exportar e citar" });
    await button.scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => [scrollY, location.href, [...document.querySelectorAll("#tabela-entidades tbody tr:not([hidden])")].map((r) => r.cells[1].dataset.valor)]);
    await openPanel(page);
    check(`${at}: a tabela do separador aberto`, (await panelOf(page).locator("[name=conjunto]:checked").inputValue()) === "tabela-entidades");
    const { whole, said } = await take(page, "json");
    check(`${at}: só as linhas do filtro, pela ordem do ecrã`, wanted.length > 5 && wanted.length < companies.length && same(whole.linhas.map((r) => [r.nif, r.valor_eur]), wanted.map((c) => [shown(c.nif), c.totalValueEUR])), [whole.linhas.length, wanted.length, whole.linhas.findIndex((r, i) => r.nif !== shown(wanted[i]?.nif))]);
    check(`${at}: diz o filtro e a ordem`, same(whole.filtros, ["Tipo de ligação: Gestão"]) && whole.ordem.includes(sorted ? "«Valor (€)», do menor para o maior" : "Do maior número de contratos") && said.name.includes("-gestao-") && said.citation.includes("Gestão. "), [whole.filtros, whole.ordem, said.name]);

    const contrast = await page.evaluate(contrastReport);
    check(`${at}: contraste AA`, contrast.count > 20 && contrast.low.length === 0, contrast.low);
    const targets = await page.evaluate(targetReport, "dialog button, dialog input:not([readonly])");
    check(`${at}: alvos de 44 px`, targets.count > 8 && targets.small.length === 0, targets.small);
    const overflow = await page.evaluate(overflowReport);
    check(`${at}: nada sai do ecrã`, overflow.page <= 0 && overflow.out.length === 0, overflow);
    const box = await panelOf(page).boundingBox();
    const parts = await panelOf(page).evaluate((p) => [".ds-conjuntos", "[data-pronto]"].map((q) => p.querySelector(q).getBoundingClientRect().x));
    check(`${at}: dentro do ecrã; duas colunas, ou uma no telemóvel`, box.x >= 0 && box.x + box.width <= SIZES[size].width && box.y >= 0 && box.y + box.height <= SIZES[size].height && (size === "phone" ? parts[0] === parts[1] : parts[0] < parts[1]), [box, parts]);
    await page.screenshot({ path: join(CAPTURES, `exportar-painel-${size}-${theme}.png`) });
    await panelOf(page).evaluate((p) => p.scrollTo(0, p.scrollHeight));
    await page.screenshot({ path: join(CAPTURES, `exportar-painel-fim-${size}-${theme}.png`) });

    await panelOf(page).getByRole("button", { name: "Voltar à página" }).click();
    const after = await page.evaluate(() => [scrollY, location.href, [...document.querySelectorAll("#tabela-entidades tbody tr:not([hidden])")].map((r) => r.cells[1].dataset.valor)]);
    check(`${at}: volta ao mesmo sítio, filtro e ordem`, same(after, before) && !(await panelOf(page).isVisible()), [before.slice(0, 2), after.slice(0, 2)]);
    check(`${at}: o foco volta ao botão`, await button.evaluate((e) => e === document.activeElement));

    await s.open(`${HOLDER_PAGE}?lig=A`);
    await openPanel(page);
    await checkNothing(page, `${at} filtro sem linhas`);
    await page.keyboard.press("Escape");

    await s.open(HOLDER_PAGE);
    const chart = page.locator("#g-sob [data-exportar]:visible");
    const lines = (await chart.innerText()).match(/· (.+)$/)[1];
    await chart.click();
    check(`${at}: o botão de um gráfico abre o painel com ele e CSV`, (await panelOf(page).locator("[name=conjunto]:checked").inputValue()) === "g-sob" &&
      (await panelOf(page).locator("[data-descarregar]").innerText()) === `Descarregar · ${lines} · CSV` && (await panelOf(page).locator("[aria-pressed=true]").innerText()) === "CSV");
    await page.keyboard.press("Escape");
    check(`${at}: e o foco volta ao do gráfico`, await chart.evaluate((e) => e === document.activeElement));
    await s.context.close();
  }

  /** Names nobody chose: separators, quotes, line breaks and the start of a formula. */
  async function checkNames() {
    const odd = ['Um "nome"; com, tudo\r\ne outra linha', "=SOMA(A1)", "+351 Lda.", "-Menos-", "@arroba"];
    const s = await session("desktop", "dark");
    const { page } = s;
    const contracts = { ...served.contracts, names: served.contracts.names.map((n, i) => odd[i] ?? n) };
    const at = odd.map((_, i) => contracts.c.findIndex((c) => c[3] === i || c.slice(4).includes(i)));
    check("nomes difíceis: estão nos contratos", at.every((i) => i >= 0));
    await page.route(CONTRACTS_FILE, (route) => route.fulfill({ json: contracts }));
    await s.open("/exportar/?conjunto=contratos");
    await panelOf(page).locator("[data-pronto]").waitFor();
    await checkFiles(page, "nomes difíceis", CONTRACT_KEYS, contractRows(contracts));
    const { text } = await take(page, "csv");
    check("nomes difíceis: a fórmula fica desarmada", !/(^|,|\n)"?[=+@]/m.test(text) && text.includes("'=SOMA(A1)"));
    await s.context.close();
  }

  async function checkFailures() {
    const s = await session("desktop", "dark");
    const { page } = s;
    const wait = panelOf(page).locator("[data-espera]");
    const ready = panelOf(page).locator("[data-pronto]");
    const retry = panelOf(page).getByRole("button", { name: "Tentar de novo" });
    for (const path of ["/pesquisa/?q=porto", "/exportar/?conjunto=contratos"]) {
      const at = `contratos 503 em ${path}`;
      let asked = 0;
      await page.route(CONTRACTS_FILE, (route) => { asked++; return route.fulfill({ status: 503, body: "" }); });
      await s.open(path);
      if (path.startsWith("/pesquisa")) {
        await page.locator("[data-falha=contratos]").waitFor();
        await page.getByRole("button", { name: "Exportar e citar" }).click();
      }
      await retry.waitFor();
      check(`${at}: diz o que falta e não oferece nada`, (await wait.innerText()).includes("ficheiro dos contratos") && !(await ready.isVisible()), await wait.innerText());
      const once = asked;
      await retry.click();
      await page.waitForTimeout(300);
      await retry.waitFor();
      check(`${at}: tentar de novo pede outra vez, e o foco fica no painel`, asked === once + 1 && (await panelOf(page).evaluate((p) => p.contains(document.activeElement))), [once, asked]);
      await page.unroute(CONTRACTS_FILE);
      await retry.click();
      await ready.waitFor();
      const { rows } = await take(page, "csv");
      check(`${at}: depois, a seleção completa`, rows.length === (path.includes("porto") ? 3183 : 37667), rows.length);
    }

    let release;
    let held = new Promise((done) => (release = done));
    await page.route(CONTRACTS_FILE, async (route) => { await held; await route.continue(); });
    await s.open("/pesquisa/?q=porto");
    await page.waitForFunction(() => /contratos a carregar/.test(document.querySelector("[data-resumo]").textContent));
    await page.getByRole("button", { name: "Exportar e citar" }).click();
    check("a carregar: espera, sem oferecer parte", (await wait.innerText()).includes("A ler o ficheiro dos contratos") && !(await ready.isVisible()));
    await page.keyboard.press("Escape");
    await page.locator("[data-pesquisa] input").fill("lisboa");
    await page.locator("[data-pesquisa] .pesquisa-botao").click();
    await page.getByRole("button", { name: "Exportar e citar" }).click();
    release();
    await ready.waitFor();
    const { whole, said } = await take(page, "json");
    check("pergunta mudada durante a leitura: o ficheiro é o da nova", same(whole.filtros, ["Pesquisa: «lisboa»"]) && said.citation.endsWith("/pesquisa/?q=lisboa") && whole.linhas.length > 100 &&
      whole.linhas.every((r) => /lisboa/i.test(`${r.nome} ${r.porque ?? ""}`)) && whole.linhas.some((r) => r.tipo === "Contrato"), [whole.filtros, whole.linhas.length]);
    await page.unroute(CONTRACTS_FILE);

    await page.route(INDEX_FILE, (route) => route.fulfill({ status: 503, body: "" }));
    await s.open("/empresas/");
    await page.getByRole("button", { name: "Exportar e citar" }).click();
    await retry.waitFor();
    check("lista sem índice: aviso, e não a página no ecrã", !(await ready.isVisible()) && (await wait.innerText()).includes("índice de pesquisa"));
    await page.unroute(INDEX_FILE);
    await retry.click();
    await ready.waitFor();
    check("lista: depois, completa", (await panelOf(page).locator("[data-descarregar]").innerText()).includes("5746 linhas"));
    await s.context.close();

    // The page refused the reading that the box keeps: the first retry asks for the file again.
    const again = await session("desktop", "light");
    let reads = 0;
    let bad = true;
    const { explorer, ...plain } = served.index;
    await again.page.route(INDEX_FILE, (route) => { reads++; return bad ? route.fulfill({ json: plain }) : route.continue(); });
    await again.open("/pesquisa/?tipo=p");
    await again.page.locator("[data-falha=indice]").waitFor();
    await again.page.locator("[data-pesquisa] input").click();
    await again.page.keyboard.type("por");
    await again.page.waitForTimeout(400);
    bad = false;
    await again.page.keyboard.press("Escape");
    const earlier = reads;
    await again.page.locator("[data-falha=indice] [data-tentar]").click();
    await again.page.waitForFunction(() => /8286|8 286/.test(document.querySelector("[data-conta]").textContent + document.querySelector("[data-resumo]").textContent) || !document.querySelector("[data-grupo=p]").hidden, null, { timeout: 5000 }).catch(() => {});
    check("índice recusado e guardado pela caixa: a primeira tentativa pede-o de novo", reads === earlier + 1 && (await again.page.locator("[data-grupo=p]").isVisible()) && !(await again.page.locator("[data-falha=indice]").isVisible()), [earlier, reads]);
    await again.context.close();
  }

  async function checkCopy() {
    for (const refused of [false, true]) {
      const s = await session("phone", "dark", refused ? {} : { permissions: ["clipboard-read", "clipboard-write"] });
      const { page } = s;
      const at = refused ? "copiar recusado" : "copiar";
      if (refused) await s.context.addInitScript(() => { Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("recusado")) } }); });
      await s.open(`${ENTITY_PAGE}?tab=por-ano&theme=light&lixo=1`);
      await openPanel(page);
      const panel = panelOf(page);
      const citation = await panel.locator("[data-citacao]").innerText();
      const day = await page.evaluate(() => { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")]; });
      check(`${at}: a citação por inteiro`, citation === `escrutina.pt (${DATES[0].slice(0, 4)}). Contratos por ano e papel. Universidade Católica Portuguesa (NIF 501082522). ${ENTITY.activity.perYear.length} linhas. ` +
        `Fontes: Portal BASE, ${`dados de ${inWords(DATES[0].split("-"))}; contratos até ${inWords(DATES[1].split("-"))}. Consultado a ${inWords(day)}.`.replaceAll("\u00a0", " ")} ${new URL(page.url()).origin}${ENTITY_PAGE}?tab=por-ano`, citation);
      await panel.locator("[data-copiar-citacao]").click();
      if (refused) {
        await page.waitForFunction(() => getSelection().toString().length > 0);
        check(`${at}: a citação fica selecionada`, (await page.evaluate(() => getSelection().toString().trim())) === citation);
      } else {
        await panel.getByRole("button", { name: "Citação copiada" }).waitFor();
        check(`${at}: a citação`, (await page.evaluate(() => navigator.clipboard.readText())) === citation);
      }
      await panel.locator("[data-copiar-vista]").click();
      const address = citation.split(" ").at(-1);
      if (refused) {
        await panel.locator(".g-ligacao").waitFor();
        check(`${at}: a ligação fica selecionada, e nada diz que copiou`, (await panel.locator(".g-ligacao input").evaluate((e) => e.value.slice(e.selectionStart, e.selectionEnd))) === address && !/copiada/i.test(await panel.textContent()));
      } else {
        await panel.getByRole("button", { name: "Ligação copiada" }).waitFor();
        check(`${at}: a ligação da vista`, (await page.evaluate(() => navigator.clipboard.readText())) === address, address);
      }
      await s.context.close();
    }
  }

  async function checkAddress() {
    const s = await session("desktop", "light");
    const { page } = s;
    const asked = [];
    page.on("request", (r) => /search-[a-z]+\.json$/.test(r.url()) && asked.push(r.url()));
    for (const code of ["outro", "tabela-recentes", "__proto__", ""]) {
      await s.open(`/exportar/?conjunto=${code}`);
      await page.waitForTimeout(150);
      check(`/exportar/ «${code}»: nenhuma escolha`, (await page.locator("[name=conjunto]:checked").count()) === 0 && (await page.locator("[name=conjunto]").count()) === 6 && !(await page.locator("[data-pronto]").isVisible()) && asked.length === 0 &&
        (await page.locator("[data-espera]").innerText()).includes("Escolha um conjunto"), asked);
    }
    check("/exportar/: diz como exportar uma ficha, um caso ou uma pesquisa", /um titular, .*um caso ou uma pesquisa, abra essa página/.test(await page.locator("main").innerText()));
    check("/exportar/: no menu", (await page.locator(".nav a[aria-current=page]").innerText()) === "Exportar");
    check("/exportar/: nada do que ficou de fora", !/BibTeX|RIS\b|\bAPI\b|permanente|proposto|versão/i.test(await page.locator("main").innerText()));
    await s.context.close();

    const plain = await session("desktop", null, { javaScriptEnabled: false });
    for (const path of ["/", ENTITY_PAGE, "/politicos/", "/pesquisa/", "/exportar/"]) {
      await plain.open(path);
      const dead = plain.page.locator("[data-exportar-pagina], [data-painel-exportar], [data-painel-exportar] button");
      const seen = [];
      for (const e of await dead.all()) if (await e.isVisible()) seen.push(await e.evaluate((x) => x.outerHTML.slice(0, 60)));
      check(`sem JavaScript ${path}: nenhum botão morto`, (await dead.count()) > 0 && seen.length === 0, seen);
    }
    await plain.context.close();
  }

  /** By place in the index: the number itself is never written. */
  async function checkPersonal() {
    const at = INDEX.e.findIndex(([nif]) => isPersonal(nif) && rollup(`empresas/${nif}.json`).activity.perYear.some((y) => y.supplier.count > 0));
    const nif = INDEX.e[at][0];
    const s = await session("desktop", "dark");
    const { page } = s;
    const has = (text) => text.replace(/[\s.\-\u00a0]/g, "").includes(nif);
    await s.open(`/empresas/${nif}/`);
    await openPanel(page);
    const keys = await panelOf(page).locator("[name=conjunto]").evaluateAll((all) => all.map((e) => e.value));
    check("NIF pessoal: a página tem conjuntos", keys.length > 3, keys.length);
    for (const key of keys) {
      await pick(page, key);
      for (const format of Object.keys(FORMATS)) {
        const { text, name, said } = await take(page, format);
        check(`NIF pessoal, conjunto ${key} ${format}: nem no ficheiro, nem no nome, nem no painel`, !has(text) && !has(name) && !has(said.text.replace(said.citation, "")) && !has(said.citation.split(" http")[0]));
        check(`NIF pessoal, conjunto ${key} ${format}: sem montantes`, !/€|_eur\b/.test(text));
      }
    }
    await s.open(`/pesquisa/?q=${nif.replace(/(...)(...)/, "$1+$2+")}`);
    await page.waitForFunction(() => !/carregar/.test(document.querySelector("[data-resumo]").textContent));
    await openPanel(page);
    const said = await panelOf(page).evaluate((p) => { p.querySelector("[data-citacao]").textContent = p.querySelector("[data-citacao]").textContent.split(" http")[0]; return p.innerText; });
    check("NIF pessoal escrito na pesquisa: o painel não o repete", !has(said) && said.includes("número não mostrado"));
    // An invented number, beside another one and with other signs.
    for (const typed of ["2019 123 456 789", "123/456/789", "１２３４５６７８９"]) {
      await s.open(`/pesquisa/?q=${encodeURIComponent(typed)}`);
      await page.waitForFunction(() => !/carregar/.test(document.querySelector("[data-resumo]").textContent));
      await openPanel(page);
      const { text, citation } = await panelOf(page).evaluate((p) => ({ text: p.innerText, citation: p.querySelector("[data-citacao]").textContent }));
      const at = citation.lastIndexOf(" http");
      const repeats = (part) => part.normalize("NFKC").replace(/\D/g, "").includes("123456789");
      check(`«${typed}» na pesquisa: nem o painel nem a citação o repetem`, at > 0 && text.includes(citation) && !repeats(text.replace(citation, "")) && !repeats(citation.slice(0, at)) && [text.replace(citation, ""), citation.slice(0, at)].every((part) => part.includes("[número não mostrado]")), [text, citation]);
      check(`«${typed}» na pesquisa: o endereço guarda o que foi escrito`, new URL(citation.slice(at + 1)).searchParams.get("q") === typed, citation);
    }
    await s.context.close();
  }

  /* ──────────── Which year ──────────── */

  const FILED = "ano de registo no Portal BASE";
  const SIGNED = "ano de assinatura";

  /** Every built page: the supplier counts are by filing year; those of buyers, cases and the home by signing date. */
  function checkYearWords() {
    const pages = (folder) => readdirSync(join(DIST, folder), { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== "pagina").map((e) => [e.name, readFileSync(join(DIST, folder, e.name, "index.html"), "utf8")]);
    const alias = new Set(INDEX.a.map(([id]) => String(id)));
    const holders = pages("politicos").filter(([id]) => !alias.has(id));
    const wrong = holders.filter(([, text]) => text.includes(SIGNED)).map(([id]) => id);
    check(`titulares: nenhuma página diz «${SIGNED}»`, holders.length === INDEX.p.length && wrong.length === 0, [holders.length, wrong.length, wrong.slice(0, 5)]);
    const silent = holders.filter(([, text]) => !text.includes(`Contratos das entidades, por ${FILED}`)).map(([id]) => id);
    check("titulares: todas dizem de que ano são as contagens", silent.length === 0, [silent.length, silent.slice(0, 5)]);

    const others = [["início", readFileSync(join(DIST, "index.html"), "utf8")], ...pages("adjudicantes"), ...pages("findings")];
    const changed = others.filter(([, text]) => text.includes("ano de registo")).map(([name]) => name);
    check("início, adjudicantes e casos: nenhum fala do ano de registo", others.length === INDEX.b.length + 3 && changed.length === 0, [others.length, changed.slice(0, 5)]);
    const buyer = readFileSync(join(DIST, BUYER_PAGE, "index.html"), "utf8");
    check(`adjudicante: mantém «${SIGNED}»`, buyer.includes(`Contratos com entidades declaradas, por ${SIGNED}`) && buyer.includes(`, por ${SIGNED}.`));
  }

  /** Beside the counts and in the scope of the export, on every surface that has them. */
  async function checkYearSaid(size) {
    const s = await session(size, "light");
    const { page } = s;
    const at = `${s.label} ano das contagens`;
    const scope = async (key) => {
      if (!(await panelOf(page).isVisible())) await openPanel(page);
      if (key) await pick(page, key);
      return take(page, "json");
    };
    const seen = async (locator) => (await locator.isVisible()) && (await locator.innerText()).includes(FILED);

    // Two contracts filed under 2020, which the page of the entity lists without a signing date.
    const undated = rollup("empresas/509270573.json").activity.supplierTop;
    check(`${at}: os dois contratos não têm data de assinatura`, undated.length === 2 && undated.every((c) => !c.date), undated.map((c) => c.date));
    await s.open("/politicos/346/?tab=contratos");
    const name = `Contratos das entidades, por ${FILED}`;
    check(`${at}: contratos das entidades, no título`, (await page.locator("#tabela-contratos caption").textContent()).trim() === name);
    check(`${at}: contratos das entidades, na nota`, (await seen(page.locator("#contratos .ds-nota"))) && (await page.locator("#contratos .ds-nota").innerText()).includes("mesmo quando falta a data de assinatura"));
    const { whole, said } = await scope("tabela-contratos");
    check(`${at}: contratos das entidades, no ficheiro, na citação e no âmbito`, whole.conjunto.startsWith(`${name} · `) && said.citation.includes(` ${name}. `) && said.facts.Dados === name && said.facts["Âmbito"].includes(FILED), [whole.conjunto, said.citation, said.facts]);
    check(`${at}: a contagem fica`, whole.linhas.some((r) => r.entity.startsWith("ERT") && r.year === "2020" && r.contracts === 2), whole.linhas);

    await s.open(`${HOLDER_PAGE}?tab=empresas`);
    check(`${at}: entidades declaradas, na página`, await seen(page.locator("#empresas .ds-nota")));
    check(`${at}: entidades declaradas, no âmbito`, (await scope("tabela-entidades")).said.facts["Âmbito"].includes(FILED));
    for (const part of ["2", "4", "todas"]) {
      await s.open(`${HOLDER_PAGE}?sob=${part}`);
      const sentence = page.locator("#g-sob .g-frase:visible");
      check(`${at}: sobreposição «${part}», ao lado do gráfico`, (await sentence.count()) === 1 && (await seen(sentence)));
      const { facts } = (await scope("g-sob")).said;
      check(`${at}: sobreposição «${part}», no âmbito`, /^Só o que está desenhado no gráfico\. /.test(facts["Âmbito"]) && facts["Âmbito"].includes(FILED) && !facts["Âmbito"].includes(".."), facts);
      await page.keyboard.press("Escape");
    }

    await s.open("/pesquisa/?tipo=e&q=porto");
    await page.locator("[data-grupo=e] tbody tr").first().waitFor();
    check(`${at}: pesquisa em entidades, na página`, await seen(page.locator("[data-grupo=e] .ds-resultado-nota")));
    check(`${at}: pesquisa em entidades, no âmbito`, (await scope()).said.facts["Âmbito"].includes(FILED));
    await s.open("/empresas/");
    check(`${at}: lista de entidades, na página`, await seen(page.locator("main .ds-nota").first()));
    check(`${at}: lista de entidades, no âmbito`, (await scope()).said.facts["Âmbito"].includes(FILED));
    await s.open("/exportar/");
    check(`${at}: /exportar/ entidades, no âmbito`, (await scope("entidades")).said.facts["Âmbito"].includes(FILED));

    await s.open(`/findings/${CASE}/`);
    const { facts } = (await scope("g-sob")).said;
    check(`${at}: o âmbito de um caso não muda`, facts["Âmbito"] === "Só o que está desenhado no gráfico", facts);
    await s.context.close();
  }

  checkYearWords();
  for (const size of Object.keys(SIZES)) await checkYearSaid(size);
  await checkLists();
  await checkSearch();
  for (const size of Object.keys(SIZES)) {
    await checkPages(size);
    for (const theme of THEMES) await checkViewOf(size, theme);
  }
  await checkPublished();
  await checkNames();
  await checkFailures();
  await checkCopy();
  await checkAddress();
  await checkPersonal();
}

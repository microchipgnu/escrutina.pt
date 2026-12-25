/** Search page: what the address asks for, the two files behind it and what is said when one fails. */
import { readdirSync, readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";

export const routes = ["/pesquisa/"];

const SIZE = 100;
const PREVIEW = 5;
const TYPES = { p: "Titulares", e: "Entidades declaradas", b: "Adjudicantes", k: "Contratos", c: "Casos", d: "Declarações" };
/** The columns of each type. Only entities have an amount. */
const COLUMNS = {
  p: ["holder", "holderId", "office", "link", "entities", "suppliers"],
  e: ["entidade", "nif", "ligacao", "titulares", "contratos", "por_ano", "valor_eur"],
  b: ["adjudicante", "nif", "entidades"],
  k: ["contrato", "data", "adjudicante", "fornecedoras", "dados"],
  c: ["case", "holder", "entity", "extractedDate"],
  d: ["declarationId", "holder", "holderId"],
};
const LINKS = { A: "Participação social", B: "Gestão", C: "Atividade" };
/** A row is known by these cells: a declaration may be filed under two holders. */
const KEYS = { p: ["holderId"], e: ["entidade", "nif"], b: ["nif"], k: ["contrato"], c: ["case"], d: ["declarationId", "holderId"] };
const BASE = "https://www.base.gov.pt/Base4/pt/detalhe/?type=contratos&id=";
const INDEX_FILE = "**/search-index.json";
const CONTRACTS_FILE = "**/search-contracts.json";
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const bare = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const isPersonal = (nif) => /^(?:[1-4]|7[045]|8)/.test(nif);
const number = (text) => (text === "" ? null : Number(text.replace(/\D/g, "")));

export default async function pesquisa(kit) {
  const { ROOT, DIST, SIZES, THEMES, INDEX, STATS, DATED, CAPTURES, inWords, check, session, searchState, contrastReport, targetReport, overflowReport } = kit;
  const json = (path) => JSON.parse(readFileSync(path, "utf8"));
  const served = { index: json(join(DIST, "search-index.json")), contracts: json(join(DIST, "search-contracts.json")) };
  const entities = INDEX.e.map(([nif]) => json(join(ROOT, `datasets/rollups/empresas/${nif}.json`)));
  const contractsOf = entities.map(({ activity }) => activity.perYear.reduce((n, y) => n + y.supplier.count, 0));
  const cases = readdirSync(join(ROOT, "findings")).filter((f) => f.endsWith(".json")).map((f) => json(join(ROOT, "findings", f))).filter((f) => f.status === "published");
  const TOTALS = { p: INDEX.p.length, e: INDEX.e.length, b: INDEX.b.length, k: 37_667, c: cases.length, d: 10_583 };
  const day = INDEX.generatedAt.slice(0, 10);

  const box = (page) => page.locator("[data-pesquisa] input");
  const button = (page) => page.locator("[data-pesquisa] .pesquisa-botao");
  const settled = (page) => page.waitForFunction(() => !/carregar/.test(document.querySelector("[data-resumo]").textContent));
  const read = (page) => page.evaluate(() => {
    const seen = (e) => e.checkVisibility();
    const text = (e) => e?.textContent.replace(/\s+/g, " ").trim() ?? "";
    return {
      address: location.pathname + location.search,
      query: document.querySelector("[data-pesquisa] input").value,
      summary: text(document.querySelector("[data-resumo]")),
      marks: [...document.querySelectorAll("mark")].map((m) => [m.textContent, !!m.closest("[data-resumo]")]),
      dated: seen(document.querySelector(".ds-resumo .ds-fonte")),
      counts: Object.fromEntries([...document.querySelectorAll("button[data-tipo]")].map((c) => [c.dataset.tipo || "todos", c.querySelector("[data-conta]").textContent])),
      pressed: [...document.querySelectorAll("[data-resultados] [aria-pressed=true]")].map((c) => c.dataset.tipo ?? c.dataset.lig ?? "com"),
      order: document.querySelector("[data-ordem]").value,
      orders: [...document.querySelector("[data-ordem]").options].map((o) => o.value),
      groups: Object.fromEntries([...document.querySelectorAll("[data-grupo]")].filter(seen).map((g) => [g.dataset.grupo, {
        count: g.querySelector("h2 [data-conta]").textContent,
        columns: [...g.querySelectorAll("thead th")].map((th) => th.textContent),
        rows: [...g.querySelectorAll("tbody tr")].map((row) => ({
          cells: Object.fromEntries([...row.cells].map((c) => [c.dataset.coluna, c.dataset.valor ?? "série"])),
          text: text(row), why: text(row.querySelector(".ds-porque")), seen: seen(row), href: row.querySelector("a")?.getAttribute("href"),
        })),
        money: /€|valor_eur|valueEUR/i.test(g.innerHTML),
        stamp: [...g.querySelectorAll(".ds-fonte")].filter(seen).map(text).join(),
        more: [...g.querySelectorAll("[data-ver]")].filter(seen).map((a) => [text(a), a.getAttribute("href")])[0] ?? null,
        range: text(g.querySelector("[data-intervalo]")),
        fault: [...g.querySelectorAll("[data-falha]")].filter(seen).map((f) => text(f.querySelector("p"))).join(),
        note: text(g.querySelector(".ds-resultado-nota")),
      }])),
      fault: [...document.querySelectorAll("[data-falha=indice]")].filter(seen).map((f) => text(f.querySelector("p"))).join(),
      nothing: [...document.querySelectorAll("[data-nada]")].filter(seen).map((f) => text(f.querySelector("strong"))).join(),
      said: [...document.querySelectorAll("[data-fora]")].filter(seen).map(text).join(),
      outside: [...document.querySelectorAll("[data-fora]")].filter(seen).flatMap((f) => [...f.querySelectorAll("a")].map((a) => a.href)),
      pages: [...document.querySelectorAll("[data-paginas]")].filter(seen).map((n) => [text(n.querySelector("span")), ...[...n.querySelectorAll("a")].filter(seen).map((a) => a.rel)]).flat(),
      menu: [...document.querySelectorAll(".nav a[aria-current=page]")].map(text).join(),
    };
  });
  const surface = async (page, at) => {
    const contrast = await page.evaluate(contrastReport);
    check(`${at}: contraste AA`, contrast.count > 20 && contrast.low.length === 0, contrast.low);
    const targets = await page.evaluate(targetReport, "a, button, input, summary, select");
    check(`${at}: alvos de 44 px`, targets.count > 10 && targets.small.length === 0, targets.small);
    const overflow = await page.evaluate(overflowReport);
    check(`${at}: nada sai do ecrã`, overflow.page <= 0 && overflow.out.length === 0, overflow);
  };
  /** The view without the totals that need the contracts, which a new page reads only when they are asked for. */
  const view = ({ counts: { k: _, todos: __, ...counts }, ...rest }) => ({ ...rest, counts });
  /** Opens an address, waits for its files and reads the view. */
  const at = async (s, address) => {
    await s.open(address);
    await settled(s.page);
    return read(s.page);
  };
  const keysOf = (type, group) => group.rows.map(({ cells }) => KEYS[type].map((k) => cells[k]).join("|"));
  const ids = (now, type, key = KEYS[type][0]) => (now.groups[type]?.rows ?? []).map((r) => r.cells[key]);
  const submit = async (page, query) => {
    await box(page).fill(query);
    await page.keyboard.press("Escape");
    await button(page).click();
  };

  /** What `porto` finds, counted here over the published names. */
  const inName = (rows) => rows.filter(([, name]) => bare(name).includes("porto")).length;
  const byAlias = INDEX.e.filter(([, name], i) => !bare(name).includes("porto") && entities[i].declaredNames.some((alias) => bare(alias).includes("porto"))).length;
  const people = new Set(INDEX.p.filter(([, name]) => bare(name).includes("porto")).map(([id]) => id));
  const places = served.contracts.names.map((name) => bare(name).includes("porto"));
  const PORTO = {
    p: people.size, e: inName(INDEX.e) + byAlias, b: inName(INDEX.b), k: served.contracts.c.filter(([, , , ...parties]) => parties.some((i) => places[i])).length,
    c: cases.filter((c) => bare(`${c.politico.name} ${c.company.name}`).includes("porto")).length, d: served.index.explorer.declarations.filter((d) => people.has(d.holderId)).length,
  };

  async function checkGroups(size, theme) {
    const s = await session(size, theme);
    const { page } = s;
    for (const [query, wanted] of [["porto", PORTO], ["", TOTALS]]) {
      const name = `${s.label} pesquisa «${query}»`;
      const now = await at(s, query ? `/pesquisa/?q=${query}` : "/pesquisa/");
      const total = Object.values(wanted).reduce((a, b) => a + b, 0);
      check(`${name}: contagem de cada tipo`, Object.entries(wanted).every(([type, n]) => number(now.counts[type]) === n) && number(now.counts.todos) === total, [now.counts, wanted]);
      check(`${name}: grupos com resultados, pela ordem dos tipos`, same(Object.keys(now.groups), Object.keys(TYPES).filter((t) => wanted[t] > 0)), Object.keys(now.groups));
      check(`${name}: resumo com o total`, number(now.summary.split(" resultado")[0]) === total && now.dated, now.summary);
      check(`${name}: marcador só no termo do resumo`, same(now.marks, query ? [[query, true]] : []), now.marks);
      for (const [type, group] of Object.entries(now.groups)) {
        const own = `${name}, ${TYPES[type]}`;
        const shown = group.rows.filter((r) => r.seen).length;
        check(`${own}: total, primeiras linhas e «Ver»`, number(group.count) === wanted[type] && shown === Math.min(wanted[type], size === "phone" ? 3 : PREVIEW) &&
          number(group.more[0]) === wanted[type] && group.more[1] === `/pesquisa/?${query && `q=${query}&`}tipo=${type}`, [group.count, shown, group.more]);
        check(`${own}: colunas e dinheiro só em entidades`, group.rows.every((r) => same(Object.keys(r.cells), COLUMNS[type])) && group.money === (type === "e"), group.columns);
        const dates = cases.map((c) => c.generatedAt.slice(0, 10)).sort();
        check(`${own}: fonte e data`, group.stamp.includes("dados de") && group.stamp.includes(type === "c" ? inWords(dates[0].split("-")).replace(/\u00a0/g, " ") : DATED.replace(/\u00a0/g, " ")), group.stamp);
      }
      check(`${name}: diz que os contratos são só uma parte`, now.groups.k.note.startsWith("Só uma parte do Portal BASE"));
      check(`${name}: nenhum menu marcado`, now.menu === "", now.menu);
      await surface(page, name);
      if (query) await page.screenshot({ path: join(CAPTURES, `resultados-${size}-${theme}.png`), fullPage: true });
    }
    const alias = "Também declarada como «";
    const some = await at(s, "/pesquisa/?q=porto&tipo=e");
    const last = await at(s, "/pesquisa/?q=porto&tipo=e&page=2");
    const said = [...some.groups.e.rows, ...last.groups.e.rows].filter((r) => r.why);
    check(`${s.label} pesquisa «porto»: o nome alternativo que respondeu`, said.length === byAlias && said.every((r) => r.why.startsWith(alias) && bare(r.why).includes("porto")), said.length);
    await s.context.close();
  }

  /** Every page of a type, one after the other, by its own link. */
  async function checkEveryPage(size, theme, types) {
    const s = await session(size, theme);
    const { page } = s;
    const wanted = {
      p: INDEX.p.map(([id]) => String(id)), b: INDEX.b.map(([nif]) => nif), k: served.contracts.c.map(([id]) => String(id)), c: cases.map((c) => c.findingId),
      e: INDEX.e.map(([nif]) => `/empresas/${nif}/`), d: served.index.explorer.declarations.map((d) => `${d.id}|${d.holderId}`),
    };
    for (const type of types) {
      const name = `${s.label} /pesquisa/?tipo=${type}`;
      await at(s, `/pesquisa/?tipo=${type}`);
      const pages = await page.evaluate(({ type, keys }) => {
        const out = [];
        for (;;) {
          const rows = [...document.querySelectorAll(`[data-grupo=${type}] tbody tr`)];
          out.push({
            address: location.search,
            rows: rows.map((row) => (type === "e" ? row.querySelector("a").pathname : type === "c" ? row.querySelector("a").pathname.split("/")[2]
              : keys.map((k) => row.querySelector(`[data-coluna=${k}]`).dataset.valor).join("|"))),
            range: document.querySelector(`[data-grupo=${type}] [data-intervalo]`).textContent,
            amounts: type === "e" ? rows.map((row) => row.querySelector("[data-coluna=valor_eur]").textContent) : [],
          });
          const next = document.querySelector("[data-paginas] [rel=next]");
          if (next.hidden || next.closest("[hidden]")) return out;
          next.click();
        }
      }, { type, keys: KEYS[type] });
      const last = Math.ceil(TOTALS[type] / SIZE);
      check(`${name}: ${last} páginas de ${SIZE}, cada uma com o seu endereço`, pages.length === last && pages.every((p, i) => p.rows.length === (i + 1 < last ? SIZE : TOTALS[type] - SIZE * (last - 1)) &&
        p.address === `?tipo=${type}${i ? `&page=${i + 1}` : ""}` && number(p.range.split(" de ")[1]) === TOTALS[type]), [pages.length, pages.at(-1)]);
      const joined = pages.flatMap((p) => p.rows);
      const twice = pages.filter((p, i) => p.rows.some((row, j) => p.rows.indexOf(row) !== j || pages.slice(0, i).some((before) => before.rows.includes(row)))).map((p) => p.address);
      check(`${name}: nenhuma linha repetida`, twice.length === 0 && new Set(joined).size === joined.length, twice);
      check(`${name}: nenhuma linha em falta`, joined.length === wanted[type].length && same(joined.toSorted(), wanted[type].toSorted()), [joined.length, wanted[type].length]);
      if (type === "e") {
        const says = new Map(INDEX.e.map(([nif], i) => [`/empresas/${nif}/`, contractsOf[i] === 0 ? /^sem contratos$/ : isPersonal(nif) ? /^valor não mostrado$/ : /^[\d\s.,]+€$/]));
        check(`${name}: as palavras do valor, como em /empresas/`, pages.every((p) => p.rows.every((row, j) => says.get(row).test(p.amounts[j]))));
      }
      if (type === "k") {
        const dates = new Map(served.contracts.c.map(([id, date]) => [String(id), date ?? ""]));
        check(`${name}: do mais recente ao mais antigo, sem data no fim`, joined.every((id, i) => i === 0 || dates.get(id) <= dates.get(joined[i - 1])) && dates.get(joined.at(-1)) === "");
      }
    }
    await s.context.close();
  }

  /** Filters, order and page: in the address, after a reload and going Back. */
  async function checkAddress(size, theme) {
    const s = await session(size, theme, { permissions: ["clipboard-read", "clipboard-write"] });
    const { page } = s;
    const name = `${s.label} pesquisa, endereço`;
    // Whoever has a personal number has no value to go by, and shows none.
    const entityRows = INDEX.e.map(([nif, title, value, , code], i) => ({ href: `/empresas/${nif}/`, title, value: isPersonal(nif) ? 0 : value, code, contracts: contractsOf[i] }));
    const chosen = (codes) => entityRows.filter((r) => codes.includes(r.code) && r.contracts > 0);
    const filters = async () => {
      if (size === "phone" && (await page.locator("[data-abre-filtros]").getAttribute("aria-expanded")) === "false") await page.locator("[data-abre-filtros]").click();
    };
    const type = (code) => (size === "phone" ? page.locator("[data-escolhe-tipo]").selectOption(code) : page.locator(`button[data-tipo="${code}"]`).click());
    await at(s, "/pesquisa/");
    await type("e");
    await filters();
    await page.locator("[data-lig=C]").click();
    await page.locator("[data-lig=B]").click();
    await page.locator("[data-com]").click();
    await page.locator("[data-ordem]").selectOption("valor");
    const first = await read(page);
    check(`${name}: cada escolha fica no endereço`, first.address === "/pesquisa/?tipo=e&lig=B,C&com=1&ord=valor" && same(first.pressed.toSorted(), ["B", "C", "com", "e"]), [first.address, first.pressed]);
    await page.locator("[data-paginas] [rel=next]").click();
    const wanted = chosen(["B", "C"]);
    const second = await read(page);
    const byValue = wanted.toSorted((a, b) => b.value - a.value).map((r) => r.value);
    check(`${name}: página 2, por valor`, second.address === `${first.address}&page=2` && number(second.counts.e) === wanted.length &&
      same(second.groups.e.rows.map((r) => Number(r.cells.valor_eur)), byValue.slice(SIZE, 2 * SIZE)) && second.groups.e.rows.every((r) => [LINKS.B, LINKS.C].includes(r.cells.ligacao)), [second.address, second.counts.e, wanted.length]);
    check(`${name}: o foco passa ao resumo`, await page.evaluate(() => document.activeElement.matches("[data-resumo]")));
    await page.reload();
    await settled(page);
    check(`${name}: recarregar repõe a vista`, same(view(await read(page)), view(second)));
    await filters();
    await page.locator("[data-lig=C]").click();
    const less = await read(page);
    check(`${name}: mudar um filtro volta à página 1`, less.address === "/pesquisa/?tipo=e&lig=B&com=1&ord=valor" && number(less.counts.e) === chosen(["B"]).length, less.address);
    await page.goBack();
    check(`${name}: recuar repõe filtros, ordem e página`, same(view(await read(page)), view(second)), page.url());
    await submit(page, "porto");
    const other = await read(page);
    check(`${name}: pesquisar mantém os filtros e volta à página 1`, other.address === "/pesquisa/?q=porto&tipo=e&lig=B,C&com=1&ord=valor", other.address);
    await s.open("/about/");
    await page.goBack();
    await settled(page);
    check(`${name}: voltar de outra página`, same(view(await read(page)), view(other)), page.url());

    await page.locator("[data-partilhar]").click();
    await page.getByRole("button", { name: "Ligação copiada" }).waitFor();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    const guest = await session(size === "phone" ? "desktop" : "phone", null);
    await guest.page.goto(link, { waitUntil: "load" });
    await settled(guest.page);
    const there = await read(guest.page);
    check(`${name}: a ligação copiada mostra o mesmo noutro ecrã`, there.address === other.address && same(ids(there, "e"), ids(other, "e")), link);
    await guest.context.close();
    await page.evaluate(() => (navigator.clipboard.writeText = () => Promise.reject(new Error("recusado"))));
    await page.waitForFunction(() => document.querySelector("[data-partilhar]").textContent === "Partilhar pesquisa");
    await page.locator("[data-partilhar]").click();
    const manual = page.locator("[data-ligacao] input");
    await manual.waitFor();
    check(`${name}: sem acesso à cópia, a ligação fica à mão`, (await manual.inputValue()) === page.url() && !(await page.getByRole("button", { name: "Ligação copiada" }).isVisible()));
    await surface(page, `${name}, com filtros abertos`);

    // Under every type the link class counts holders and entities only.
    for (const [codes, com] of [["A", 0], ["B,C", 0], ["A,B,C", 1], ["", 1]]) {
      const now = await at(s, `/pesquisa/?lig=${codes}&com=${com}`);
      const list = codes.split(",").filter(Boolean);
      const p = INDEX.p.filter(([, , , , , code, suppliers]) => (!list.length || (suppliers > 0 && list.includes(code))) && (!com || suppliers > 0)).length;
      const e = entityRows.filter((r) => (!list.length || list.includes(r.code)) && (!com || r.contracts > 0)).length;
      const all = p + e + (list.length ? 0 : TOTALS.b + TOTALS.k + TOTALS.c + TOTALS.d);
      check(`${name}: lig=${codes} com=${com}`, number(now.counts.p) === p && number(now.counts.e) === e && number(now.counts.todos) === all && number(now.summary) === all &&
        same(Object.keys(now.groups), list.length ? ["p", "e"] : Object.keys(TYPES)), [now.counts, p, e, now.summary]);
    }
    await s.context.close();
  }

  /** By value, the last amount is the 0 € of an organisation with one contract; after it, who has none, by name. */
  async function checkValueOrder(size, theme) {
    const s = await session(size, theme);
    const { page } = s;
    const LAST = "/empresas/511025971/";
    const facts = new Map(INDEX.e.map(([nif, title], i) => [`/empresas/${nif}/`, { title, says: contractsOf[i] === 0 ? "sem contratos" : isPersonal(nif) ? "valor não mostrado" : null }]));
    const withAmount = [...facts.values()].filter((f) => f.says === null).length;
    const names = new Intl.Collator("pt", { numeric: true });
    for (const [more, total] of [["", TOTALS.e], ["&com=1", contractsOf.filter((n) => n > 0).length]]) {
      const name = `${s.label} pesquisa por valor${more}`;
      const own = Math.ceil(withAmount / SIZE);
      await at(s, `/pesquisa/?tipo=e${more}&ord=valor&page=${own}`);
      // The keys stay as text: an empty one is not a zero.
      const rows = await page.locator("[data-grupo=e] tbody tr").evaluateAll((all) => all.map((row) => {
        const cell = row.querySelector("[data-coluna=valor_eur]");
        return { href: row.querySelector("a").pathname, key: cell.dataset.valor, text: cell.innerText.replace(/\s+/g, " ").trim() };
      }));
      const cut = withAmount - SIZE * (own - 1);
      const [amounts, none] = [rows.slice(0, cut), rows.slice(cut)];
      const last = amounts.at(-1);
      check(`${name}: o último montante é 0 €`, last.href === LAST && last.key === "0" && last.text === "0 €", [last.key, last.text]);
      check(`${name}: até aí, só montantes, do maior ao menor`, amounts.every((r, i) => r.key !== "" && r.text.endsWith("€") && (i === 0 || Number(r.key) <= Number(amounts[i - 1].key))), amounts.map((r) => r.key));
      check(`${name}: depois, só quem não tem montante, por nome`, none.length === Math.min(SIZE * own, total) - withAmount && none.length > 0 &&
        none.every((r, i) => r.key === "" && r.text === facts.get(r.href).says && (i === 0 || names.compare(facts.get(none[i - 1].href).title, facts.get(r.href).title) <= 0)), none.map((r) => [r.key, r.text]));
    }
    await s.context.close();
  }

  /** Many prefixes and no number: words like any others, and the page does not stop. */
  async function checkRepeatedPrefix(size, theme) {
    const s = await session(size, theme);
    const one = await at(s, "/pesquisa/?q=base&tipo=e");
    const from = performance.now();
    const many = await at(s, `/pesquisa/?q=${encodeURIComponent(Array(39).fill("base").join(" "))}&tipo=e`);
    const took = Math.round(performance.now() - from);
    check(`${s.label} pesquisa com 39 prefixos repetidos: responde logo, como texto`, took < 5000 && number(many.counts.e) === number(one.counts.e) && number(one.counts.e) > 0 && many.outside.length === 0, [took, many.counts.e, one.counts.e]);
    await s.context.close();
  }

  async function checkInvalid(size, theme) {
    const s = await session(size, theme);
    for (const [asked, wanted, order, pressed] of [
      ["?tipo=z&lig=Q&com=7&ord=xx&page=-3", "", "rel", [""]],
      ["?tipo=p&ord=valor&page=0", "?tipo=p", "rel", ["p"]],
      ["?tipo=e&lig=c,Q,B&page=1.5", "?tipo=e&lig=B", "rel", ["e", "B"]],
      ["?tipo=b&lig=A&com=1&ord=lig&page=9999", "?tipo=b&ord=lig&page=21", "lig", ["b"]],
      ["?tipo=k&ord=valor&page=99999999999999999999", "?tipo=k", "rel", ["k"]],
      ["?tipo=e&page=9999", "?tipo=e&page=58", "rel", ["e"]],
      ["?ord=valor&page=4", "", "rel", [""]],
      ["?q=%20%20porto%20%20&tipo=d&page=7", "?q=porto&tipo=d", "rel", ["d"]],
    ]) {
      const now = await at(s, `/pesquisa/${asked}`);
      check(`${s.label} pesquisa ${asked}: o mais próximo que existe`, now.address === `/pesquisa/${wanted}` && now.order === order && same(now.pressed, pressed) && Object.keys(now.groups).length > 0 &&
        now.orders.includes("valor") === asked.includes("tipo=e"), [now.address, now.order, now.pressed, now.orders]);
    }
    await s.context.close();
  }

  async function checkNumbers(size, theme) {
    const s = await session(size, theme);
    const { page } = s;
    const name = (query) => `${s.label} pesquisa «${query}»`;
    const ask = (query, more = "") => at(s, `/pesquisa/?q=${encodeURIComponent(query)}${more}`);

    for (const pair of [["4968", "6029"], ["5011", "6034"]]) {
      const [, title, office] = INDEX.p.find(([id]) => String(id) === pair[0]);
      const now = await ask(title.split(" ").reverse().join(" ").toUpperCase());
      check(`${s.label} pesquisa ${pair}: o mesmo nome, dois titulares com cargo e n.º`, same(ids(now, "p"), pair) && now.groups.p.rows.every((r) => r.cells.holder === title && r.cells.office === office && r.text.includes(r.cells.holderId)), ids(now, "p"));
    }

    for (const query of ["5204", "EpT 5204", "ept 5 204"]) {
      const now = await ask(query);
      check(`${name(query)}: titular, e declaração de outra pessoa`, same(ids(now, "p"), ["5204"]) && same(now.groups.d.rows.map((r) => [r.cells.declarationId, r.cells.holderId]), [["5204", "5708"]]) &&
        now.groups.p.rows[0].why === "5204 é o n.º de titular na EpT" && now.groups.d.rows[0].why === "5204 é o n.º da declaração na EpT" && now.summary.startsWith("2 resultados"), now.groups);
      check(`${name(query)}: contrato no Portal BASE só sem o prefixo`, same(now.outside, query === "5204" ? [`${BASE}5204`] : []), now.outside);
    }
    await page.screenshot({ path: join(CAPTURES, `resultados-5204-${size}-${theme}.png`), fullPage: true });
    for (const [other, kept] of INDEX.a) {
      const now = await ask(String(other));
      check(`${name(other)}: leva a ${kept}`, same(ids(now, "p"), [String(kept)]) && now.groups.p.rows[0].href === `/politicos/${kept}/` && now.groups.p.rows[0].why.includes(String(other)), ids(now, "p"));
    }
    const filed = await ask("declaração 12834");
    check(`${name("declaração 12834")}: uma linha por titular`, filed.groups.d.rows.length === 2 && new Set(ids(filed, "d", "holderId")).size === 2 && !("p" in filed.groups));
    for (const query of ["501082522", "501 082 522", "NIF 501 082 522"]) {
      const now = await ask(query);
      check(`${name(query)}: a entidade`, same(ids(now, "e", "nif"), ["501082522"]) && now.outside.length === 0, now.outside);
    }
    const zero = await ask("511025971", "&tipo=e&com=1");
    check(`${name("511025971")}: um contrato a zero euros conta como contrato`, zero.summary.startsWith("1 resultado para") && zero.groups.e.rows[0].cells.contratos === "1" && zero.groups.e.rows[0].cells.valor_eur === "0", zero.summary);

    const { c, names } = served.contracts;
    const undated = c.find(([, date]) => date === null);
    const two = c.find((row) => row.length > 5);
    for (const [row, what] of [[undated, "sem data"], [two, "com duas fornecedoras"], [c.find(([id]) => id === 9327388), "citado num caso"]]) {
      const now = await ask(`BASE ${row[0]}`);
      const [found] = now.groups.k?.rows ?? [];
      check(`${s.label} pesquisa, contrato ${row[0]}, ${what}`, now.summary.startsWith("1 resultado para") && found.href === `${BASE}${row[0]}` && found.cells.data === (row[1] ?? "") &&
        found.text.includes("sem data de assinatura") === (row[1] === null) && row.slice(4).every((i) => found.cells.fornecedoras.includes(names[i])) && found.cells.adjudicante === names[row[3]], found);
      check(`${s.label} pesquisa, contrato ${row[0]}: ligação exata`, same(now.outside, [`${BASE}${row[0]}`]), now.outside);
    }
    const missing = await ask("BASE 77");
    check(`${name("BASE 77")}: fora da lista, com a ligação e sem inventar`, missing.nothing.startsWith("Nenhum resultado para «BASE 77»") && same(missing.outside, [`${BASE}77`]) && missing.summary.startsWith("0 resultados"), missing);
    await surface(page, name("BASE 77"));

    // Listed, whatever a filter hides: nothing is said of it as if it were not.
    for (const [address, of] of [["q=501082522&tipo=e&lig=A", "entidade de outro tipo"], ["q=500002274&tipo=e&com=1", "entidade sem contratos"], ["q=500002274&com=1", "entidade sem contratos"], ["q=501442600&tipo=p", "adjudicante"]]) {
      const now = await at(s, `/pesquisa/?${address}`);
      check(`${s.label} pesquisa ${address}: ${of}, não está fora das listas`, now.summary.startsWith("0 resultados") && now.outside.length === 0 && !now.said, [now.summary, now.said]);
    }
    const free = ["599999999", "599999998", "599999997"].find((nif) => ![...INDEX.e, ...INDEX.b].some(([own]) => own === nif));
    const unlisted = await ask(free);
    check(`${name(free)}: fora das listas, com a ligação`, unlisted.said.startsWith(`NIF ${free}, fora destas listas`) && unlisted.outside.length === 2, unlisted.said);
    for (const { findingId } of cases) {
      const now = await ask(findingId);
      check(`${name(findingId)}: o caso`, now.summary.startsWith("1 resultado para") && now.groups.c.rows[0].href === `/findings/${findingId}/` && now.groups.c.rows[0].why === "É o identificador deste caso", now.summary);
    }
    const long = `${"a".repeat(199)}\u{1F600}`;
    const cut = await ask(`${long}b`);
    check(`${s.label} pesquisa longa: cortada entre caracteres, com resposta`, cut.summary.startsWith("0 resultados") && cut.address === `/pesquisa/?q=${encodeURIComponent(long)}`, cut.summary);

    const [personal] = INDEX.e.find(([nif]) => nif.startsWith("74"));
    const hidden = await ask(personal);
    check(`${s.label} pesquisa por um NIF pessoal: nada`, number(hidden.summary.split(" ")[0]) === 0 && Object.keys(hidden.groups).length === 0 && hidden.outside.every((href) => href.includes("type=contratos")));
    const [, title] = INDEX.e.find(([nif]) => nif === personal);
    const shown = await ask(title);
    check(`${s.label} pesquisa por nome com NIF pessoal: a linha sem o número`, shown.groups.e.rows.some((r) => r.href === `/empresas/${personal}/` && r.cells.nif === "" && !r.text.includes(personal)));

    const contracts = await at(s, "/pesquisa/?tipo=k");
    check(`${s.label} Contratos no menu: página atual`, contracts.menu === "Contratos" && contracts.orders.length === 2 && !contracts.groups.k.money, contracts.menu);
    await surface(page, `${s.label} /pesquisa/?tipo=k`);
    await s.context.close();
  }

  /** Under Contratos a number has its link to Portal BASE, whatever else it is and whichever file was read. In Todos a listed NIF has none. */
  async function checkContractNumbers(size, theme) {
    // In Contratos the summary does not wait for the index, and what is outside the lists does.
    const whole = async (s, address) => {
      await s.open(address);
      await settled(s.page);
      await s.page.waitForFunction(() => document.querySelector("button[data-tipo=p] [data-conta]").textContent !== "" || !document.querySelector("[data-falha=indice]").hidden);
      return read(s.page);
    };
    const LISTED = ["501082522", "501442600", "511025971"];
    const CONTROL = "987654321";
    for (const [what, path] of [["tudo lido", null], ["índice 503", INDEX_FILE], ["contratos 503", CONTRACTS_FILE]]) {
      const s = await session(size, theme);
      const { page } = s;
      if (path) await page.route(path, (route) => route.fulfill({ status: 503, body: "" }));
      for (const nif of [...LISTED, CONTROL]) {
        const name = `${s.label} pesquisa «${nif}», ${what}`;
        const isUnlisted = nif === CONTROL && path !== INDEX_FILE;
        const now = await whole(s, `/pesquisa/?q=${nif}&tipo=k`);
        check(`${name}, em Contratos: a ligação exata`, now.outside.includes(`${BASE}${nif}`) && now.said.includes(`${nif} como n.º de contrato`), now.said);
        check(`${name}, em Contratos: fora das listas só o que está fora`, now.said.includes("fora destas listas") === isUnlisted && now.outside.length === (isUnlisted ? 2 : 1), now.said);
        check(`${name}, em Contratos: ${path === CONTRACTS_FILE ? "por ler, sem zero" : "nada nesta parte do Portal BASE"}`, path === CONTRACTS_FILE
          ? !now.nothing && now.groups.k.fault !== "" && !/(?<!\d)0 resultados/.test(now.summary)
          : now.nothing === `Nenhum resultado para «${nif}» nos contratos desta pesquisa, só uma parte do Portal BASE.` && now.summary.startsWith("0 resultados"), [now.nothing, now.summary]);
        if (nif === LISTED[0]) {
          await surface(page, `${name}, em Contratos`);
          if (!path) await page.screenshot({ path: join(CAPTURES, `resultados-contrato-${size}-${theme}.png`), fullPage: true });
        }
        const all = await whole(s, `/pesquisa/?q=${nif}`);
        check(`${name}, em Todos: ${isUnlisted ? "as duas ligações" : "nenhuma"}`, all.outside.length === (isUnlisted ? 2 : 0) && all.said.includes("fora destas listas") === isUnlisted, all.said);
      }
      await s.context.close();
    }
  }

  /** The files: one request each, only when needed, and what is said while they are read. */
  async function checkLate(size, theme) {
    const s = await session(size, theme);
    const { page } = s;
    const name = `${s.label} pesquisa, leitura`;
    const asked = { index: 0, contracts: 0 };
    let holding = {};
    const hold = (file) => { let release; const wait = new Promise((done) => (release = done)); holding[file] = wait; return release; };
    await page.route(INDEX_FILE, async (route) => { asked.index++; await holding.index; await route.continue(); });
    await page.route(CONTRACTS_FILE, async (route) => { asked.contracts++; await holding.contracts; await route.continue(); });

    let releaseIndex = hold("index");
    let releaseContracts = hold("contracts");
    await s.open("/pesquisa/?q=porto");
    const waiting = await read(page);
    check(`${name}: a carregar, sem zeros`, waiting.summary.startsWith("A carregar") && Object.values(waiting.counts).every((n) => n === "") && !waiting.nothing && !waiting.dated, waiting);
    await box(page).fill("Marina Sola");
    await page.keyboard.press("Escape");
    await button(page).click();
    releaseIndex();
    await page.locator("[data-grupo=p] tbody tr").first().waitFor();
    const partial = await read(page);
    check(`${name}: a resposta tardia serve a pesquisa mais recente`, partial.address === "/pesquisa/?q=Marina%20Sola" && partial.groups.p.rows.length === 2 && partial.groups.p.rows.every((r) => bare(r.cells.holder).includes("marina")) && partial.marks[0][0] === "Marina Sola", partial.address);
    check(`${name}: contratos por chegar não são zero`, partial.summary.includes("contratos a carregar") && partial.counts.k === "" && partial.counts.todos === "" && partial.groups.k.range.startsWith("A carregar"), partial.summary);
    const holders = size === "phone" ? () => page.locator("[data-escolhe-tipo]").selectOption("p") : () => page.locator("button[data-tipo=p]").click();
    await holders();
    releaseContracts();
    await page.waitForFunction(() => document.querySelector("button[data-tipo=k] [data-conta]").textContent !== "");
    const after = await read(page);
    check(`${name}: contratos tardios não mudam a vista`, after.address === "/pesquisa/?q=Marina%20Sola&tipo=p" && same(Object.keys(after.groups), ["p"]) && after.groups.p.rows.length === 2, after.address);
    await submit(page, "porto");
    await submit(page, "lisboa");
    check(`${name}: um só pedido de cada ficheiro`, asked.index === 1 && asked.contracts === 1, asked);

    holding = {};
    asked.contracts = 0;
    await at(s, "/pesquisa/?q=porto&tipo=e");
    await at(s, "/pesquisa/?q=porto&lig=A");
    check(`${name}: contratos só quando são pedidos`, asked.contracts === 0, asked);
    await s.context.close();
  }

  const change = (file, key, rows) => ({ ...served[file], [key]: rows });
  const explorer = (part) => ({ ...served.index, explorer: { ...served.index.explorer, ...part } });
  const [firstRow, ...otherRows] = served.contracts.c;
  const [firstEntity, ...otherEntities] = served.index.explorer.entities;
  const FAULTS = {
    index: {
      "erro 503": null,
      "sem os dados da pesquisa": INDEX,
      "sem a lista de casos": explorer({ cases: undefined }),
      "entidades a menos": explorer({ entities: otherEntities }),
      "contagem negativa": explorer({ entities: [{ ...firstEntity, byYear: [[2020, -1]] }, ...otherEntities] }),
      "titular com três campos": change("index", "p", served.index.p.map((row, i) => (i ? row : row.slice(0, 3)))),
      "declaração em texto": explorer({ declarations: [{ id: "5204", holderId: 5708 }] }),
      "caso repetido": explorer({ cases: [...served.index.explorer.cases, served.index.explorer.cases[0]] }),
      "declaração repetida no mesmo titular": explorer({ declarations: [...served.index.explorer.declarations, served.index.explorer.declarations[0]] }),
      "sem declarações": explorer({ declarations: [] }),
      "sem adjudicantes": change("index", "b", []),
      "ano repetido": explorer({ entities: [{ ...firstEntity, byYear: [...firstEntity.byYear, firstEntity.byYear[0]] }, ...otherEntities] }),
      "adjudicante repetido": change("index", "b", [...served.index.b, served.index.b[0]]),
      "montante junto de um NIF pessoal": change("index", "e", served.index.e.map((row) => (isPersonal(row[0]) ? row.with(2, 5) : row))),
    },
    contracts: {
      "erro 503": null,
      "sem a lista": change("contracts", "c", undefined),
      "linha curta": change("contracts", "c", [firstRow.slice(0, 4), ...otherRows]),
      "n.º negativo": change("contracts", "c", [firstRow.with(0, -firstRow[0]), ...otherRows]),
      "data que não é data": change("contracts", "c", [firstRow.with(1, 2020), ...otherRows]),
      "nome que não existe": change("contracts", "c", [firstRow.with(4, 1e6), ...otherRows]),
      "fornecedora repetida": change("contracts", "c", [[...firstRow, firstRow[4]], ...otherRows]),
    },
  };

  /** One file fails: said, never as zero, and the other one still answers. A retry reads what is in the box. */
  async function checkFaults(size, theme) {
    for (const [file, path] of [["index", INDEX_FILE], ["contracts", CONTRACTS_FILE]]) {
      const cases = { ...FAULTS[file], "de outro dia": { ...served[file], generatedAt: "2020-01-01T00:00:00.000Z" } };
      for (const [fault, body] of Object.entries(cases)) {
        const s = await session(size, theme);
        const { page } = s;
        const name = `${s.label} pesquisa, ${file === "index" ? "índice" : "contratos"} ${fault}`;
        await page.route(path, (route) => (body ? route.fulfill({ json: body }) : route.fulfill({ status: 503, body: "" })));
        const now = await at(s, "/pesquisa/?q=porto");
        const said = fault === "de outro dia" ? `não é de ${inWords(day.split("-")).replace(/\u00a0/g, " ")}` : "Não foi possível ler";
        if (file === "contracts") {
          check(`${name}: o grupo diz que não foi lido`, now.groups.k.fault.includes(said) && now.groups.k.count === "" && now.counts.k === "" && now.counts.todos === "" && now.groups.k.rows.length === 0 && !now.groups.k.stamp, now.groups.k);
          check(`${name}: os outros tipos respondem`, ["p", "e", "b", "d"].every((t) => number(now.groups[t].count) === PORTO[t]) && now.summary.includes("contratos por ler") && !now.fault, now.summary);
        } else {
          check(`${name}: é avisado, sem zeros`, now.fault.includes(said) && ["p", "e", "b", "c", "d", "todos"].every((t) => now.counts[t] === "") && !now.nothing && !/^0 |\b0 resultados/.test(now.summary), [now.fault, now.counts, now.summary]);
          check(`${name}: os contratos respondem`, same(Object.keys(now.groups), ["k"]) && number(now.groups.k.count) === PORTO.k, Object.keys(now.groups));
        }
        if (fault === "erro 503") {
          await surface(page, name);
          await page.screenshot({ path: join(CAPTURES, `resultados-falha-${file}-${size}-${theme}.png`), fullPage: true });
          if (file === "contracts") {
            const alone = await at(s, "/pesquisa/?q=porto&tipo=k");
            check(`${name}: só contratos, também não é zero`, alone.groups.k.fault.includes(said) && !alone.nothing && !/\d/.test(alone.summary.replace("«porto»", "")), alone.summary);
            await at(s, "/pesquisa/?q=porto");
          }
        }
        await page.unroute(path);
        await box(page).fill("Marina Sola");
        await page.keyboard.press("Escape");
        const retry = page.locator("[data-tentar]").filter({ visible: true });
        await retry.focus();
        await page.keyboard.press("Enter");
        await page.waitForFunction(() => document.querySelector("button[data-tipo=k] [data-conta]").textContent && document.querySelector("button[data-tipo=p] [data-conta]").textContent);
        const again = await read(page);
        check(`${name}: tentar de novo responde ao que está escrito`, again.address === "/pesquisa/?q=Marina%20Sola" && again.groups.p.rows.length === 2 && !again.fault && !again.groups.k?.fault && again.counts.todos !== "", again.address);
        check(`${name}: o foco fica na página`, await page.evaluate(() => document.activeElement.matches("[data-resumo]")));
        await s.context.close();
      }
    }
  }

  /** One file has not answered well: what was found is told, and nothing found is never «0 resultados». */
  async function checkUnread(size, theme) {
    const TERMS = { porto: true, "EpT 5204": false, "Marina Sola": false };
    for (const [file, path] of [["index", INDEX_FILE], ["contracts", CONTRACTS_FILE]]) {
      for (const [state, late] of [["a carregar", "a carregar"], ["falhou", "por ler"], ["de outro dia", "por ler"]]) {
        const s = await session(size, theme);
        const { page } = s;
        let release;
        const wait = new Promise((done) => (release = done));
        await page.route(path, async (route) => {
          if (state === "falhou") return route.fulfill({ status: 503, body: "" });
          if (state === "de outro dia") return route.fulfill({ json: { ...served[file], generatedAt: "2020-01-01T00:00:00.000Z" } });
          await wait;
          return route.continue();
        });
        const answered = file === "index" ? "k" : "p";
        const open = async (query) => {
          await s.open(`/pesquisa/?q=${encodeURIComponent(query)}`);
          await page.waitForFunction(({ type, late }) => document.querySelector(`button[data-tipo=${type}] [data-conta]`).textContent !== "" && document.querySelector("[data-resumo]").textContent.includes(late), { type: answered, late });
          return read(page);
        };
        for (const [query, inContracts] of Object.entries(TERMS)) {
          const now = await open(query);
          const name = `${s.label} pesquisa «${query}», ${file === "index" ? "índice" : "contratos"} ${state}`;
          const some = file === "contracts" || inContracts;
          check(`${name}: ${some ? "o que já se encontrou" : "nada encontrado até agora, sem zero"}`, (some ? number(now.summary.split(" resultado")[0]) > 0 : now.summary.startsWith(`Nada encontrado no que foi lido até agora para «${query}»`)) &&
            !/(?<!\d)0 resultados/.test(now.summary) && now.summary.endsWith(file === "index" ? `os outros tipos ${late}` : `contratos ${late}`) && !now.nothing, now.summary);
        }
        const none = await open("palavra inexistente");
        check(`${s.label} pesquisa sem resposta, ${file} ${state}: também não é zero`, none.summary.startsWith("Nada encontrado no que foi lido até agora") && !none.nothing, none.summary);
        for (const nif of file === "index" ? ["501082522", "501442600", "999999990"] : []) {
          const now = await open(nif);
          check(`${s.label} pesquisa «${nif}», índice ${state}: nada se diz do NIF`, now.outside.length === 0 && !now.said, now.said);
        }
        release();
        await s.context.close();
      }
    }
    const s = await session(size, theme);
    const now = await at(s, "/pesquisa/?q=palavra inexistente");
    check(`${s.label} pesquisa sem resposta, tudo lido: 0 resultados`, now.summary.startsWith("0 resultados") && now.nothing !== "", now.summary);
    await s.context.close();
  }

  /** A row that the guard of person-guard.ts refuses: no table of that file, its notice, and a retry that answers. */
  async function checkGuard(size, theme) {
    const { p, explorer: { cases: own } } = served.index;
    const [holderId] = p[0];
    const holder = (cell, text) => change("index", "p", p.map((row) => (row[0] === holderId ? row.with(cell, text) : row)));
    const found = served.index.explorer.declarations.find((d) => d.holderId === holderId);
    for (const [what, body, address, type] of [
      ["cargo de titular", holder(2, "Cargo · 5 euros"), `/pesquisa/?q=EpT ${holderId}`, "p"],
      ["cargo de titular, num só tipo", change("index", "p", p.map((row) => row.with(2, "Cargo · 5 €"))), "/pesquisa/?tipo=p", "p"],
      ["título de caso", explorer({ cases: own.map((c, i) => (i ? c : { ...c, title: "5 euros" })) }), "/pesquisa/?tipo=c", "c"],
      ["título de caso, em todos os tipos", explorer({ cases: own.map((c, i) => (i ? c : { ...c, title: "5 euros" })) }), "/pesquisa/", "c"],
      ["nome numa declaração", holder(1, "Ana · 5 euros"), `/pesquisa/?q=declaração ${found.id}&tipo=d`, "d"],
    ]) {
      const s = await session(size, theme);
      const { page } = s;
      const name = `${s.label} pesquisa, montante em ${what}`;
      await page.route(INDEX_FILE, (route) => route.fulfill({ json: body }));
      const now = await at(s, address);
      const main = await page.locator("[data-resultados]").innerHTML();
      check(`${name}: aviso do índice, nenhuma tabela dele`, now.fault === "Não foi possível ler o índice de pesquisa." && Object.keys(now.groups).every((t) => t === "k") && now.counts[type] === "" && !/5 (?:euros|€)/.test(main), [now.fault, Object.keys(now.groups), now.summary]);
      check(`${name}: não fica a carregar nem dá zero`, !/carregar|(?<!\d)0 resultados/.test(now.summary) && !now.nothing, now.summary);
      if (address === "/pesquisa/") check(`${name}: os contratos respondem`, number(now.counts.k) === TOTALS.k && now.groups.k.rows.length === PREVIEW, now.counts);
      await page.unroute(INDEX_FILE);
      await page.locator("[data-tentar]").filter({ visible: true }).click();
      await page.locator(`[data-grupo=${type}] tbody tr`).first().waitFor();
      const again = await read(page);
      check(`${name}: tentar de novo mostra a tabela`, !again.fault && again.groups[type].rows.length > 0, again.fault);
      await s.context.close();
    }
  }

  /** The box and the results page have one index: what one of them refused is not in the other, whoever asks for the new one. */
  async function checkOneIndex(size, theme) {
    const { p } = served.index;
    const [holderId, title, office] = p[0];
    const holder = (cell, text) => change("index", "p", p.map((row) => (row[0] === holderId ? row.with(cell, text) : row)));
    const list = (page) => page.locator(".pesquisa-lista");
    const boxRetry = (page) => page.locator(".pesquisa-aviso button");
    const pageRetry = (page) => page.locator("[data-falha=indice] [data-tentar]");
    const ask = async (page, query) => {
      await box(page).fill("");
      await box(page).fill(query);
      await page.locator("[role=option], .pesquisa-aviso button").filter({ visible: true }).first().waitFor();
    };
    /** Serves `state.body`, or the real file without one. */
    const serveIndex = async (page) => {
      const state = { body: null, asked: 0 };
      await page.route(INDEX_FILE, (route) => { state.asked++; return state.body ? route.fulfill({ json: state.body }) : route.continue(); });
      return state;
    };
    const table = (page) => page.locator("[data-grupo=p] tbody tr").first().waitFor();

    for (const [what, body] of [["cargo", holder(2, "Cargo · 5 euros")], ["nome", holder(1, `${title} · 5 euros`)]]) {
      for (const where of ["página", "caixa"]) {
        const s = await session(size, theme);
        const { page } = s;
        const name = `${s.label} pesquisa, montante no ${what}, nova tentativa na ${where}`;
        const state = await serveIndex(page);
        state.body = body;
        await at(s, "/pesquisa/?q=zzzzzzzzzzzz&tipo=p");
        await ask(page, title);
        check(`${name}: a caixa não o sugere e avisa`, (await searchState(page)).options === 0 && (await boxRetry(page).isVisible()), await list(page).innerText());
        state.body = null;
        state.asked = 0;
        if (where === "caixa" && (await boxRetry(page).isVisible())) {
          await boxRetry(page).click();
          await list(page).locator("[role=option]").first().waitFor();
          check(`${name}: a caixa responde com o índice novo`, (await list(page).innerText()).includes(office) && !(await list(page).innerText()).includes("5 euros"), await list(page).innerText());
        } else await button(page).click();
        await box(page).fill(title);
        await page.keyboard.press("Escape");
        if (await pageRetry(page).isVisible()) await pageRetry(page).click();
        else await button(page).click();
        await table(page);
        const now = await read(page);
        check(`${name}: a tabela é a do índice novo`, !now.fault && now.groups.p.rows[0].cells.holder === title && now.groups.p.rows[0].cells.office === office, now.groups.p.rows[0]);
        await ask(page, title);
        const suggested = await list(page).innerText();
        check(`${name}: as sugestões também`, suggested.includes(office) && !suggested.includes("5 euros"), suggested);
        check(`${name}: um só pedido depois da recusa`, state.asked === 1, state.asked);
        await s.context.close();
      }
    }

    // A year that the page has no room for: enough for the box, refused by the page.
    const old = { ...holder(2, "Cargo antigo"), explorer: { ...served.index.explorer, entities: [{ ...firstEntity, byYear: [[1999, 1]] }, ...otherEntities] } };
    const s = await session(size, theme);
    const { page } = s;
    const name = `${s.label} pesquisa, sugestões de um índice recusado`;
    const state = await serveIndex(page);
    state.body = old;
    await at(s, "/pesquisa/?q=zzzzzzzzzzzz&tipo=p");
    await submit(page, "yyyyyyyyyyyy");
    await page.waitForFunction(() => !document.querySelector("[data-falha=indice]").hidden);
    await ask(page, title);
    check(`${name}: abertas antes da recusa`, (await list(page).innerText()).includes("Cargo antigo"));
    // Back asks the page again while the list is open: it refuses the reading the list came from.
    await page.evaluate(() => history.back());
    await boxRetry(page).waitFor({ timeout: 5000 }).catch(() => {});
    const refused = await searchState(page);
    check(`${name}: saem do ecrã, com aviso`, refused.options === 0 && refused.expanded === "false" && (await boxRetry(page).isVisible()) && !(await list(page).innerText()).includes("Cargo antigo"), refused);
    await surface(page, name);
    state.body = null;
    state.asked = 0;
    await pageRetry(page).click();
    await settled(page);
    await ask(page, title);
    check(`${name}: depois, só o índice novo`, (await list(page).innerText()).includes(office) && !(await list(page).innerText()).includes("Cargo antigo") && state.asked === 1, state.asked);

    // Both waiting for the same answer, and the page refuses it.
    let release;
    const held = new Promise((done) => (release = done));
    await page.unroute(INDEX_FILE);
    await page.route(INDEX_FILE, async (route) => { await held; await route.fulfill({ json: old }); });
    await s.open("/pesquisa/?q=zzzzzzzzzzzz&tipo=p");
    await box(page).fill(title);
    release();
    await pageRetry(page).waitFor();
    check(`${name}: à espera com a página, também não aparecem`, (await searchState(page)).options === 0 && (await boxRetry(page).isVisible()));
    await s.context.close();
  }

  /**
   * A first answer that arrives after a good retry. No control of the site can ask
   * again while an answer is due, so this drives the shipped reader by itself.
   */
  async function checkSlowAnswer(size, theme) {
    const source = stripTypeScriptTypes(readFileSync(join(ROOT, "site/src/scripts/reader.ts"), "utf8"));
    for (const [what, slow] of [["boa", { json: { from: "old" } }], ["com erro 503", { status: 503, body: "" }]]) {
      const s = await session(size, theme);
      const { page } = s;
      await s.open("/about/");
      let release;
      const held = new Promise((done) => (release = done));
      let asked = 0;
      await page.route(INDEX_FILE, async (route) => {
        if (++asked > 1) return route.fulfill({ json: { from: "new" } });
        await held;
        return route.fulfill(slow);
      });
      const newer = await page.evaluate(async (code) => {
        const { reader } = await import(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
        const file = reader("/search-index.json", (raw) => raw.from);
        const first = file.read("");
        file.forget();
        const second = await file.read("");
        window.late = async () => [await first, await file.read("")];
        return second;
      }, source);
      release();
      const late = await page.evaluate(() => window.late());
      check(`${s.label} leitura abandonada, resposta tardia ${what}: fica a mais recente`, newer === "new" && same(late, ["new", "new"]) && asked === 2, [newer, late, asked]);
      await s.context.close();
    }
  }

  async function checkOneRequest(size, theme) {
    const s = await session(size, theme);
    const { page } = s;
    let asked = [];
    page.on("request", (r) => /search-(index|contracts)\.json/.test(r.url()) && asked.push(new URL(r.url()).pathname));
    for (const [path, wanted] of [["/", ["/search-index.json"]], ["/empresas/501082522/", ["/search-index.json"]], ["/pesquisa/", ["/search-contracts.json", "/search-index.json"]]]) {
      asked = [];
      await s.open(path);
      for (const query of ["porto", "Marina Sola", "lisboa"]) {
        await box(page).fill(query);
        await page.locator("[role=option]").first().waitFor();
        await page.keyboard.press("Escape");
        if (path === "/pesquisa/") {
          await button(page).click();
          await settled(page);
        } else await box(page).blur();
      }
      check(`${s.label} ${path}: um pedido por ficheiro em várias pesquisas`, same(asked.toSorted(), wanted), asked);
    }
    await s.context.close();
  }

  async function checkKeyboard(size, theme) {
    const s = await session(size, theme);
    const { page } = s;
    const name = `${s.label} pesquisa pelo teclado`;
    const focused = (selector) => page.evaluate((wanted) => document.activeElement.matches(wanted), selector);
    const tabTo = async (selector) => { for (let i = 0; i < 40 && !(await focused(selector)); i++) await page.keyboard.press("Tab"); return focused(selector); };
    await at(s, "/pesquisa/");
    await page.keyboard.press("/");
    await page.keyboard.type("porto");
    await page.locator("[role=option]").first().waitFor();
    await page.keyboard.press("Enter");
    const closed = await searchState(page);
    check(`${name}: Enter sem escolha só fecha`, closed.expanded === "false" && closed.focused && closed.query === "porto" && (await read(page)).address === "/pesquisa/", closed);
    await page.keyboard.press("Tab");
    check(`${name}: Tab chega a «Pesquisar»`, (await focused(".pesquisa-botao")) && (await button(page).innerText()) === "Pesquisar");
    await page.keyboard.press("Enter");
    check(`${name}: abre os resultados sem recarregar`, (await read(page)).address === "/pesquisa/?q=porto");
    if (size === "phone") {
      check(`${name}: chega ao tipo`, await tabTo("[data-escolhe-tipo]"));
      await page.keyboard.type("Contratos");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Escape");
    } else {
      check(`${name}: chega ao tipo`, await tabTo("button[data-tipo=k]"));
      await page.keyboard.press("Space");
      check(`${name}: o foco fica no tipo escolhido`, await focused("button[data-tipo=k][aria-pressed=true]"));
    }
    await page.waitForFunction(() => location.search.includes("tipo=k"));
    check(`${name}: chega à página seguinte`, await page.evaluate(() => { document.querySelector("[data-grupo=k] tbody tr:last-child a").focus(); return true; }) && (await tabTo("[data-paginas] [rel=next]")));
    await page.keyboard.press("Enter");
    const now = await read(page);
    check(`${name}: página 2, com o foco no resumo`, now.address === "/pesquisa/?q=porto&tipo=k&page=2" && now.groups.k.rows.length === SIZE && (await focused("[data-resumo]")), now.address);
    const top = await page.locator("[data-resumo]").boundingBox();
    check(`${name}: o resumo fica à vista`, top.y > 0 && top.y + top.height < SIZES[size].height, top);
    await s.context.close();
  }

  /** The search box of the other pages, and what they never ask for. */
  async function checkBox(size, theme) {
    const s = await session(size, theme);
    const { page } = s;
    const heavy = [];
    page.on("request", (r) => r.url().includes("search-contracts") && heavy.push(new URL(r.frame().url()).pathname));
    for (const path of ["/", "/about/", "/design/", "/politicos/", "/politicos/5204/", "/empresas/501082522/", "/adjudicantes/501442600/", `/findings/${cases[0].findingId}/`]) {
      const name = `${s.label} caixa de pesquisa em ${path}`;
      await s.open(path);
      await box(page).fill("porto  de");
      await page.locator("[role=option]").first().waitFor();
      const all = page.locator(".pesquisa-todos");
      check(`${name}: a lista acaba na ligação para todos`, (await all.isVisible()) && (await all.getAttribute("href")) === "/pesquisa/?q=porto%20%20de" && (await all.evaluate((e) => !e.closest("[role=listbox]"))), await all.getAttribute("href"));
      check(`${name}: não pede os contratos`, heavy.length === 0, heavy);
      await page.keyboard.press("Enter");
      check(`${name}: Enter não sai da página`, new URL(page.url()).pathname === path);
      check(`${name}: o botão chama-se «Pesquisar»`, (await page.getByRole("button", { name: "Pesquisar", exact: true }).count()) === 1);
      await button(page).click();
      await page.waitForURL("**/pesquisa/?q=**");
      await settled(page);
      check(`${name}: abre os resultados`, (await read(page)).address === "/pesquisa/?q=porto%20de" && (await box(page).inputValue()) !== "", page.url());
      heavy.length = 0;
    }
    await s.context.close();
  }

  async function checkWithoutScripts(size, theme) {
    const s = await session(size, theme, { javaScriptEnabled: false });
    const { page } = s;
    await s.open("/pesquisa/?q=porto");
    const links = await page.locator(".ds-listas a").evaluateAll((all) => all.filter((a) => a.checkVisibility()).map((a) => a.getAttribute("href")));
    check(`${s.label} pesquisa sem JavaScript: ligações às listas`, same(links, ["/politicos/", "/empresas/", "/adjudicantes/", "/findings/"]) && !(await page.locator("[data-resultados]").isVisible()) &&
      (await page.locator("noscript p").isVisible()), links);
    await s.context.close();
  }

  check("pesquisa: contratos nos dois lados", served.contracts.c.length === TOTALS.k && STATS.generatedAt === served.contracts.generatedAt && served.index.generatedAt === served.contracts.generatedAt);
  for (const size of Object.keys(SIZES)) {
    for (const theme of THEMES) {
      await checkGroups(size, theme);
      await checkEveryPage(size, theme, size === "desktop" && theme === "dark" ? Object.keys(TYPES) : ["b", "c"]);
      await checkAddress(size, theme);
      await checkValueOrder(size, theme);
      await checkRepeatedPrefix(size, theme);
      await checkInvalid(size, theme);
      await checkNumbers(size, theme);
      await checkContractNumbers(size, theme);
      await checkLate(size, theme);
      await checkFaults(size, theme);
      await checkUnread(size, theme);
      await checkGuard(size, theme);
      await checkOneIndex(size, theme);
      await checkSlowAnswer(size, theme);
      await checkOneRequest(size, theme);
      await checkKeyboard(size, theme);
      await checkBox(size, theme);
      await checkWithoutScripts(size, theme);
    }
  }
}

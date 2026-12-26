/** Browser checks of the buyer page. Expected figures are worked out here from the published files. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const BUYERS = {
  501442600: "a referência",
  500051062: "quatro contratos sem data",
  500867666: "nenhum contrato com data",
  500051070: "empate entre a quinta e a sexta entidade",
  500734623: "seis entidades",
  500636834: "uma entidade a zero euros",
  501157280: "um ano negativo",
};
export const routes = Object.keys(BUYERS).map((nif) => `/adjudicantes/${nif}/`);

const CLASSES = { A: "Participação social", B: "Gestão", C: "Atividade" };
const MONEY = /€|\beuros?\b/i;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const euros = (n) => new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR", minimumFractionDigits: Number.isInteger(n) ? 0 : 2 }).format(n);
const count = (n) => n.toLocaleString("pt-PT");

export default async function adjudicante(kit) {
  const { ROOT, DIST, CAPTURES, SIZES, THEMES, INDEX, MEASURES, ACCENT, DATES, AXIS, LAST_YEAR, check, session, contrastReport, targetReport, overflowReport, tipState, plotIn, marksIn, markColours, parseCsv, download, cents } = kit;
  const fileOf = (nif) => JSON.parse(readFileSync(join(ROOT, `datasets/rollups/adjudicantes/${nif}.json`), "utf8")).tracked;

  /** What each chart must say: [key, value]. */
  function expected(tracked, chart, measure) {
    const own = (c) => (measure === "valor" ? c.totalValueEUR : c.contractCount);
    if (chart === "anos") {
      const years = new Map(tracked.perYear.map(([year, n, value]) => [year, measure === "valor" ? value : n]));
      return Array.from({ length: AXIS[1] - AXIS[0] + 1 }, (_, i) => [String(AXIS[0] + i), years.get(AXIS[0] + i) ?? 0]);
    }
    const five = tracked.companies
      .toSorted((a, b) => b.contractCount - a.contractCount || a.name.localeCompare(b.name, "pt") || (a.nif < b.nif ? -1 : 1)).slice(0, 5);
    const whole = measure === "valor" ? tracked.totalValueEUR : tracked.contractCount;
    const rest = cents(whole - five.reduce((sum, c) => sum + own(c), 0));
    return [...five.map((c) => [c.nif, own(c)]), ...(tracked.companies.length > 5 ? [["outros", rest]] : [])];
  }
  const pairsOf = (tracked, code) => {
    const kinds = new Map(tracked.companies.map((c) => [c.nif, c.tier]));
    return tracked.holders.filter((h) => !code || kinds.get(h.nif) === code).flatMap((h) => h.holders.map((p) => `${p.holderId}|${h.nif}`));
  };
  const holdersIn = (pairs) => new Set(pairs.map((p) => p.split("|")[0])).size;
  const chip = (page, name) => page.locator("main .ds-chip[data-filtro]").filter({ hasText: new RegExp(`^${name}`) });
  const visible = (page, table) => page.locator(`#${table} tbody tr:not([hidden])`);
  /** Titulares and pares, as the open tab counts them. */
  const counted = (page) => page.locator("#titulares [data-ambito]:not([hidden]) .ds-valor").allInnerTexts();

  async function checkCharts(size, theme, nif) {
    const s = await session(size, theme);
    const { page } = s;
    const at = `${s.label} adjudicante ${nif} (${BUYERS[nif]})`;
    const tracked = fileOf(nif);
    await s.open(`/adjudicantes/${nif}/`);
    const dated = tracked.perYear.reduce((sum, [, n]) => sum + n, 0);
    const undated = tracked.contractCount - dated;
    const outside = euros(cents(tracked.totalValueEUR - tracked.perYear.reduce((sum, [, , v]) => sum + v, 0)));
    const charts = dated ? ["anos", "ent"] : ["ent"];
    if (!dated) {
      check(`${at}: sem gráfico de anos`, (await page.locator("#g-anos").count()) === 0);
      const said = await page.locator("#sem-anos").innerText();
      check(`${at}: diz que nenhum tem data`, said.includes(`Nenhum dos ${count(undated)} contratos`) && said.includes(outside), said);
      await page.locator("#tab-anos").click();
      check(`${at}: Por ano diz o mesmo, sem linhas`, (await visible(page, "tabela-anos").count()) === 0 && (await page.locator("#tabela-anos [data-vazio]").innerText()).startsWith("Nenhum dos"));
    }
    const named = [];
    for (const [measure, , column] of MEASURES) {
      for (const chart of charts) {
        const id = `g-${chart}`;
        const name = `${at} ${id} ${measure}`;
        const wanted = expected(tracked, chart, measure);
        const button = page.locator(`#${id} [data-escolhe-medida=${measure}]`);
        if ((await button.getAttribute("aria-pressed")) !== "true") await button.click();
        if (!(await page.locator(`#${id} details`).evaluate((e) => e.open))) await page.locator(`#${id} summary`).click();
        await page.waitForFunction((wantedId) => new URL(location.href).searchParams.getAll("gt").includes(wantedId), id);
        const now = await marksIn(page, id);
        const rows = (all) => all.map((r) => [chart === "anos" ? r.ano : r.nif || "outros", Number(r[column])]);
        check(`${name}: marcas = dados publicados`, same(now.marks.map((m) => [m.key, m.value]), wanted), [now.marks, wanted]);
        check(`${name}: tabela = marcas`, same(rows(now.table), wanted), now.table);
        const [labelAt, valueAt] = chart === "anos" ? [0, 1] : [0, 2];
        check(`${name}: a dica diz o que a tabela mostra`, now.marks.every((m, i) => m.tip.includes(now.shown[i][labelAt]) && m.tip.includes(now.shown[i][valueAt])), [now.marks[0], now.shown[0]]);
        const most = Math.max(...wanted.map(([, v]) => v));
        const positive = wanted.reduce((sum, [, v]) => sum + Math.max(v, 0), 0);
        const tallest = Math.max(...now.marks.map((m) => m.size));
        check(`${name}: barras em proporção, nenhuma a zero ou menos`, now.marks.every((m) => {
          const share = Math.max(m.value, 0) / (chart === "anos" ? most / tallest : positive);
          return Math.abs(m.size - share) < (chart === "anos" ? 0.05 : 0.0002);
        }), now.marks);
        if (chart === "ent") named.push(now.marks.map((m) => m.key));
        else check(`${name}: o que fica fora dos anos`, undated ? now.sentence.includes(`${count(undated)} contrato${undated === 1 ? "" : "s"} sem data de assinatura, no valor de ${outside}`) : !now.sentence.includes("sem data"), now.sentence);
        await page.locator(`#${id} [data-exportar]:visible`).click();
        const dialog = page.locator("dialog[open]");
        const file = await download(page, () => dialog.getByRole("button", { name: /^Descarregar · .+ · CSV$/ }).click());
        const saved = parseCsv(file.bytes.toString("utf8"));
        check(`${name}: CSV = marcas, com fonte e datas`, file.name.includes(nif) && same(rows(saved), wanted) &&
          saved.every((r) => r.fonte === "Portal BASE" && r.data_dos_dados === DATES[0] && r.contratos_ate === DATES[1]), saved[0]);
        await dialog.getByRole("button", { name: "Voltar à página" }).click();
        const colours = await page.evaluate(markColours, id);
        check(`${name}: marcas a 3:1, sem marcador`, colours.count > 2 && colours.low.length === 0 && !colours.painted.includes(ACCENT), colours.low);
        await plotIn(page, id).focus();
        await page.keyboard.press("End");
        const tip = await tipState(page);
        check(`${name}: End lê a última linha`, tip.visible && tip.inside && tip.key === (chart === "anos" ? LAST_YEAR : wanted.at(-1)[0]), tip);
        await page.keyboard.press("Escape");
      }
    }
    check(`${at}: as mesmas entidades nas duas medidas`, same(named[0], named[1]), named);
    const words = await page.locator("#g-ent").innerText();
    const n = tracked.companies.length;
    check(`${at}: restantes no singular e no plural`, words.includes("Outra entidade declarada") === (n === 6) && words.includes("a restante") === (n === 6) &&
      words.includes(`Outras ${n - 5} entidades declaradas`) === n > 6 && words.includes("são as que têm mais contratos, nas duas medidas") === n > 5, words);
    if (nif === "501157280") check(`${at}: o ano negativo diz o seu valor`, (await page.locator("#g-anos [data-medida=valor] [data-marca='2015']").getAttribute("data-tip")).includes(euros(-54709.64)));

    for (const [tab, name] of [["entidades", "Entidades contratadas"], ["titulares", "Por titular"], ["anos", "Por ano"]]) {
      await page.locator(`#tab-${tab}`).click();
      const contrast = await page.evaluate(contrastReport);
      check(`${at} ${name}: contraste AA`, contrast.count > 20 && contrast.low.length === 0, contrast);
      const targets = await page.evaluate(targetReport, "a, button, input, summary, select");
      check(`${at} ${name}: alvos de 44 px`, targets.small.length === 0, targets);
      const overflow = await page.evaluate(overflowReport);
      check(`${at} ${name}: nada sai do ecrã`, overflow.page <= 0 && overflow.out.length === 0, overflow);
    }
    const cells = (table, keys) => page.locator(`#${table} tbody tr`).evaluateAll((all, wanted) =>
      all.map((row) => wanted.map((k) => row.querySelector(`[data-coluna=${k}]`).dataset.valor)), keys);
    const listed = await cells("tabela-entidades", ["nif", "contratos", "valor_eur", "link"]);
    check(`${at}: todas as entidades, com os seus valores`, same(listed.map((r) => r.join()).toSorted(), tracked.companies.map((c) => [c.nif, c.contractCount, c.totalValueEUR, CLASSES[c.tier]].join()).toSorted()), listed[0]);
    const cited = await page.locator("#entidades .ds-fonte").first().innerText();
    check(`${at}: as entidades citam a EpT, de onde vem o tipo de ligação, e o BASE`, cited.includes("EpT") && cited.includes("BASE"), cited);
    check(`${at}: Por ano = ficheiro`, same((await cells("tabela-anos", ["ano", "contratos", "valor_eur"])).map((r) => r.map(Number)), tracked.perYear));
    await page.screenshot({ path: join(CAPTURES, `adjudicante-${nif}-tabelas-${size}-${theme}.png`), fullPage: true });
    await s.context.close();
  }

  async function checkHolders(size, theme, nif) {
    const s = await session(size, theme);
    const { page } = s;
    const at = `${s.label} adjudicante ${nif} Por titular`;
    const tracked = fileOf(nif);
    await s.open(`/adjudicantes/${nif}/?tab=titulares`);
    for (const [code, name] of [["", "Todos os tipos"], ...Object.entries(CLASSES)]) {
      if (code) await chip(page, name).click();
      const wanted = pairsOf(tracked, code);
      const now = await visible(page, "tabela-titulares").evaluateAll((all) => all.map((row) => ["holderId", "nif"].map((k) => row.querySelector(`[data-coluna=${k}]`).dataset.valor).join("|")));
      check(`${at} ${name}: um par por linha`, same(now.toSorted(), wanted.toSorted()), [now.length, wanted.length]);
      check(`${at} ${name}: titulares e pares contados à parte`, same(await counted(page), [count(holdersIn(wanted)), count(wanted.length)]), await counted(page));
      await page.getByRole("button", { name: "Exportar e citar" }).click();
      const dialog = page.locator("dialog[open]");
      check(`${at} ${name}: o separador aberto vem escolhido`, (await dialog.locator("[name=conjunto]:checked").inputValue()) === "tabela-titulares");
      await dialog.getByRole("button", { name: "CSV", exact: true }).click();
      const button = dialog.locator("[data-descarregar]");
      check(`${at} ${name}: o botão conta as linhas`, (await button.innerText()) === `Descarregar · ${count(wanted.length)} ${wanted.length === 1 ? "linha" : "linhas"} · CSV`, await button.innerText());
      const scope = await dialog.innerText();
      check(`${at} ${name}: âmbito sem dinheiro, com o filtro`, !MONEY.test(scope) && scope.includes(code ? `Tipo de ligação da entidade: ${name}` : "Filtros\nNenhum\n"), scope);
      const save = dialog.locator("[data-descarregar]:visible");
      if (wanted.length) {
        const file = await download(page, () => save.click());
        const text = file.bytes.toString("utf8");
        check(`${at} ${name}: ficheiro = linhas, sem dinheiro`, same(parseCsv(text).map((r) => `${r.holderId}|${r.nif}`), now) && !/€|eur\b|valor/i.test(text.split("\r\n")[0]) && !text.includes("€"), text.slice(0, 200));
      } else {
        let files = 0;
        page.on("download", () => files++);
        check(`${at} ${name}: sem linhas, nada a descarregar`, (await save.isDisabled()) && scope.includes("0 linhas"));
        await save.evaluate((e) => { e.disabled = false; e.click(); });
        await page.waitForTimeout(200);
        check(`${at} ${name}: nem forçado sai um ficheiro`, files === 0, files);
      }
      await dialog.getByRole("button", { name: "Voltar à página" }).click();
    }
    const panel = await page.locator("#titulares").evaluate((e) => e.outerHTML);
    check(`${at}: nada de dinheiro no separador`, !MONEY.test(panel), panel.match(/.{0,40}(?:€|\beuros?\b).{0,20}/i)?.[0]);
    await s.context.close();
  }

  async function checkAddress(size) {
    const s = await session(size, "light", { permissions: ["clipboard-read", "clipboard-write"] });
    const { page } = s;
    const at = `${s.label} adjudicante 501442600 endereço`;
    const state = (p) => p.evaluate(() => ({
      measures: [...document.querySelectorAll("[data-escolhe-medida][aria-pressed=true]")].map((e) => e.dataset.escolheMedida).join(),
      tab: document.querySelector("[role=tabpanel]:not([hidden])").id,
      link: document.querySelector("[data-filtro][aria-pressed=true]").dataset.filtro,
      open: [...document.querySelectorAll("details[open]")].map((e) => e.closest("figure").id).join(),
    }));
    const start = { measures: "valor,valor", tab: "entidades", link: "", open: "" };
    const full = { measures: "contratos,contratos", tab: "titulares", link: "Gestão", open: "g-ent" };
    await s.open("/adjudicantes/501442600/");
    check(`${at}: valor primeiro`, same(await state(page), start), await state(page));
    await page.locator("#g-anos [data-escolhe-medida=contratos]").click();
    await page.locator('main a[href="#titulares"]').click();
    await page.waitForFunction(() => !document.getElementById("titulares").hidden);
    const seen = await page.locator("#titulares").evaluate((e) => [e.getBoundingClientRect().top, document.querySelector(".topo").getBoundingClientRect().bottom, innerHeight]);
    check(`${at}: a ligação cruzada mostra o separador`, seen[0] >= seen[1] - 1 && seen[0] < seen[2], seen);
    await chip(page, "Gestão").click();
    await page.locator("#g-ent summary").click();
    await page.waitForFunction(() => location.search.includes("gt=g-ent"));
    check(`${at}: tudo escolhido`, same(await state(page), full), await state(page));
    await page.reload();
    check(`${at}: recarregar mantém`, same(await state(page), full), await state(page));
    await page.locator("#g-ent [data-copiar-ligacao]").click();
    await page.locator("#g-ent").getByRole("button", { name: "Ligação copiada" }).waitFor();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    const other = await session(size === "phone" ? "desktop" : "phone", null);
    await other.page.goto(link, { waitUntil: "load" });
    check(`${at}: a ligação copiada repõe tudo`, same(await state(other.page), full) && same(await counted(other.page), await counted(page)), [link, await state(other.page)]);
    await other.context.close();
    const steps = [{ ...full, open: "" }, { ...full, open: "", link: "" }, { ...start, measures: full.measures }, start];
    for (const [i, wanted] of steps.entries()) {
      await page.goBack();
      await page.waitForTimeout(50);
      check(`${at}: recuar ${i + 1}`, same(await state(page), wanted), [await state(page), wanted]);
    }
    await s.context.close();
  }

  /** Every built buyer page: what it links to exists, no priced line names a holder, and its sentences are true of it. */
  function checkEveryPage() {
    const exists = new Map();
    const built = (path) => {
      if (!exists.has(path)) exists.set(path, existsSync(join(DIST, path, "index.html")));
      return exists.get(path);
    };
    const all = readdirSync(join(DIST, "adjudicantes"), { withFileTypes: true }).filter((e) => /^\d{9}$/.test(e.name)).map((e) => e.name);
    const faults = { missing: [], priced: [], described: [], words: [], registry: [] };
    const saysNoYears = [];
    let registries = 0;
    for (const nif of all) {
      const html = readFileSync(join(DIST, "adjudicantes", nif, "index.html"), "utf8");
      for (const [, path] of html.matchAll(/href="(\/(?:politicos|empresas|adjudicantes|findings|about)\/[^"#?]*)/g)) if (!built(path)) faults.missing.push([nif, path]);
      if (html.split("<tr").some((row) => /href="\/politicos\/\d/.test(row) && MONEY.test(row.split("</tr>")[0]))) faults.priced.push(nif);
      if (html.match(/<meta[^>]*>/g).some((tag) => MONEY.test(tag))) faults.described.push(nif);
      const words = html.replace(/<script[^]*?<\/script>/g, "");
      if (/empresas seguidas/i.test(words) || /(?<![\d\u00a0])1 (?:contratos|entidades|titulares|linhas)\b|\b(?:NaN|undefined)\b/.test(words)) faults.words.push(nif);
      if (words.includes("Por isso não há contratos por ano a mostrar")) saysNoYears.push(nif);
      const [, registry] = words.match(/<section id="historico"[^>]*>([^]*?)<\/section>/) ?? [];
      if (registry && !(registry.includes("Ficha no Portal BASE, como adjudicante") && registry.includes("É outra contagem, feita pelo Portal BASE: pode não coincidir com a dos contratos lidos por este sítio.") &&
        !/todos os contratos/i.test(registry))) faults.registry.push(nif);
      registries += Number(!!registry);
    }
    check("adjudicantes: todas as fichas construídas", all.length === INDEX.b.length && all.length > 2000, all.length);
    check("adjudicantes: só ligações para páginas que existem", faults.missing.length === 0 && exists.size > 1000, faults.missing.slice(0, 5));
    check("adjudicantes: nenhuma linha com valor nomeia um titular", faults.priced.length === 0, faults.priced.slice(0, 5));
    check("adjudicantes: descrições sem dinheiro", faults.described.length === 0, faults.described.slice(0, 5));
    const undated = all.filter((nif) => fileOf(nif).perYear.length === 0);
    check("adjudicantes: só as seis fichas sem contratos com data o dizem", undated.length === 6 && same(saysNoYears.toSorted(), undated.toSorted()), [saysNoYears.length, undated]);
    check("adjudicantes: a ficha do Portal BASE é outra contagem", registries > 1000 && faults.registry.length === 0, [registries, faults.registry.slice(0, 5)]);
    check("adjudicantes: singular e palavras", faults.words.length === 0, faults.words.slice(0, 5));
  }

  checkEveryPage();
  for (const size of Object.keys(SIZES)) {
    for (const theme of THEMES) {
      for (const nif of Object.keys(BUYERS)) {
        await checkCharts(size, theme, nif);
        await checkHolders(size, theme, nif);
      }
    }
    await checkAddress(size);
  }
}

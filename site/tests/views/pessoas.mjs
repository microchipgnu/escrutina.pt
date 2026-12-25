/**
 * No amount beside whoever has a personal tax number: on their page, in lists,
 * in the rows of other pages, in charts, files and the index. A failure says
 * where, never the number or the name.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const BUYER = "600083012";
const HIDDEN = "valor não mostrado";
export const routes = [`/adjudicantes/${BUYER}/`];

/** Said again here, so that a mistake in the rule of the site is not repeated by its check. */
const isPersonalNif = (nif) => ["1", "2", "3", "4", "8"].includes(nif[0]) || ["70", "74", "75"].includes(nif.slice(0, 2));
const MONEY = /€|\beuros?\b|_eur\b|valueEUR/i;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export default async function pessoas(kit) {
  const { ROOT, DIST, SIZES, THEMES, INDEX, check, session, parseCsv, download, contrastReport, targetReport, overflowReport } = kit;
  const json = (path) => JSON.parse(readFileSync(path, "utf8"));
  const html = (folder, nif) => readFileSync(join(DIST, folder, nif, "index.html"), "utf8");
  const plain = (text) => text.replace(/<[^>]*>/g, " ").replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&#39;", "'").replace(/\s+/g, " ");
  const entities = INDEX.e.map(([nif]) => json(join(ROOT, `datasets/rollups/empresas/${nif}.json`)));
  const people = INDEX.e.filter(([nif]) => isPersonalNif(nif));
  const [supplier, ...more] = entities.filter((e) => isPersonalNif(e.nif) && e.activity.perYear.some((y) => y.supplier.count > 0));
  const [, name] = INDEX.e.find(([nif]) => nif === supplier.nif);
  /** Contracts of other entities whose other party is a person: [entity, tab, contract]. */
  const rows = entities.filter((e) => !isPersonalNif(e.nif)).flatMap((e) =>
    [["fornecedor", "supplierTop"], ["adjudicante", "buyerTop"], ["concorrente", "competitorTop"]].flatMap(([tab, list]) =>
      e.activity[list].filter((c) => c.otherPartyNif && isPersonalNif(c.otherPartyNif)).map((c) => [e.nif, tab, c])));
  const euros = (n) => n.toLocaleString("pt-PT", { style: "currency", currency: "EUR", minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });

  function checkFiles() {
    check("pessoas: há casos para procurar", people.length > 300 && more.length === 0 && rows.length === 5, [people.length, more.length, rows.length]);
    const priced = people.filter(([nif]) => MONEY.test(html("empresas", nif)));
    check(`pessoas: ${people.length} fichas sem nenhum montante`, priced.length === 0, priced.length);
    check("pessoas: a ficha com contratos diz uma vez que o valor não é mostrado", html("empresas", supplier.nif).split(HIDDEN).length === 2);

    const { e } = json(join(DIST, "search-index.json"));
    const values = new Map(INDEX.e.map(([nif, , value]) => [nif, value]));
    check("pessoas: índice publicado sem montante", e.every(([nif, , value]) => value === (isPersonalNif(nif) ? 0 : values.get(nif))), e.filter(([nif, , value]) => isPersonalNif(nif) && value !== 0).length);
    check("pessoas: nem o lugar no índice o diz", e.length === INDEX.e.length && e.every(([nif, , value], i) => i === 0 || value < e[i - 1][2] || (value === e[i - 1][2] && nif > e[i - 1][0])));

    // Every line, caption, tip or row of a file that has one of those names.
    const names = [name, ...rows.map(([, , c]) => c.otherPartyName)];
    const found = [];
    let pages = 0;
    const visit = (folder) => {
      for (const entry of readdirSync(join(DIST, folder), { withFileTypes: true })) {
        const path = `${folder}${entry.name}`;
        if (entry.isDirectory()) visit(`${path}/`);
        else if (/\.html$/.test(entry.name)) {
          const text = readFileSync(join(DIST, path), "utf8").replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&#39;", "'");
          const own = names.filter((n) => text.includes(n));
          if (!own.length) continue;
          pages++;
          const files = [...text.matchAll(/data-ficheiros>([^]*?)<\/script>/g)].flatMap(([, body]) => Object.values(JSON.parse(body)));
          const lines = files.flatMap(({ csv, lines: parts }) => { const all = csv?.split("\r\n") ?? parts ?? []; return all.slice(1).map((line) => `${all[0]} ${line}`); });
          const pieces = text.replace(/<script[^]*?<\/script>/g, "").split(/<(?=tr\b|li\b|p\b|dd\b|rect\b|figcaption\b|meta\b|title\b)/);
          if ([...lines, ...pieces].some((piece) => MONEY.test(piece.replace(/data-(?:coluna|rotulo)="[^"]*"/g, "")) && own.some((n) => piece.includes(n)))) found.push(folder.replace(/\d{9}/, (n) => (isPersonalNif(n) ? "(NIF pessoal)" : n)));
        }
      }
    };
    visit("/");
    check("pessoas: nenhum montante junto do nome, em nenhuma página", found.length === 0 && pages >= 8, [pages, found]);

    for (const [nif, tab, contract] of rows) {
      const panel = html("empresas", nif).split(`id="tabela-${tab === "fornecedor" ? "fornecedora" : tab}"`)[1].split("</table>")[0];
      const list = panel.split("<tr").slice(2);
      const at = list.findIndex((row) => row.includes(`id=${contract.id}"`));
      const text = plain(`<${list[at]}`);
      check(`pessoas: /empresas/${nif}/ contrato ${contract.id}, preço por mostrar e no fim da lista`, text.includes(HIDDEN) && !text.includes(euros(contract.valueEUR)) && !text.includes("€") && at === list.length - 1, [at, list.length]);
    }
  }

  const surface = async (page, at) => {
    await page.evaluate(() => document.fonts.ready);
    const contrast = await page.evaluate(contrastReport);
    check(`${at}: contraste AA`, contrast.count > 20 && contrast.low.length === 0, contrast.low.length);
    const targets = await page.evaluate(targetReport, "a, button, input, summary, select");
    check(`${at}: alvos de 44 px`, targets.small.length === 0, targets.small.length);
    const overflow = await page.evaluate(overflowReport);
    check(`${at}: nada sai do ecrã`, overflow.page <= 0 && overflow.out.length === 0, overflow);
  };
  const csvOf = async (page, id) => {
    await page.locator(`#${id} [data-exportar]:visible`).click();
    const dialog = page.locator(`#${id} dialog`);
    const file = await download(page, () => dialog.locator("[data-descarregar]").click());
    await dialog.locator("[data-voltar]").click();
    return file.bytes.toString("utf8");
  };

  async function checkScreens(size, theme) {
    const s = await session(size, theme);
    const { page } = s;
    const own = `${s.label} ficha de pessoa com contratos`;
    await s.open(`/empresas/${supplier.nif}/?med=valor`);
    check(`${own}: só a medida em contratos`, (await page.locator("[data-escolhe-medida]").count()) === 0 && (await page.locator("main [data-medida]:not([data-medida=contratos])").count()) === 0);
    const count = supplier.activity.perYear.reduce((n, y) => n + y.supplier.count, 0);
    for (const id of ["g-anos", "g-proc", "g-adj"]) {
      const tips = await page.locator(`#${id} [data-marca]`).evaluateAll((all) => all.map((m) => [Number(m.dataset.valor), m.dataset.tip]));
      const csv = await csvOf(page, id);
      check(`${own} ${id}: marcas, dicas e CSV contam contratos`, tips.reduce((n, [value]) => n + value, 0) === count && !tips.some(([, tip]) => MONEY.test(tip)) && !MONEY.test(csv) &&
        parseCsv(csv).reduce((n, r) => n + Number(r.contratos), 0) === count, tips.length);
    }
    for (const id of ["g-anos", "g-proc"]) {
      const svg = (await download(page, () => page.locator(`#${id} [data-imagem=svg]`).click())).bytes.toString("utf8").replace(/base64,[^)]+/g, "");
      check(`${own} ${id}: imagem sem montante`, svg.includes("contrato") && !MONEY.test(svg));
    }
    for (const tab of await page.locator("[role=tab]").evaluateAll((all) => all.map((e) => e.getAttribute("aria-controls")))) {
      await page.locator(`#tab-${tab}`).click();
      await surface(page, `${own}, ${tab}`);
    }
    const note = page.locator("main .ds-nota").filter({ hasText: HIDDEN });
    check(`${own}: o motivo está à vista`, (await note.count()) === 1 && (await note.isVisible()));

    const buyer = `${s.label} /adjudicantes/${BUYER}/`;
    await s.open(`/adjudicantes/${BUYER}/`);
    const { tracked } = json(join(ROOT, `datasets/rollups/adjudicantes/${BUYER}.json`));
    const marks = await page.locator("#g-ent [data-marca]").evaluateAll((all) => all.map((m) => [Number(m.dataset.valor), m.dataset.tip]));
    const file = await csvOf(page, "g-ent");
    check(`${buyer}: as partes só contam contratos`, marks.length === 6 && marks.reduce((n, [value]) => n + value, 0) === tracked.contractCount && !marks.some(([, tip]) => MONEY.test(tip)) && !MONEY.test(file) &&
      parseCsv(file).length === 6 && (await page.locator("#g-ent [data-escolhe-medida]").count()) === 0 && (await page.locator("#g-anos [data-escolhe-medida]").count()) === 2, marks.length);
    const cells = () => page.locator("#tabela-entidades tbody tr").evaluateAll((all) => all.map((row) => {
      const cell = row.querySelector("[data-coluna=valor_eur]");
      return [cell.dataset.valor, cell.innerText.trim()];
    }));
    const listed = await cells();
    check(`${buyer}: uma linha com o valor por mostrar, as outras com o seu`, listed.filter(([, text]) => text === HIDDEN).length === 1 &&
      same(listed.map(([value]) => value).filter(Boolean).map(Number).toSorted((a, b) => a - b), tracked.companies.filter((c) => !isPersonalNif(c.nif)).map((c) => c.totalValueEUR).toSorted((a, b) => a - b)), listed.length);
    for (const way of ["maior", "menor"]) {
      await page.locator("#tabela-entidades th[data-coluna=valor_eur] button").click();
      check(`${buyer}: ordenada por valor (${way} primeiro), essa linha fica no fim`, same((await cells()).at(-1), ["", HIDDEN]));
    }
    check(`${buyer}: os totais do adjudicante ficam`, (await page.locator("main .ds-stats").first().innerText()).includes(euros(tracked.totalValueEUR)));

    const [[nif, tab]] = rows;
    await s.open(`/empresas/${nif}/?tab=${tab}`);
    await surface(page, `${s.label} /empresas/${nif}/ com um preço por mostrar`);

    const search = async (address) => {
      await s.open(address);
      await page.waitForFunction(() => !/carregar/.test(document.querySelector("[data-resumo]").textContent));
      return page.locator("[data-grupo=e] tbody tr").evaluateAll((all) => all.map((row) => [row.querySelector("a").pathname, row.querySelector("[data-coluna=valor_eur]").innerText.trim(), row.querySelector("[data-coluna=valor_eur]").dataset.valor]));
    };
    for (const order of ["", "&ord=valor"]) {
      const [row] = await search(`/pesquisa/?q=${encodeURIComponent(name)}&tipo=e${order}`);
      check(`${s.label} pesquisa por nome${order}: valor por mostrar`, same(row, [`/empresas/${supplier.nif}/`, HIDDEN, ""]));
    }
    await surface(page, `${s.label} pesquisa com um valor por mostrar`);
    await s.context.close();
  }

  checkFiles();
  for (const size of Object.keys(SIZES)) for (const theme of THEMES) await checkScreens(size, theme);
}

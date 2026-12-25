/** The three lists and their pages: rows, addresses, source and neighbours, read from every built page. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const routes = ["/politicos/", "/politicos/pagina/2/", "/adjudicantes/", "/adjudicantes/pagina/2/"];

const SIZE = 100;
/** Said again here, so that a mistake in the rule of the site is not repeated by its check. */
const isPersonalNif = (nif) => ["1", "2", "3", "4", "8"].includes(nif[0]) || ["70", "74", "75"].includes(nif.slice(0, 2));
/** Whoever has a personal number is not listed by value. */
const valueOf = ([nif, , value]) => (isPersonalNif(nif) ? 0 : value);
/** Fillers such as 000000000 are nobody's and are not shown either. */
const shownNif = (nif) => (isPersonalNif(nif) || !/^[5-9]/.test(nif) ? "" : nif);
const euros = (n) => new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR", minimumFractionDigits: Number.isInteger(n) ? 0 : 2 }).format(n);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export default async function listas(kit) {
  const { ROOT, DIST, SIZES, THEMES, INDEX, DATED, cents, check, session, contrastReport, targetReport, overflowReport } = kit;

  /** Rows as published, in the order of the pages. */
  const LISTS = {
    "/politicos/": { key: "holder", rows: INDEX.p.map(([id, name, , , entities, , suppliers]) => [`/politicos/${id}/`, { holder: name, holderId: String(id), entities: String(entities), suppliers: String(suppliers) }]) },
    "/empresas/": { key: "entidade", rows: INDEX.e.toSorted((a, b) => valueOf(b) - valueOf(a) || (a[0] < b[0] ? -1 : 1)).map(([nif, name, , holders]) => [`/empresas/${nif}/`, { entidade: name, nif: shownNif(nif), titulares: String(holders) }]) },
    "/adjudicantes/": {
      key: "adjudicante",
      rows: INDEX.b.toSorted((a, b) => b[2] - a[2] || a[1].localeCompare(b[1], "pt"))
        .map(([nif, name, value, entities]) => [`/adjudicantes/${nif}/`, { adjudicante: name, nif: shownNif(nif), entidades: String(entities), valor_eur: String(value) }]),
    },
  };
  /** What the value cell of each entity says and what sorting reads there, by its own supplier contracts. */
  const AMOUNTS = new Map(INDEX.e.map(([nif]) => {
    const years = JSON.parse(readFileSync(join(ROOT, `datasets/rollups/empresas/${nif}.json`), "utf8")).activity.perYear.map((y) => y.supplier);
    const who = isPersonalNif(nif) ? "NIF pessoal" : "organização";
    const value = cents(years.reduce((sum, y) => sum + y.valueEUR, 0));
    const [state, text, sort] = !years.some((y) => y.count > 0) ? ["sem contratos", "sem contratos", ""]
      : isPersonalNif(nif) ? ["com contratos", "valor não mostrado", ""] : ["com contratos", euros(value), String(value)];
    return [`/empresas/${nif}/`, { state: `${who} ${state}`, text, sort }];
  }));
  const STATES = { "organização sem contratos": 3560, "NIF pessoal sem contratos": 300, "NIF pessoal com contratos": 1, "organização com contratos": 1885 };
  const addressOf = (list, n) => (n === 1 ? list : `${list}pagina/${n}/`);

  /** Every page of every list, as it was built. */
  async function checkPages() {
    const s = await session("desktop", "light");
    const { page } = s;
    await s.open("/about/");
    for (const [list, { key, rows }] of Object.entries(LISTS)) {
      const last = Math.ceil(rows.length / SIZE);
      const read = await page.evaluate(async ({ addresses, key }) => Promise.all(addresses.map(async (address) => {
        const response = await fetch(address);
        const html = await response.text();
        const main = new DOMParser().parseFromString(html, "text/html").querySelector("main");
        return {
          address, ok: response.ok, money: /€|\beuros?\b|valor_eur|valueEUR/i.test(main.innerHTML),
          rows: [...main.querySelectorAll("tbody tr")].map((row) => [
            row.querySelector(`[data-coluna=${key}] a`)?.getAttribute("href"),
            Object.fromEntries([...row.cells].map((c) => [c.dataset.coluna, c.dataset.valor ?? ""])),
            Object.fromEntries([...row.cells].map((c) => [c.dataset.coluna, c.textContent.trim()])),
          ]),
          stamps: [...main.querySelectorAll(".ds-fonte")].map((e) => e.textContent),
          neighbours: [...main.querySelectorAll("nav[aria-label='Paginação'] a")].map((a) => [a.rel, a.getAttribute("href")]),
          where: main.querySelector("nav[aria-label='Paginação'] span")?.textContent,
          old: main.querySelectorAll(".eyebrow, .deck, .btn, .table-pager, table.data").length,
        };
      })), { addresses: Array.from({ length: last }, (_, i) => addressOf(list, i + 1)), key });

      const folders = readdirSync(join(DIST, list, "pagina")).map(Number).sort((a, b) => a - b);
      check(`lista ${list}: as páginas 2 a ${last}, e só essas`, last > 1 && same(folders, Array.from({ length: last - 1 }, (_, i) => i + 2)), folders.length);
      const seen = new Map();
      const states = {};
      read.forEach(({ address, ok, money, rows: found, stamps, neighbours, where, old }, i) => {
        const at = `lista ${address}`;
        const wanted = rows.slice(i * SIZE, (i + 1) * SIZE);
        const wrong = found.findIndex(([href, cells], j) => href !== wanted[j]?.[0] || !Object.entries(wanted[j][1]).every(([k, v]) => cells[k] === v));
        check(`${at}: as linhas do índice, por ordem`, ok && found.length === wanted.length && wrong === -1, [found.length, wanted.length, wrong]);
        const again = found.filter(([href]) => seen.has(href)).map(([href]) => seen.get(href));
        check(`${at}: nenhuma linha repetida de outra página`, again.length === 0, again);
        for (const [href] of found) seen.set(href, address);
        check(`${at}: fonte e data dos dados`, stamps.length === 1 && ["EpT", "BASE"].every((t) => stamps[0].includes(t)) && stamps[0].includes(DATED), stamps);
        check(`${at}: páginas vizinhas`, same(neighbours, [i > 0 && ["prev", addressOf(list, i)], i + 1 < last && ["next", addressOf(list, i + 2)]].filter(Boolean)) &&
          where === `Página ${i + 1} de ${last}`, [neighbours, where]);
        if (list === "/empresas/") {
          // By position: a failure never names the entity.
          const other = found.flatMap(([href, sorts, says], j) => (says.valor_eur === AMOUNTS.get(href)?.text && sorts.valor_eur === AMOUNTS.get(href).sort ? [] : [j]));
          check(`${at}: o valor, «sem contratos» ou «valor não mostrado», e a sua ordem`, other.length === 0, other);
          const blank = found.flatMap(([, sorts, says], j) => (Object.keys(sorts).every((k) => k === "valor_eur" || sorts[k] !== "" || says[k] === "—") ? [] : [j]));
          check(`${at}: nas outras colunas, o que falta é um traço`, blank.length === 0, blank);
          for (const [href, , says] of found) if (says.valor_eur === AMOUNTS.get(href)?.text) states[AMOUNTS.get(href).state] = (states[AMOUNTS.get(href).state] ?? 0) + 1;
        }
        if (list === "/politicos/") check(`${at}: sem dinheiro junto de pessoas`, !money);
        check(`${at}: sem peças do desenho antigo`, old === 0, old);
      });
      if (list === "/empresas/") check(`lista ${list}: entidades em cada estado`, Object.entries(STATES).every(([state, n]) => states[state] === n), states);
      check(`lista ${list}: cada linha uma vez`, seen.size === rows.length, [seen.size, rows.length]);
    }
    await s.context.close();
  }

  /** On screen: the last page of each list, and a sorted column. */
  async function checkScreen(size, theme) {
    const s = await session(size, theme);
    const { page } = s;
    for (const [list, { rows, key }] of Object.entries(LISTS)) {
      const last = Math.ceil(rows.length / SIZE);
      const at = `${s.label} ${addressOf(list, last)}`;
      await s.open(addressOf(list, last));
      await page.evaluate(() => document.fonts.ready);
      const contrast = await page.evaluate(contrastReport);
      check(`${at}: contraste AA`, contrast.count > 20 && contrast.low.length === 0, contrast.low);
      const targets = await page.evaluate(targetReport, "a, button, input, summary, select");
      check(`${at}: alvos de 44 px`, targets.small.length === 0, targets.small);
      const overflow = await page.evaluate(overflowReport);
      check(`${at}: nada sai do ecrã`, overflow.page <= 0 && overflow.out.length === 0, overflow);
      check(`${at}: menu na lista certa`, (await page.locator(".nav a[aria-current=page]").getAttribute("href")) === list);
      const names = () => page.locator(`main tbody [data-coluna=${key}]`).evaluateAll((all) => all.map((e) => e.dataset.valor));
      const before = await names();
      const header = page.locator(`main th[data-coluna=${key}]`);
      if (size === "desktop") {
        await header.locator("button").click();
        const after = await names();
        check(`${at}: ordenar mantém as linhas da página`, (await header.getAttribute("aria-sort")) !== "none" && same(after.toSorted(), before.toSorted()));
      }
      await page.locator("nav[aria-label='Paginação'] [rel=prev]").focus();
      await page.keyboard.press("Enter");
      await page.waitForURL(`**${addressOf(list, last - 1)}`);
      check(`${at}: página anterior pelo teclado`, (await names()).length === SIZE);
    }
    await s.context.close();
  }

  /**
   * No page writes a personal tax number: in what is read, in attributes or in
   * the data of its scripts. Only the addresses of pages keep it. A failure
   * names the page, never the number.
   */
  function checkPersonalNumbers() {
    const personal = new Set([...INDEX.e, ...INDEX.b].map(([nif]) => nif).filter((nif) => !shownNif(nif)));
    for (const [nif] of INDEX.e) {
      const { activity: a } = JSON.parse(readFileSync(join(kit.ROOT, `datasets/rollups/empresas/${nif}.json`), "utf8"));
      const parties = [...a.supplierTop, ...a.buyerTop, ...a.competitorTop].map((c) => c.otherPartyNif).concat(a.topBuyers.map((b) => b.nif));
      for (const other of parties) if (other && !shownNif(other)) personal.add(other);
    }
    check("NIF pessoais: há casos para procurar", personal.size > 300, personal.size);
    let pages = 0;
    const visit = (folder) => {
      for (const entry of readdirSync(join(DIST, folder), { withFileTypes: true })) {
        const path = `${folder}${entry.name}`;
        if (entry.isDirectory()) visit(`${path}/`);
        else if (entry.name.endsWith(".html")) {
          pages++;
          // The address of a page, its picture and its canonical form.
          const text = readFileSync(join(DIST, path), "utf8").replace(/(?:empresas|adjudicantes)\/\d{9}\b/g, "");
          const found = (text.match(/(?<!\d)\d{3}[ \u00a0]?\d{3}[ \u00a0]?\d{3}(?!\d)/g) ?? []).filter((n) => personal.has(n.replace(/\D/g, ""))).length;
          // Counted together when right: there are sixteen thousand.
          if (found) check(`NIF pessoal escrito em ${folder.replace(/\d{9}/, (n) => (personal.has(n) ? "(NIF pessoal)" : n))}`, false, found);
        }
      }
    };
    visit("/");
    check("NIF pessoais: todas as páginas lidas", pages > 16_000 && existsSync(join(DIST, "index.html")), pages);
  }

  await checkPages();
  checkPersonalNumbers();
  for (const size of Object.keys(SIZES)) for (const theme of THEMES) await checkScreen(size, theme);
}

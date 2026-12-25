/** Published cases: the list, both case pages and their previews. Expected values come from the files in findings/. */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const CASES = {
  "2026-04-celia-marques-odraude": { said: "145 contratos", column: "contracts", noun: ["contrato", "contratos"], buyers: 36, questions: true, cut: "Este enquadramento" },
  "2026-04-rodrigues-pinheiro-territorio-xxi": {
    said: "124 registos, 123 contratos distintos", column: "records", noun: ["registo de contrato", "registos de contrato"], buyers: 59, questions: false, cut: "O objeto destes contratos",
  },
};
const pathOf = (id) => `/findings/${id}/`;
export const routes = ["/findings/", ...Object.keys(CASES).map(pathOf)];

const MONEY = /.{0,30}(?:\p{Sc}|\beuros?\b|\beur\b|valueEUR|contractValue|\btier\b|Exposição total).{0,20}/iu;
const count = (rows, key) => rows.reduce((all, row) => all.set(key(row), (all.get(key(row)) ?? 0) + 1), new Map());
const day = (iso) => iso.slice(0, 10);

export default async function checkCases(kit) {
  const { ROOT, DIST, CAPTURES, SIZES, THEMES, STATS, INDEX, check, session, inWords, contrastReport, targetReport, overflowReport, parseCsv, download, overlapIn, tipState } = kit;
  const words = (date) => inWords(day(date).split("-"));
  const files = readdirSync(join(ROOT, "findings")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(ROOT, "findings", f), "utf8")));
  const fileOf = (id) => files.find((f) => f.findingId === id);
  const tableRows = (page, id) => page.locator(`#${id} tbody tr`).evaluateAll((all) => all.map((row) => Object.fromEntries([...row.cells].map((c) =>
    [c.dataset.coluna, { value: c.dataset.valor ?? "", href: c.querySelector("a")?.getAttribute("href") ?? null }]))));
  /** Tops of the parts of a page, which must follow each other. */
  const inOrder = async (at, page, selectors) => {
    const tops = await page.evaluate((all) => all.map((one) => document.querySelector(one)?.getBoundingClientRect().top ?? null), selectors);
    check(`${at}: ordem das partes`, tops.every((y, i) => y !== null && (i === 0 || y > tops[i - 1])), tops);
  };
  const usable = async (at, page) => {
    const contrast = await page.evaluate(contrastReport);
    check(`${at}: contraste AA`, contrast.count > 20 && contrast.low.length === 0, contrast.low);
    const targets = await page.evaluate(targetReport, "a, button, input, summary, select");
    check(`${at}: alvos de 44 px`, targets.small.length === 0, targets.small);
    const overflow = await page.evaluate(overflowReport);
    check(`${at}: nada sai do ecrã`, overflow.page <= 0 && overflow.out.length === 0, overflow);
  };
  const noMoney = async (at, page) => {
    const found = (await page.content()).match(MONEY);
    check(`${at}: sem dinheiro no que a página envia`, !found, found?.[0]);
  };

  /** The first stamp of the page, in view: where the data comes from and its day. */
  const stamped = async (at, page, date) => {
    const stamp = await page.locator("main .ds-fonte").first().innerText();
    check(`${at}: fonte e data`, stamp.startsWith("EpT · ") && stamp.endsWith(`dados de ${words(date)}`), stamp);
  };
  /** Header and footer, whole and in place. */
  const framed = async (at, page, size) => {
    const shell = await page.evaluate(targetReport, ".topo a, .topo button, .topo input, .rodape a");
    check(`${at}: alvos da moldura`, shell.count > 5 && shell.small.length === 0, shell);
    check(`${at}: aviso no rodapé`, (await page.locator(".rodape").innerText()).includes("não constitui, por si, indício de ilegalidade"));
    const header = await page.locator(".topo").boundingBox();
    check(`${at}: cabeçalho dentro do ecrã`, header.x === 0 && header.width === SIZES[size].width, header);
  };

  async function checkList(size, theme) {
    const s = await session(size, theme);
    const { page } = s;
    const at = `${s.label} lista de casos`;
    await s.open("/findings/");
    await framed(at, page, size);
    await inOrder(at, page, [".capa h1", "main .ds-aviso", "#tabela-casos"]);
    // The list is as old as its oldest case.
    await stamped(at, page, Object.keys(CASES).map((id) => fileOf(id).generatedAt).sort()[0]);
    const rows = await tableRows(page, "tabela-casos");
    check(`${at}: só os publicados, com registos, contratos e datas`, rows.length === 2 && rows.every((row) => {
      const id = Object.keys(CASES).find((one) => row.case.href === pathOf(one));
      const { contracts: { supplier }, generatedAt, editorial } = fileOf(id);
      return Number(row.records.value) === supplier.length && Number(row.contracts.value) === new Set(supplier.map((c) => c.contractId)).size &&
        Number(row.buyers.value) === CASES[id].buyers && row.extractedDate.value === day(generatedAt) && row.reviewedDate.value === day(editorial.lastReviewedAt);
    }), rows);
    const text = await page.locator("main").innerText();
    check(`${at}: data do sítio à parte`, text.includes(`Os dados do resto do sítio são de ${words(STATS.generatedAt)}`));
    await noMoney(at, page);
    await s.context.close();
  }

  async function checkOverlap(at, page, id) {
    const f = fileOf(id);
    const { said, column, noun } = CASES[id];
    await page.locator("#g-sob summary").click();
    await page.waitForFunction(() => location.search.includes("gt=g-sob"));
    const now = await overlapIn(page);
    const wanted = [...count(f.contracts.supplier, (c) => c.signingDate.slice(0, 4))].sort(([a], [b]) => a - b);
    const drawn = now.marks.map((mark, i) => ({ ...mark, row: now.table[i] })).filter((m) => m.lane === "contratos");
    check(`${at}: âmbito com o que é citado`, now.extent === `${said}, na extração citada`, now.extent);
    check(`${at}: barras e tabela = registos citados por ano`, JSON.stringify(drawn.map((m) => [m.row.year, Number(m.value)])) === JSON.stringify(wanted) &&
      drawn.every((m) => m.row[column] === m.value), drawn.map((m) => [m.row.year, m.value]));
    check(`${at}: os anos somam o total citado`, drawn.reduce((n, m) => n + Number(m.value), 0) === f.contracts.supplier.length);
    check(`${at}: a dica diz o ano e a contagem`, drawn.every((m) => m.tip.startsWith(`${m.row.year} · ${m.value} ${m.value === "1" ? noun[0] : noun[1]} da entidade`)), drawn[0]?.tip);
    const tallest = Math.max(...drawn.map((m) => m.height));
    const most = Math.max(...wanted.map(([, n]) => n));
    check(`${at}: barras em proporção`, drawn.every((m) => Math.abs(m.height / tallest - Number(m.value) / most) < 0.01));
    check(`${at}: uma marca por linha, com chave própria`, now.marks.length === now.table.length && new Set(now.marks.map((m) => m.key)).size === now.marks.length);
    const others = now.marks.map((mark, i) => ({ ...mark, row: now.table[i] })).filter((m) => m.lane !== "contratos");
    check(`${at}: cargos e ligações, a dica com as datas da tabela`, others.every(({ tip, row }) =>
      tip.includes(row.detail) && [row.startDate, row.endDate].every((d) => !d || tip.includes(words(d)))), others.map((m) => m.tip));
    check(`${at}: todas as ligações citadas`, JSON.stringify(others.filter((m) => m.lane === "ligacao").map((m) => m.row.declarationId).sort()) ===
      JSON.stringify(f.declaredLinks.map((l) => String(l.declarationId)).sort()));
    check(`${at}: nada a amarelo`, !now.accent);

    await page.locator("#g-sob [data-exportar]:visible").click();
    const dialog = page.locator("dialog[open]");
    const scope = await dialog.innerText();
    check(`${at}: exportar diz o âmbito`, scope.includes("Só a extração citada pelo caso") && scope.includes(`${now.table.length} linhas`) && scope.includes(words(f.generatedAt)), scope);
    const got = await download(page, () => dialog.getByRole("button", { name: /^Descarregar · .+ · CSV$/ }).click());
    await dialog.getByRole("button", { name: "Voltar à página" }).click();
    const csv = got.bytes.toString("utf8");
    const rows = parseCsv(csv);
    check(`${at}: CSV = tabela`, rows.length === now.table.length && rows.every((row, i) => Object.entries(now.table[i]).every(([key, value]) => row[key] === value)), rows[0]);
    check(`${at}: CSV com a data da extração e sem dinheiro`, rows.every((r) => r.data_dos_dados === day(f.generatedAt)) && !MONEY.test(csv) && got.name.includes(id), got.name);

    await page.locator("#g-sob [data-grafico]").focus();
    await page.keyboard.press("End");
    const tip = await tipState(page);
    check(`${at}: End lê o último ano, incompleto`, tip.visible && tip.inside && tip.text === drawn.at(-1).tip && tip.text.endsWith("ano incompleto"), tip);
    await page.keyboard.press("Escape");
    return now;
  }

  async function checkImages(at, page, id, size) {
    const { said } = CASES[id];
    const svg = (await download(page, () => page.locator("#g-sob [data-imagem=svg]").click())).bytes.toString("utf8");
    const text = svg.replace(/base64,[^)]+/g, "").replace(/<\/text><text[^>]*>/g, " ");
    check(`${at}: SVG com o âmbito e a data, sem dinheiro`, text.includes(said) && text.includes(words(fileOf(id).generatedAt)) && !MONEY.test(text));
    const png = await download(page, () => page.locator("#g-sob [data-imagem=png]").click());
    writeFileSync(join(CAPTURES, `caso-sobreposicao-${id}-${size}.png`), png.bytes);
    check(`${at}: PNG`, png.bytes.subarray(1, 4).toString() === "PNG" && png.bytes.length > 20_000);
  }

  async function checkTabs(at, page, id) {
    const f = fileOf(id);
    const { said, buyers, column } = CASES[id];
    const cited = f.contracts.supplier;
    await page.locator("#tab-contratos").click();
    await usable(`${at} contratos`, page);
    const contracts = await tableRows(page, "tabela-contratos");
    check(`${at}: um registo citado por linha, com ligação ao Portal BASE`, contracts.length === cited.length && contracts.every((row, i) =>
      row.contractId.value === String(cited[i].contractId) && row.signedDate.value === day(cited[i].signingDate) && row.buyer.value === cited[i].buyerName &&
      row.contractId.href === `https://www.base.gov.pt/Base4/pt/detalhe/?type=contratos&id=${cited[i].contractId}`), contracts[0]);
    check(`${at}: objetos como publicados`, contracts.every((row, i) => /[\x80-\x9f]/.test(cited[i].object) || row.object.value === cited[i].object));
    check(`${at}: linhas distintas`, new Set(contracts.map((row) => `${row.contractId.value}|${row.note?.value ?? ""}`)).size === cited.length);
    const repeated = contracts.filter((row) => row.note?.value);
    check(`${at}: contrato repetido em duas linhas`, column === "contracts" ? repeated.length === 0
      : repeated.length === 2 && repeated.every((row) => row.contractId.value === "10404926"), repeated);
    const grain = await page.locator("#contratos .ds-nota").innerText();
    check(`${at}: o que é uma linha, e a lista completa`, grain.startsWith("Cada linha é um ") && grain.includes(`Lista completa da extração citada: ${said}.`), grain);

    await page.locator("#tab-adjudicantes").click();
    await usable(`${at} adjudicantes`, page);
    const rows = await tableRows(page, "tabela-adjudicantes");
    const wanted = count(cited, (c) => c.buyerNif);
    check(`${at}: um adjudicante por NIF, com os seus registos`, rows.length === buyers && wanted.size === buyers && rows.every((row) => Number(row[column].value) === wanted.get(row.buyerNif.value)), rows[0]);
    const pages = rows.flatMap((row) => row.buyer.href ?? []);
    check(`${at}: adjudicantes abrem páginas que existem`, pages.length > 0 && pages.every((href) => readdirSync(join(DIST, href)).includes("index.html")));
    check(`${at}: lista de adjudicantes completa`, (await page.locator("#adjudicantes .ds-nota").innerText()).includes(`Lista completa da extração citada: ${buyers} adjudicantes.`));

    await page.locator("#tab-fontes").click();
    await usable(`${at} fontes`, page);
    const links = await page.locator("#fontes ul a").evaluateAll((all) => all.map((a) => a.getAttribute("href")));
    check(`${at}: fontes citadas`, JSON.stringify(links) === JSON.stringify(f.sources), links);
  }

  /** A cut keeps its mark, and the notice says what is missing. */
  async function checkText(at, page, id) {
    const { questions, cut } = CASES[id];
    await page.locator("#tab-texto").click();
    const notice = await page.locator("#omissoes").innerText();
    check(`${at}: o aviso diz o que falta`, ["montantes ou preços", "juízo", "algumas datas"].every((t) => notice.includes(t)) && notice.includes("algumas perguntas") === questions, notice);
    const paragraphs = await page.locator("#narrativa p").allInnerTexts();
    check(`${at}: um parágrafo omitido deixa marca`, paragraphs.filter((p) => p === "[…]").length === 2, paragraphs);
    check(`${at}: nenhuma frase perde o que refere`, !paragraphs.some((p) => p.includes(cut)), paragraphs);
    // Between two marks, the reviewers' words as they wrote them.
    const { lede, narrative, timeline, notableContracts, whatToVerify } = fileOf(id).editorial;
    const flat = (text) => text.replace(/\s+/g, " ");
    const written = flat([lede, narrative, ...timeline.map((t) => t.event), ...notableContracts.map((n) => n.annotation), ...whatToVerify].join(" "));
    const events = await page.locator("#cronologia li").evaluateAll((all) => all.map((li) => li.lastChild.textContent));
    const notes = await page.locator("#anotados li").evaluateAll((all) => all.map((li) => li.lastChild.textContent));
    const shown = [await page.locator("#resumo").innerText(), ...paragraphs, ...events, ...notes, ...(await page.locator("#perguntas li").allInnerTexts())];
    const changed = shown.flatMap((text) => text.split("[…]")).map((part) => flat(part).trim()).filter((part) => !written.includes(part));
    check(`${at}: texto tal como foi revisto`, events.length > 0 && notes.length === notableContracts.length && changed.length === 0, changed);
  }

  async function checkDates(at, page, id) {
    const f = fileOf(id);
    const facts = await page.locator("#citacao dl > div").evaluateAll((all) => Object.fromEntries(all.map((e) => [e.querySelector("dt").textContent, e.querySelector("dd").textContent])));
    check(`${at}: três datas com nome`, facts["Data da extração"] === words(f.generatedAt) && facts["Data da revisão"] === words(f.editorial.lastReviewedAt) &&
      facts["Data dos dados"] === words(STATS.generatedAt), facts);
    check(`${at}: citação datada`, (await page.locator("#citacao").innerText()).includes(`cita a extração de ${words(f.generatedAt)}: ${CASES[id].said}`));
  }

  async function checkCase(size, theme, id) {
    const s = await session(size, theme);
    const { page } = s;
    const at = `${s.label} caso ${id}`;
    await s.open(pathOf(id));
    await page.evaluate(() => document.fonts.ready);
    await inOrder(at, page, [".capa h1", "#declarado", "main .ds-aviso", "#citacao", "#g-sob", "#texto"]);
    await stamped(at, page, fileOf(id).generatedAt);
    await checkDates(at, page, id);
    await checkText(at, page, id);
    await checkOverlap(at, page, id);
    await usable(`${at} com a tabela aberta`, page);
    const labels = await page.locator("#g-sob").evaluate((figure) => {
      const { right } = figure.getBoundingClientRect();
      return [...figure.querySelectorAll("svg text")].filter((t) => t.checkVisibility() && t.getBoundingClientRect().right > right).map((t) => t.textContent);
    });
    check(`${at}: rótulos dentro do gráfico`, labels.length === 0, labels);
    if (theme === "dark") await checkImages(at, page, id, size);
    await checkTabs(at, page, id);
    await noMoney(at, page);
    await s.context.close();
  }

  async function checkAddress(size, id) {
    const s = await session(size, "dark", { permissions: ["clipboard-read", "clipboard-write"] });
    const { page } = s;
    const at = `${s.label} caso ${id}: endereço`;
    const state = (where) => where.evaluate(() => [
      document.querySelector("[role=tabpanel]:not([hidden])").id, document.querySelector("#g-sob details").open,
    ].join());
    await s.open(pathOf(id));
    check(`${at}: começa no texto, tabela fechada`, (await state(page)) === "texto,false");
    await page.locator("#g-sob summary").click();
    await page.waitForFunction(() => location.search.includes("gt=g-sob"));
    await page.locator("#tab-contratos").click();
    await page.locator("#tab-adjudicantes").click();
    await page.reload();
    check(`${at}: recarregar mantém separador e tabela`, (await state(page)) === "adjudicantes,true", await state(page));
    await page.locator("#g-sob [data-copiar-ligacao]").click();
    await page.getByRole("button", { name: "Ligação copiada" }).waitFor();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    const other = await session(size, "light");
    await other.page.goto(link, { waitUntil: "load" });
    check(`${at}: a ligação copiada abre o mesmo`, (await state(other.page)) === "adjudicantes,true", link);
    await other.context.close();
    await page.goBack();
    check(`${at}: recuar repõe o separador anterior`, (await state(page)) === "contratos,true", await state(page));
    await page.goBack();
    check(`${at}: recuar outra vez volta ao texto`, (await state(page)) === "texto,true", await state(page));
    await s.context.close();
  }

  async function checkPreview(id) {
    const s = await session("desktop", "dark");
    await s.open(pathOf(id));
    const meta = await s.page.locator("meta[property^='og:'], meta[name^='twitter:'], meta[name=description]").evaluateAll((all) => all.map((m) => m.content).join(" "));
    check(`partilha ${id}: conta e não fala de dinheiro`, meta.includes(CASES[id].said) && !MONEY.test(meta), meta);
    const path = new URL(await s.page.locator("meta[property='og:image']").getAttribute("content")).pathname;
    const image = readFileSync(join(DIST, path));
    check(`partilha ${id}: imagem de 1200×630`, path === `/og/${id}.png` && image.readUInt32BE(16) === 1200 && image.readUInt32BE(20) === 630 && image.length > 20_000, path);
    await s.context.close();
  }

  /** The cards that lead to a case count what the case counts. */
  async function checkCards(size) {
    const s = await session(size, "dark");
    // A duplicate holder number only redirects.
    const canonical = new Map(INDEX.a);
    for (const [id, { said }] of Object.entries(CASES)) {
      const { politico, company, contracts } = fileOf(id);
      const years = contracts.supplier.map((c) => c.signingDate.slice(0, 4)).sort();
      const wanted = `${said} da entidade no caso, ${years[0]}–${years.at(-1)}`;
      for (const path of ["/", `/politicos/${canonical.get(politico.holderId) ?? politico.holderId}/`, `/empresas/${company.nif}/`]) {
        await s.open(path);
        const lines = await s.page.locator(`main article:has(a[href="${pathOf(id)}"]) p`).allTextContents();
        check(`${s.label} ${path}: cartão do caso ${id}`, lines.some((line) => line.trim() === wanted), lines);
      }
    }
    await s.context.close();
  }

  /** Reads the whole site. A failure gives numbers only: the cases concern named people. */
  function checkUnpublished() {
    const hidden = files.filter((f) => f.status !== "published").map((f) => f.findingId);
    const built = readdirSync(DIST, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
    const named = built.filter((path) => hidden.some((id) => path.includes(id))).length;
    const inside = built.filter((path) => /\.(?:html|json|js|css|xml|txt|svg)$/.test(path)).filter((path) => {
      const text = readFileSync(path, "utf8");
      return hidden.some((id) => text.includes(id));
    }).length;
    check("sítio: nenhum caso por publicar", files.length - hidden.length === 2 && hidden.length > 0 && built.length > 16_000 && named === 0 && inside === 0, [built.length, named, inside]);
    const pages = readdirSync(join(DIST, "findings"), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
    check("sítio: dois casos publicados", JSON.stringify(pages) === JSON.stringify(Object.keys(CASES).sort()), pages.length);
  }

  checkUnpublished();
  for (const size of Object.keys(SIZES)) {
    for (const theme of THEMES) {
      await checkList(size, theme);
      for (const id of Object.keys(CASES)) await checkCase(size, theme, id);
    }
    for (const id of Object.keys(CASES)) await checkAddress(size, id);
    await checkCards(size);
  }
  for (const id of Object.keys(CASES)) await checkPreview(id);
}

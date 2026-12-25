/** Home page: cover and search, recent contracts, months, declared groups and cases. */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const routes = ["/"];

const PREVIEW = 5;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Lines whose box holds part of another line: each one must still be read as itself. */
const OVERLAPPING = ["6560|510585310", "10197|502141999", "11215|502141999", "7073|507453964"];
const digits = (text) => text.replace(/\D/g, "");

export default async function inicio(kit) {
  const { ROOT, CAPTURES, SIZES, THEMES, STATS, INDEX, MONTHS, DATES, DATED, UNTIL, ACCENT } = kit;
  const { check, browser, session, combobox, searchState, tipState, parseCsv, download, contrastReport, targetReport, overflowReport, markColours } = kit;
  const recent = STATS.feeds.recentTrackedContracts;
  const monthly = STATS.viz.monthlyTracked;
  const pairs = STATS.viz.tierAPairs;
  const max = monthly.reduce((a, b) => (b[1] > a[1] ? b : a));
  const monthInWords = (key) => `${MONTHS[Number(key.slice(5)) - 1]}\u00a0${key.slice(0, 4)}`;
  const query = (page) => new URL(page.url()).searchParams;

  /** The pairs that share a holder or an entity with another one: those that must be drawn. */
  const times = (key, p) => pairs.filter((q) => q[key] === p[key]).length;
  const linked = pairs.filter((p) => times("holderId", p) > 1 || times("companyNif", p) > 1).map((p) => `${p.holderId}|${p.companyNif}`).sort();

  /** What is on screen in a chart: marks, table and texts. */
  const read = (page, id) => page.locator(`#${id}`).evaluate((figure) => {
    const seen = (selector) => [...figure.querySelectorAll(selector)].filter((e) => !e.closest("[hidden]"));
    return {
      marks: seen("[data-marca]").map((m) => ({
        key: m.dataset.marca, value: m.dataset.valor, tip: m.dataset.tip, height: m.getBBox().height, hollow: m.matches(".g-parcial"),
      })),
      table: seen("tbody tr").map((row) => Object.fromEntries([...row.cells].map((c) => [c.dataset.coluna, c.dataset.valor ?? ""]))),
      panels: seen("[data-painel]").length,
      extent: seen(".g-ambito").map((p) => p.textContent).join(),
      sentence: seen(".g-frase").map((p) => p.textContent).join(),
      legend: seen(".g-legenda li").map((l) => l.textContent.trim()),
      button: seen("[data-exportar]").map((b) => b.textContent).join(),
      source: figure.querySelector(".ds-fonte").textContent,
    };
  });
  const openTable = async (page, id) => {
    await page.locator(`#${id} summary`).click();
    await page.waitForFunction((wanted) => new URL(location.href).searchParams.getAll("gt").includes(wanted), id);
  };
  const file = async (page, id) => {
    await page.locator(`#${id} [data-exportar]:visible`).click();
    const dialog = page.locator("dialog[open]");
    const scope = await dialog.innerText();
    const got = await download(page, () => dialog.getByRole("button", { name: /^Descarregar · .+ · CSV$/ }).click());
    await dialog.getByRole("button", { name: "Voltar à página" }).click();
    return { scope, name: got.name, rows: parseCsv(got.bytes.toString("utf8")) };
  };
  const agree = (rows, table) => rows.length === table.length && rows.every((row, i) => Object.entries(table[i]).every(([key, value]) => row[key] === value));
  const copied = async (page, id) => {
    await page.locator(`#${id} [data-copiar-ligacao]`).click();
    await page.locator(`#${id}`).getByRole("button", { name: "Ligação copiada" }).waitFor();
    return page.evaluate(() => navigator.clipboard.readText());
  };
  const surface = async (page, at) => {
    const contrast = await page.evaluate(contrastReport);
    check(`${at}: contraste AA`, contrast.count > 20 && contrast.low.length === 0, contrast);
    const targets = await page.evaluate(targetReport, "a, button, input, summary, select");
    check(`${at}: alvos de 44 px`, targets.small.length === 0, targets);
    const overflow = await page.evaluate(overflowReport);
    check(`${at}: nada sai do ecrã`, overflow.page <= 0 && overflow.out.length === 0, overflow);
  };

  async function checkCover(size, theme) {
    const s = await session(size, theme);
    const { page } = s;
    const at = `${s.label} início`;
    await s.open("/");
    await page.evaluate(() => document.fonts.ready);
    check(`${at}: título`, (await page.locator("h1").innerText()).replace(/\s+/g, " ") === "Pesquise nas declarações de interesses e nos contratos públicos");
    const shell = await page.evaluate(targetReport, ".topo a, .topo button, .topo input, .rodape a");
    check(`${at}: alvos da moldura`, shell.count > 5 && shell.small.length === 0, shell);
    check(`${at}: aviso no rodapé`, (await page.locator(".rodape").innerText()).includes("não constitui, por si, indício de ilegalidade"));
    const header = await page.locator(".topo").boundingBox();
    check(`${at}: cabeçalho dentro do ecrã`, header.x === 0 && header.width === SIZES[size].width, header);
    const box = await combobox(page).boundingBox();
    check(`${at}: pesquisa à vista sem deslizar`, (await combobox(page).count()) === 1 && box.y > 0 && box.y + box.height <= SIZES[size].height, box);
    await page.screenshot({ path: join(CAPTURES, `inicio-${size}-${theme}-chegada.png`) });
    const figures = digits(await page.locator(".capa .ds-stats").innerText());
    check(`${at}: números do corpo de dados, com fonte e datas`, [STATS.corpus.contracts, STATS.corpus.politicos, STATS.corpus.companiesTracked].every((n) => figures.includes(String(n))) &&
      [DATED, UNTIL].every((d) => figures.includes(digits(d))));

    const examples = page.locator("[data-exemplo]");
    check(`${at}: três exemplos`, (await examples.count()) === 3);
    for (let i = 0; i < 3; i++) {
      await examples.nth(i).click();
      await page.locator("[role=option]").first().waitFor();
      const state = await searchState(page);
      const wanted = await examples.nth(i).getAttribute("data-exemplo");
      const first = await page.locator("[role=option]").first().evaluate((e) => [e.textContent, e.getAttribute("href")]);
      check(`${at}: exemplo ${i + 1} abre resultados reais, nada escolhido`, state.options > 0 && state.active === null && state.agree && state.focused &&
        state.expanded === "true" && state.query === wanted && state.path === "/" && first.some((t) => t.includes(wanted)), [state, first]);
      const above = await page.locator("[role=option]").first().evaluate((e) => {
        const { x, y, width, height } = e.getBoundingClientRect();
        return e.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      });
      check(`${at}: resultados do exemplo ${i + 1} por cima da página`, above);
      await page.keyboard.press("Escape");
    }

    const field = await page.locator("[data-campo]").evaluate((e) => ({
      hidden: e.getAttribute("aria-hidden"), focusable: e.querySelectorAll("a, button, [tabindex]").length, ids: [...e.children].flatMap((row) => row.textContent.match(/\d+/g)),
      still: [...e.children].every((row) => getComputedStyle(row).animationName === "none"),
    }));
    const contracts = new Set(recent.map((c) => String(c.contractId)));
    const organisations = new Set([...INDEX.e, ...INDEX.b].map(([nif]) => nif).filter((nif) => /^[56]/.test(nif)));
    check(`${at}: identificadores publicados de contratos e organizações`, field.ids.length > 100 && field.ids.every((id) => contracts.has(id) || organisations.has(id)));
    check(`${at}: campo fora dos leitores de ecrã`, field.hidden === "true" && field.focusable === 0);
    check(`${at}: parado com movimento reduzido`, field.still);

    const euros = await page.locator("main").evaluate((main) => {
      const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
      const out = [];
      while (walker.nextNode()) if (/€|\beuros?\b/i.test(walker.currentNode.data) && !walker.currentNode.parentElement.closest("#tabela-recentes, .capa .ds-stats")) out.push(walker.currentNode.data);
      return { out, named: [...main.querySelectorAll("tr")].filter((r) => r.textContent.includes("€") && r.querySelector('a[href^="/politicos/"]')).length };
    });
    check(`${at}: euros só nos contratos e no total`, euros.out.length === 0 && euros.named === 0, euros);
    check(`${at}: sem listas de pessoas por valor`, !/Maiores exposições|Movimentos|Todos os pares|\btier\b/i.test(await page.locator("main").innerText()));
    check(`${at}: sem os valores mensais nos dados da página`, !(await page.content()).includes(String(max[2])));
    check(`${at}: botão da pesquisa com o nome escrito`, (await page.locator("main .pesquisa-botao").innerText()) === "Pesquisar");

    const published = readdirSync(join(ROOT, "findings")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(ROOT, "findings", f), "utf8")))
      .filter((f) => f.status === "published").map((f) => `/findings/${f.findingId}/`).sort();
    const cases = await page.locator('main a[href^="/findings/"]').evaluateAll((all) => all.map((a) => a.getAttribute("href")).filter((h) => h !== "/findings/").sort());
    check(`${at}: só os casos publicados`, published.length > 0 && same(cases, published), cases.length);
    await s.context.close();
  }

  async function checkMotion(size) {
    const s = await session(size, "dark", { reducedMotion: "no-preference" });
    const { page } = s;
    const at = `${s.label} campo de identificadores`;
    await s.open("/");
    const moved = async () => {
      const place = () => page.locator("[data-campo] div").first().evaluate((e) => getComputedStyle(e).transform);
      await page.waitForTimeout(100);
      const before = await place();
      await page.waitForTimeout(400);
      return before !== (await place());
    };
    const button = page.locator("[data-pausar]");
    check(`${at}: move-se, com o botão à vista`, (await moved()) && (await button.isVisible()));
    await page.locator("[data-exemplo]").last().focus();
    await page.keyboard.press("Tab");
    check(`${at}: Tab chega ao botão`, await button.evaluate((e) => e === document.activeElement));
    await page.keyboard.press("Enter");
    check(`${at}: Enter para`, !(await moved()) && (await button.innerText()) === "Retomar movimento");
    await page.keyboard.press("Space");
    check(`${at}: Espaço retoma`, (await moved()) && (await button.innerText()) === "Pausar movimento");
    await s.context.close();
  }

  async function checkRecent(size, theme) {
    const s = await session(size, theme);
    const { page } = s;
    const at = `${s.label} contratos recentes`;
    const rows = () => page.locator("#tabela-recentes tbody tr:visible").evaluateAll((all) => all.map((row) => ({
      ...Object.fromEntries([...row.cells].map((c) => [c.dataset.coluna, c.dataset.valor ?? ""])), base: row.querySelector("a").href,
    })));
    const wanted = recent.map((c) => ({
      contrato: String(c.contractId), data: c.date, adjudicante: c.buyerName, fornecedora: c.companyName, procedimento: c.procedureType,
      titulares: String(c.holderCount), preco: String(c.valueEUR), base: `https://www.base.gov.pt/Base4/pt/detalhe/?type=contratos&id=${c.contractId}`,
    }));
    const state = () => page.locator("#tabela-recentes [data-estado]").innerText();
    const all = page.getByRole("button", { name: `Mostrar os ${recent.length} contratos` });
    await s.open("/");
    check(`${at}: primeiros ${PREVIEW}`, same(await rows(), wanted.slice(0, PREVIEW)) && (await state()) === `${PREVIEW} de ${recent.length} linhas`, await state());
    await all.click();
    check(`${at}: todos, no endereço`, same(await rows(), wanted) && query(page).get("rec") === "todos" && (await state()) === `${recent.length} linhas`, page.url());
    check(`${at}: o foco passa para «Mostrar menos»`, (await page.evaluate(() => document.activeElement.textContent)) === "Mostrar menos");
    await surface(page, `${at} abertos`);
    await page.reload();
    check(`${at}: recarregar mantém todos`, (await rows()).length === recent.length);
    await page.getByRole("button", { name: "Mostrar menos" }).click();
    check(`${at}: volta aos primeiros`, (await rows()).length === PREVIEW && !query(page).has("rec"));
    await page.goBack();
    check(`${at}: recuar repõe todos`, (await rows()).length === recent.length);
    await page.goForward();
    await page.locator("#tabela-recentes th[data-coluna=preco] button").click();
    check(`${at}: ordenar não troca as linhas`, same((await rows()).map((r) => r.contrato).sort(), wanted.slice(0, PREVIEW).map((r) => r.contrato).sort()));
    await s.context.close();
  }

  async function checkMonths(size, theme) {
    const s = await session(size, theme);
    const { page } = s;
    const at = `${s.label} meses`;
    await s.open("/");
    await page.evaluate(() => document.fonts.ready);
    const inView = (key) => page.evaluate((wanted) => {
      const bar = document.querySelector(`#g-mes [data-marca="${wanted}"]`).getBoundingClientRect();
      const box = document.querySelector("#g-mes [data-desliza]").getBoundingClientRect();
      return bar.left >= box.left - 1 && bar.right <= box.right + 1;
    }, key);
    const [firstKey, lastKey] = [monthly[0][0], monthly.at(-1)[0]];
    check(`${at}: abre nos mais recentes`, (await inView(lastKey)) && (await inView(firstKey)) === (size === "desktop"));

    await openTable(page, "g-mes");
    const now = await read(page, "g-mes");
    const wanted = monthly.map(([month, count]) => [month, String(count)]);
    check(`${at}: marcas = dados publicados`, same(now.marks.map((m) => [m.key, m.value]), wanted), now.marks.length);
    check(`${at}: tabela = marcas`, same(now.table.map((r) => [r.mes, r.contratos]), wanted), now.table.length);
    const partial = DATES[1].slice(0, 7);
    check(`${at}: só o mês incompleto é vazado`, same(now.marks.filter((m) => m.hollow).map((m) => m.key), [partial]) &&
      same(now.table.filter((r) => r.periodo === "incompleto").map((r) => r.mes), [partial]));
    const tallest = Math.max(...now.marks.map((m) => m.height));
    check(`${at}: alturas em proporção`, now.marks.every((m) => Math.abs(m.height / tallest - Number(m.value) / max[1]) < 0.001));
    const { scope, rows } = await file(page, "g-mes");
    check(`${at}: CSV = tabela, só com contagens`, agree(rows, now.table) && !Object.keys(rows[0]).some((k) => /valor|eur/i.test(k)) &&
      rows.every((r) => r.data_dos_dados === DATES[0] && r.contratos_ate === DATES[1]), rows[0]);
    check(`${at}: linhas anunciadas`, now.button.endsWith(`${monthly.length} linhas`) && scope.includes(`${monthly.length} linhas`), now.button);
    check(`${at}: eleições como referência, fora das linhas`, now.sentence.includes("referência de calendário, não de explicação") &&
      (await page.locator("#g-mes [data-eleicao]").count()) === 9 && (await page.locator("#g-mes [data-eleicao][data-marca]").count()) === 0);
    const dashes = await page.locator("#g-mes [data-eleicao]").evaluateAll((all) => [...new Set(all.map((e) => `${e.dataset.eleicao} ${getComputedStyle(e).strokeDasharray}`))].sort());
    check(`${at}: traço longo e pontos`, dashes.length === 2 && parseInt(dashes[0].split(" ")[1]) > 3 * parseInt(dashes[1].split(" ")[1]), dashes);
    const labels = await page.locator("#g-mes svg.g-svg text").evaluateAll((all) => all.filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect()).map(({ left, right, top, bottom }) => ({ left, right, top, bottom })));
    check(`${at}: anos e notas sem se tocarem`, labels.length > 20 && labels.every((a, i) => labels.every((b, j) => i >= j || a.right <= b.left || b.right <= a.left || a.bottom <= b.top + 3 || b.bottom <= a.top + 3)));
    check(`${at}: máximo dito no texto`, now.sentence.includes(monthInWords(max[0])) && digits(now.sentence).includes(String(max[1])));
    check(`${at}: fonte, datas e legenda`, ["BASE", DATED, UNTIL].every((t) => now.source.includes(t)) && now.legend.length === 4, now);
    const colours = await page.evaluate(markColours, "g-mes");
    check(`${at}: marcas a 3:1, nenhuma a amarelo`, colours.low.length === 0 && !colours.painted.includes(ACCENT), colours.low);
    await surface(page, `${at} com a tabela aberta`);

    // Every month by keyboard, from the latest back to the first.
    await page.locator(".ds-previa [data-mostra]:visible").focus();
    await page.keyboard.press("Tab");
    check(`${at}: o gráfico é uma paragem do teclado`, await page.evaluate(() => document.activeElement.matches("#g-mes [data-grafico]")));
    const tips = [];
    for (let i = 0; i < monthly.length; i++) {
      if (i) await page.keyboard.press("ArrowLeft");
      const tip = await tipState(page);
      const key = monthly.at(-1 - i)[0];
      tips.push(tip.visible && tip.inside && tip.key === key && tip.text === now.marks.at(-1 - i).tip && tip.text.startsWith(monthInWords(key)) &&
        digits(tip.text.split(" · ")[1]) === String(monthly.at(-1 - i)[1]) && tip.year === key.slice(0, 4) && (key !== max[0] || (await inView(key))));
    }
    check(`${at}: a dica de cada mês diz o mesmo`, tips.every(Boolean), tips.indexOf(false));
    check(`${at}: o primeiro mês fica à vista pelo teclado`, await inView(firstKey));
    await page.keyboard.press("End");
    check(`${at}: End volta ao último`, (await tipState(page)).text.endsWith("mês incompleto") && (await inView(lastKey)));
    await page.keyboard.press("Escape");
    if (size === "phone") {
      const { x, y, width } = await page.locator("#g-mes [data-desliza]").evaluate((e) => (e.scrollIntoView({ block: "center" }), e.getBoundingClientRect().toJSON()));
      const cdp = await s.context.newCDPSession(page);
      const drag = async () => {
        const at = (step) => [{ x: x + width / 2 - 60 + step * 10, y: y + 120 }];
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
        for (let step = 1; step <= 12; step++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(step) });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await page.waitForTimeout(200);
      };
      for (let i = 0; i < 8 && !(await inView(max[0])); i++) await drag();
      check(`${at}: o máximo está ao alcance do dedo`, await inView(max[0]));
      for (let i = 0; i < 20 && !(await inView(firstKey)); i++) await drag();
      check(`${at}: o dedo recua até ao primeiro mês`, await inView(firstKey));
    }
    const svg = (await download(page, () => page.locator("#g-mes [data-imagem=svg]").click())).bytes.toString("utf8");
    check(`${at}: SVG completo e sem dependências`, (svg.match(/<rect/g) ?? []).length > monthly.length && ["eleições autárquicas", "eleições legislativas", "mês incompleto"].every((t) => svg.includes(t)) &&
      !/var\(|class=|href=/.test(svg));
    const png = await download(page, () => page.locator("#g-mes [data-imagem=png]").click());
    writeFileSync(join(CAPTURES, `meses-${size}-${theme}-imagem.png`), png.bytes);
    await page.locator("#g-mes summary").click();
    await page.locator("#g-mes").screenshot({ path: join(CAPTURES, `meses-${size}-${theme}.png`) });
    await s.context.close();
  }

  /** Lines that touch the box of a name, and names that leave their drawing. */
  const crossings = () => [...document.querySelectorAll("#g-grupos [data-painel]:not([hidden]) svg[data-grafico]")].flatMap((svg) => {
    const frame = svg.getBoundingClientRect();
    const names = [...svg.querySelectorAll("text")].map((t) => t.getBoundingClientRect());
    const crossed = [...svg.querySelectorAll("[data-marca]")].flatMap((line) => {
      const { a, d, e, f } = line.getScreenCTM();
      const at = (axis, end) => line[`${axis}${end}`].baseVal.value * (axis === "x" ? a : d) + (axis === "x" ? e : f);
      const [x1, y1, x2, y2] = [at("x", 1), at("y", 1), at("x", 2), at("y", 2)];
      const points = Array.from({ length: 101 }, (_, i) => [x1 + ((x2 - x1) * i) / 100, y1 + ((y2 - y1) * i) / 100]);
      return names.some((n) => points.some(([x, y]) => x > n.left - 1 && x < n.right + 1 && y > n.top && y < n.bottom)) ? [line.dataset.marca] : [];
    });
    return [...crossed, ...names.filter((n) => n.left < frame.left - 1 || n.right > frame.right + 1 || n.top < frame.top - 1 || n.bottom > frame.bottom + 1).map((n) => [n.left - frame.left, n.right - frame.right])];
  });

  /** A line being read is followed by its own ring, and has no year. */
  const lineTip = (page) => page.evaluate(() => {
    const tip = document.querySelector("[data-dica]");
    const box = tip.getBoundingClientRect();
    const ring = document.querySelector("line.g-anel");
    const line = document.querySelector("[data-lida]");
    return {
      key: line?.dataset.marca, visible: !tip.hidden && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight, text: tip.textContent,
      ends: ring && ["x1", "y1", "x2", "y2"].map((k) => ring.getAttribute(k)).join(), ring: ring && getComputedStyle(ring).stroke, line: line && getComputedStyle(line).stroke,
    };
  });

  /** Points along every line drawn in a group, in the window, with the distance to the nearest other line. */
  const pointsOf = (svg) => {
    svg.scrollIntoView({ block: "center" });
    const lines = [...svg.querySelectorAll("[data-marca]")].map((line) => {
      const { a, d, e, f } = line.getScreenCTM();
      const [x1, x2] = [line.x1, line.x2].map((v) => v.baseVal.value * a + e);
      const [y1, y2] = [line.y1, line.y2].map((v) => v.baseVal.value * d + f);
      const at = (t) => [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t];
      return { key: line.dataset.marca, tip: line.dataset.tip, ends: ["x1", "y1", "x2", "y2"].map((k) => line.getAttribute(k)).join(), at };
    });
    return lines.flatMap(({ key, tip, ends, at }) => [0.2, 0.35, 0.5, 0.65, 0.8].map((t) => {
      const [x, y] = at(t);
      const others = lines.filter((l) => l.key !== key).flatMap((l) => Array.from({ length: 1001 }, (_, i) => l.at(i / 1000)));
      return { key, tip, ends, t, x, y, close: others.some(([p, q]) => Math.hypot(p - x, q - y) <= 3) };
    }));
  };

  async function checkLines(size, theme) {
    const phone = size === "phone";
    const s = await session(size, theme, { isMobile: phone });
    const { page } = s;
    const at = `${s.label} grupos`;
    await s.open("/?grp=todos");
    await page.evaluate(() => document.fonts.ready);
    const plots = page.locator("#g-grupos [data-grafico]");
    const read = new Set();
    const wrong = [];
    let [tried, close] = [0, 0];
    for (let i = 0; i < (await plots.count()); i++) {
      const points = await plots.nth(i).evaluate(pointsOf);
      // The scroll that brought it here would close the tip.
      await page.waitForTimeout(150);
      for (const { key, tip, ends, t, x, y, ...point } of points) {
        if (point.close) {
          close++;
          continue;
        }
        tried++;
        // Nothing may be left from the point before.
        await page.keyboard.press("Escape");
        if (phone) await page.touchscreen.tap(x, y);
        else await page.mouse.move(x, y);
        const got = await lineTip(page);
        if (got.visible && got.key === key && got.text === tip && got.ends === ends) read.add(key);
        else wrong.push([key, t, got.key, got.text]);
      }
    }
    console.log(`${at}: ${tried} pontos lidos nas linhas, ${close} de fora por outra linha passar a 3 px ou menos`);
    check(`${at}: cada ponto de uma linha lê essa linha, com o seu realce`, tried > 0 && wrong.length === 0, wrong);
    check(`${at}: todas as linhas lidas`, same([...read].sort(), linked), [read.size, linked.length]);
    for (const key of OVERLAPPING) check(`${at}: linha ${key} lida como ela própria`, read.has(key) && !wrong.some(([k]) => k === key));
    check(`${at}: tocar nas linhas não sai da página`, new URL(page.url()).pathname === "/", page.url());
    await s.context.close();
  }

  /** The pointer opens the tip of a mark of each chart, and leaving the drawing closes it. */
  async function checkPointer(size, theme) {
    const phone = size === "phone";
    const s = await session(size, theme, { isMobile: phone });
    const { page } = s;
    await s.open("/");
    await page.evaluate(() => document.fonts.ready);
    for (const [id, key] of [["g-mes", max[0]], ["g-grupos", await page.locator("#g-grupos [data-marca]").first().getAttribute("data-marca")]]) {
      const spot = await page.locator(`#${id} [data-marca="${key}"]`).evaluate((e) => {
        e.scrollIntoView({ block: "center", inline: "center" });
        const { x, y, width, height } = e.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2, tip: e.dataset.tip };
      });
      // The scroll that brought it here would close the tip.
      await page.waitForTimeout(200);
      const point = (x, y) => (phone ? page.touchscreen.tap(x, y) : page.mouse.move(x, y));
      await point(spot.x, spot.y);
      const tip = await lineTip(page);
      check(`${s.label} início ${id}: o ponteiro mostra a dica da marca`, tip.visible && tip.key === key && tip.text === spot.tip, [tip, spot]);
      await point(2, spot.y);
      check(`${s.label} início ${id}: a dica fecha fora do gráfico`, !(await lineTip(page)).visible);
    }
    await s.context.close();
  }

  /** The other drawings read the nearest mark by column and then by height, worked out here from the boxes. */
  async function checkColumns(size, theme) {
    const phone = size === "phone";
    const s = await session(size, theme, { isMobile: phone });
    const { page } = s;
    for (const [path, name, selector] of [
      ["/design/", "anos", "#g-anos-escuro [data-medida]:not([hidden]) [data-grafico]"],
      ["/design/", "partes", "#g-adj-escuro [data-medida]:not([hidden]) [data-grafico]"],
      ["/politicos/5204/", "sobreposição", "#g-sob [data-grafico]"],
    ]) {
      await s.open(path);
      await page.evaluate(() => document.fonts.ready);
      const points = await page.locator(selector).first().evaluate((plot) => {
        plot.scrollIntoView({ block: "center" });
        const frame = plot.getBoundingClientRect();
        const marks = [...plot.querySelectorAll("[data-marca]")].map((m) => [m.dataset.marca, m.getBoundingClientRect()]);
        const gap = (value, from, to) => Math.max(from - value, value - to, 0);
        const across = [0.03, 0.17, 0.31, 0.45, 0.59, 0.73, 0.87, 0.97];
        const down = [0.06, 0.2, 0.34, 0.5, 0.66, 0.8, 0.94];
        const grid = across.flatMap((h) => down.map((v) => [frame.x + frame.width * h, frame.y + frame.height * v]));
        // A tap on a name, or beside it, opens its page.
        const names = [...document.querySelectorAll("a")].map((e) => e.getBoundingClientRect());
        const free = grid.filter(([x, y]) => plot.contains(document.elementFromPoint(x, y)) &&
          names.every((b) => gap(x, b.left, b.right) + gap(y, b.top, b.bottom) > 12));
        return free.map(([x, y]) => {
          const [[key]] = marks.map(([k, b]) => [k, gap(x, b.left, b.right) * 1000 + gap(y, b.top, b.bottom)]).sort((a, b) => a[1] - b[1]);
          return { x, y, key };
        });
      });
      await page.waitForTimeout(150);
      const wrong = [];
      for (const { x, y, key } of points) {
        await page.keyboard.press("Escape");
        if (phone) await page.touchscreen.tap(x, y);
        else await page.mouse.move(x, y);
        const got = await page.evaluate(() => {
          const [tip, mark] = [document.querySelector("[data-dica]"), document.querySelector("[data-lida]")];
          return !tip.hidden && mark?.dataset.tip === tip.textContent && mark.dataset.marca;
        });
        if (got !== key) wrong.push([x, y, key, got]);
      }
      const keys = new Set(points.map((p) => p.key)).size;
      check(`${s.label} ${name}: lê a marca mais próxima por coluna e depois por altura`, points.length >= 15 && keys > 3 && wrong.length === 0, [points.length, keys, wrong]);
    }
    await s.context.close();
  }

  /** The file drawn by itself: what is left of each mark after clipping, per group. */
  const drawnGroups = () => {
    const root = document.querySelector("body > svg");
    const origin = root.getBoundingClientRect();
    const seen = (e) => {
      const { left, top, right, bottom } = e.getBoundingClientRect();
      const box = { left, top, right, bottom };
      for (let p = e.parentElement; p !== root; p = p.parentElement) {
        if (!(p instanceof SVGSVGElement) || getComputedStyle(p).overflow === "visible") continue;
        // The matrix of a nested drawing starts at its own corner.
        const { e: x, f: y } = p.getScreenCTM();
        box.left = Math.max(box.left, x);
        box.top = Math.max(box.top, y);
        box.right = Math.min(box.right, x + p.width.baseVal.value);
        box.bottom = Math.min(box.bottom, y + p.height.baseVal.value);
      }
      return { x: (left + right) / 2 - origin.x, y: (top + bottom) / 2 - origin.y, width: box.right - box.left, height: box.bottom - box.top, fill: getComputedStyle(e).fill };
    };
    return [...root.children].filter((e) => e.matches("svg") && e.querySelector("text")).map((panel) => {
      const { e: x, f: y } = panel.getScreenCTM();
      const line = ({ x1, y1, x2, y2 }) => [x1, y1, x2, y2].map((v, i) => v.baseVal.value + (i % 2 ? y - origin.y : x - origin.x));
      return {
        squares: [...panel.querySelectorAll("rect")].filter((r) => getComputedStyle(r).fill !== "none").map(seen),
        circles: [...panel.querySelectorAll("circle")].map(seen),
        lines: [...panel.querySelectorAll("line")].map(line),
      };
    });
  };

  /** Colours of the PNG at some offsets from the middle of each mark, in units of the drawing. */
  const pixelsAt = async ([data, spots, offsets]) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [image.width, image.height];
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const scale = image.width / document.querySelector("body > svg").getBoundingClientRect().width;
    const colour = (x, y) => `rgb(${[...context.getImageData(Math.floor(x * scale), Math.floor(y * scale), 1, 1).data.slice(0, 3)].join(", ")})`;
    return spots.map(({ x, y }) => offsets.map(([dx, dy]) => colour(x + dx, y + dy)));
  };

  /** Every entity a square, every holder a circle and every declaration a line, in both files. */
  async function checkGroupImage(at, svg, png) {
    const context = await browser.newContext({ offline: true });
    const alone = await context.newPage();
    await alone.setContent(`<body style="margin:0">${svg}</body>`);
    const groups = await alone.evaluate(drawnGroups);
    const [squares, circles, lines] = ["squares", "circles", "lines"].map((kind) => groups.flatMap((g) => g[kind]));
    const count = (part) => new Set(linked.map((key) => key.split("|")[part])).size;
    const [holders, entities] = [count(0), count(1)];
    const counts = [squares.length, circles.length, lines.length];
    check(`${at}: um quadrado por entidade, um círculo por titular, uma linha por par`, same(counts, [entities, holders, linked.length]), [counts, entities, holders]);
    const near = (a, b) => Math.abs(a - b) < 0.1;
    check(`${at}: quadrados inteiros no SVG, de 10×10`, squares.length > 0 && squares.every((q) => near(q.width, 10) && near(q.height, 10)), squares.slice(0, 3));
    check(`${at}: círculos inteiros no SVG`, circles.length > 0 && circles.every((c) => near(c.width, 11) && near(c.height, 11)), circles.slice(0, 3));
    check(`${at}: cada linha vai de um quadrado a um círculo`, groups.every((g) => g.lines.every(([x1, y1, x2, y2]) =>
      g.squares.some((q) => near(q.x, x1) && near(q.y, y1)) && g.circles.some((c) => near(c.x, x2) && near(c.y, y2)))));
    const card = await alone.locator("body > svg > rect").first().evaluate((e) => getComputedStyle(e).fill);
    const data = png.toString("base64");
    // The corners tell a square from the end of a line; the last point is just outside, on the side without lines.
    const corners = await alone.evaluate(pixelsAt, [data, squares, [[-4, -4], [4, -4], [-4, 4], [4, 4], [-7, 0]]]);
    const missing = corners.filter((colours, i) => !same(colours, [...Array(4).fill(squares[i].fill), card]));
    check(`${at}: um quadrado pintado no PNG em cada entidade`, corners.length === entities && missing.length === 0, [missing.length, missing[0], squares[0]?.fill, card]);
    const round = await alone.evaluate(pixelsAt, [data, circles, [[0, 0], [5, -5]]]);
    check(`${at}: um círculo pintado no PNG em cada titular`, round.length === holders && round.every((colours, i) => same(colours, [circles[i].fill, card])), round[0]);
    await context.close();
  }

  async function checkGroups(size, theme) {
    const s = await session(size, theme, { permissions: ["clipboard-read", "clipboard-write"], isMobile: size === "phone" });
    const { page } = s;
    const at = `${s.label} grupos`;
    const usual = size === "phone" ? 2 : 6;
    await s.open("/");
    await page.evaluate(() => document.fonts.ready);
    const total = await page.locator("#g-grupos [data-painel]").count();
    const more = page.getByRole("button", { name: `Mostrar ${total} grupos` });
    check(`${at}: ${usual} de ${total} à chegada`, (await read(page, "g-grupos")).panels === usual && usual < total);
    await openTable(page, "g-grupos");
    for (const all of [false, true]) {
      if (all) await more.click();
      const now = await read(page, "g-grupos");
      const step = `${at} ${all ? "todos" : usual}`;
      check(`${step}: âmbito`, now.panels === (all ? total : usual) && now.extent === (all ? `${total} grupos` : `${usual} de ${total} grupos`), now.extent);
      check(`${step}: o texto separa os pares dos grupos`, [`${pairs.length} pares`, `${pairs.length - linked.length} são pares isolados`, `${total} grupos`, `${now.marks.length} pares.`].every((t) => now.sentence.includes(t)), now.sentence);
      check(`${step}: uma linha da tabela por traço`, same(now.table.map((r) => `${r.holderId}|${r.nif}`), now.marks.map((m) => m.key)), [now.marks.length, now.table.length]);
      if (all) check(`${step}: todos os pares ligados, uma vez`, same(now.marks.map((m) => m.key).sort(), linked), [now.marks.length, linked.length]);
      check(`${step}: a dica tem os nomes completos`, now.marks.every((m, i) => m.tip === `${now.table[i].holder} declarou participação social em ${now.table[i].entity}`));
      const { scope, name, rows } = await file(page, "g-grupos");
      check(`${step}: CSV = tabela`, agree(rows, now.table) && scope.includes(`${rows.length} linhas`) && name.includes(all ? "todos" : `-${usual}-`), name);
      const crossed = await page.evaluate(crossings);
      check(`${step}: nenhuma linha passa por um nome`, crossed.length === 0, crossed);
      const names = await page.locator("#g-grupos [data-painel]:not([hidden]) [data-nome]").evaluateAll((links) => links.map((a) => [a.getAttribute("href"), a.getAttribute("aria-label")]));
      check(`${step}: nomes completos nas ligações`, names.length > 0 && names.every(([href, name]) =>
        pairs.some((p) => (href === `/empresas/${p.companyNif}/` && name === p.companyName) || (href === `/politicos/${p.holderId}/` && name === p.politicoName))));
      check(`${step}: sem dinheiro`, !/€|\beuros?\b/i.test(await page.locator("#g-grupos").innerHTML()));
      const colours = await page.evaluate(markColours, "g-grupos");
      check(`${step}: marcas a 3:1, nenhuma a amarelo`, colours.low.length === 0 && !colours.painted.includes(ACCENT), colours.low);
      await surface(page, step);
    }
    await page.locator("#g-grupos summary").click();
    await page.locator("#g-grupos").screenshot({ path: join(CAPTURES, `grupos-${size}-${theme}.png`) });
    check(`${at}: no endereço`, query(page).get("grp") === "todos", page.url());
    const panels = async (from = page) => (await read(from, "g-grupos")).panels;
    await page.reload();
    check(`${at}: recarregar mantém todos`, (await panels()) === total);
    await page.getByRole("button", { name: `Mostrar os ${recent.length} contratos` }).click();
    const link = await copied(page, "g-grupos");
    await page.goBack();
    check(`${at}: recuar os contratos não fecha os grupos`, (await panels()) === total && !query(page).has("rec"));
    await page.locator("#g-grupos").getByRole("button", { name: "Mostrar menos" }).click();
    check(`${at}: volta a ${usual}`, (await panels()) === usual && !query(page).has("grp"));
    await page.goBack();
    check(`${at}: recuar repõe todos`, (await panels()) === total);
    const other = await session(size === "phone" ? "desktop" : "phone", null);
    await other.page.goto(link, { waitUntil: "load" });
    check(`${at}: a ligação abre todos os grupos e contratos`, (await panels(other.page)) === total &&
      (await other.page.locator("#tabela-recentes tbody tr:visible").count()) === recent.length && new URL(link).hash === "#g-grupos", link);
    await other.context.close();

    // The two lines that cross have the same box; each one is read by itself.
    const crossing = page.locator("#g-grupos [data-painel='1'] [data-grafico]");
    await crossing.focus();
    const lines = new Set();
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press(i ? "ArrowRight" : "Home");
      const tip = await lineTip(page);
      lines.add(`${tip.text} ${tip.ends}`);
      check(`${at}: linha ${i + 1} lida pelo teclado`, tip.visible && tip.ring === ACCENT && tip.line !== ACCENT, tip);
    }
    check(`${at}: cada linha tem o seu realce`, lines.size === (await crossing.locator("[data-marca]").count()), [...lines]);
    await page.keyboard.press("Escape");

    const spot = await page.locator("#g-grupos [data-painel='0'] [data-marca]").first().evaluate((e) => {
      e.scrollIntoView({ block: "center" });
      const { x, y, width, height } = e.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2, tip: e.dataset.tip };
    });
    // The scroll that brought it here would close the tip.
    await page.waitForTimeout(200);
    if (size === "phone") await page.touchscreen.tap(spot.x, spot.y);
    else await page.mouse.click(spot.x, spot.y);
    await page.waitForTimeout(200);
    const tip = await lineTip(page);
    check(`${at}: tocar numa linha lê-a e não sai da página`, new URL(page.url()).pathname === "/" && tip.visible && tip.text === spot.tip, [tip.text, spot.tip, page.url()]);

    const svg = (await download(page, () => page.locator("#g-grupos [data-imagem=svg]").click())).bytes.toString("utf8");
    check(`${at}: SVG com todos os grupos, sem ligações nem dependências`, (svg.match(/<circle/g) ?? []).length >= total && svg.includes("participação social declarada") && !/var\(|class=|href=/.test(svg));
    const png = await download(page, () => page.locator("#g-grupos [data-imagem=png]").click());
    writeFileSync(join(CAPTURES, `grupos-${size}-${theme}-imagem.png`), png.bytes);
    await checkGroupImage(`${at} imagem`, svg, png.bytes);
    await page.locator("#g-grupos [data-nome]").last().click();
    await page.waitForURL(/\/politicos\/\d+\/$/);
    check(`${at}: o nome abre a página`, true);
    await s.context.close();
  }

  /** Names of the groups on the narrowest phones: inside the drawing, or at 320 px inside its card. */
  async function checkGroupNames() {
    for (const [width, frame] of [[1440, "svg"], [390, "svg"], [375, "svg"], [360, "svg"], [320, ".g-grupo"]]) {
      const s = await session("phone", "light", { viewport: { width, height: 800 } });
      await s.open("/?grp=todos");
      await s.page.evaluate(() => document.fonts.ready);
      const { count, out, unnamed } = await s.page.locator("#g-grupos").evaluate((figure, frame) => {
        const names = [...figure.querySelectorAll("[data-nome]")];
        const texts = names.flatMap((a) => [...a.querySelectorAll("text")]);
        return {
          count: texts.length,
          out: texts.filter((t) => { const [box, edge] = [t.getBoundingClientRect(), t.closest(frame).getBoundingClientRect()]; return box.right > edge.right + 0.5 || box.left < edge.left - 0.5; }).map((t) => t.textContent),
          unnamed: names.filter((a) => !a.getAttribute("aria-label").replace(/\s/g, "").startsWith(a.querySelector("text").textContent.replace(/[\s…]/g, ""))).length,
        };
      }, frame);
      check(`${width} px grupos: nomes dentro ${frame === "svg" ? "do desenho" : "do cartão"}, e por inteiro na ligação`, count > 60 && out.length === 0 && unnamed === 0, [count, out, unnamed]);
      await s.context.close();
    }
  }

  for (const size of Object.keys(SIZES)) {
    for (const theme of THEMES) {
      await checkCover(size, theme);
      await checkRecent(size, theme);
      await checkMonths(size, theme);
      await checkGroups(size, theme);
      await checkPointer(size, theme);
      await checkLines(size, theme);
      await checkColumns(size, theme);
    }
    await checkMotion(size);
  }
  await checkGroupNames();
}

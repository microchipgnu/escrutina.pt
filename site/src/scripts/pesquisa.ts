/**
 * The search page. The address is the only state of the view: every control
 * writes it and `show` draws what it says from the files read so far, so a late
 * answer can only fill in the view that is on screen.
 */
import type { ContractsFile, ExplorerIndex } from "../../../src/analysis/lib/search-files";
import {
  addressOf, asksForContracts, EMPTY_CATALOG, hasLinks, normalQuery, ordersOf, PAGE_SIZE, readQuery, search, TYPE_NAMES, TYPES, withContracts, withIndex,
  type LinkCode, type Order, type Query, type Results, type Type,
} from "../../../src/analysis/lib/search-results";
import { orderName, searchDataset } from "../../../src/analysis/lib/search-export";
import { OtherDayError } from "../../../src/analysis/lib/search-suggestions";
import type { Stamp } from "../../../src/analysis/lib/person-guard";
import { resultTable } from "../../../src/analysis/lib/search-tables";
import { formatCount, formatDataDate } from "../lib/ui";
import { readStamp, type Offer } from "./export-data";
import { offerInstead, refresh } from "./export-panel";
import { SEARCH_EVENT } from "./omnibox";
import { element } from "./element";
import { drawTable, link } from "./results-table";
import { contractsFile, readExplorer, searchIndex } from "./search-data";
import { copyLink } from "./share";

const PREVIEW = 5;

const root = document.querySelector<HTMLElement>("[data-resultados]")!;
const box = document.querySelector<HTMLElement>("[data-pesquisa]")!;
const input = box.querySelector("input")!;
const get = <T extends HTMLElement = HTMLElement>(selector: string, from: ParentNode = root) => from.querySelector<T>(selector)!;
const every = <T extends HTMLElement = HTMLElement>(selector: string) => [...root.querySelectorAll<T>(selector)];

const day = root.dataset.snapshot!;
const [from, to] = root.dataset.anos!.split("-").map(Number) as [number, number];

/* ──────────── The two files ──────────── */

type State = "unread" | "reading" | "ready" | "failed" | "other day";
interface Source<T> {
  state: State;
  read(): Promise<T>;
  use(file: T): void;
  /** What was read is not to be shown: a retry asks for the file again. */
  drop(): void;
}

let catalog = EMPTY_CATALOG;
const index: Source<ExplorerIndex> = {
  state: "unread",
  read: () => readExplorer(day, [from, to]),
  use: (file) => (catalog = withIndex(catalog, file)),
  drop() {
    searchIndex.forget();
    catalog = { ...EMPTY_CATALOG, records: { ...EMPTY_CATALOG.records, k: catalog.records.k } };
  },
};
const contracts: Source<ContractsFile> = {
  state: "unread",
  read: () => contractsFile.read(day),
  use: (file) => (catalog = withContracts(catalog, file)),
  drop() {
    contractsFile.forget();
    catalog = { ...catalog, records: { ...catalog.records, k: null } };
  },
};

async function need<T>(source: Source<T>): Promise<void> {
  if (source.state === "ready" || source.state === "reading") return;
  // Since it was refused the search box may have read the same file again: a retry asks for a new one.
  if (isFault(source.state)) source.drop();
  source.state = "reading";
  try {
    source.use(await source.read());
    source.state = "ready";
  } catch (error) {
    source.state = error instanceof OtherDayError ? "other day" : "failed";
  }
  draw();
}

const isFault = (state: State) => state === "failed" || state === "other day";
const fileOf = (type: Type): Source<unknown> => (type === "k" ? contracts : index);

/* ──────────── Address ──────────── */

const asked = (): Query => readQuery(new URLSearchParams(location.search));

function show(): void {
  const query = asked();
  void need(index);
  if (asksForContracts(query)) void need(contracts);
  draw();
}

const isHere = (address: string) => new URL(address, location.href).href === location.href;

function open(address: string): void {
  if (!isHere(address)) history.pushState(null, "", address);
  input.value = asked().q;
  show();
}

/** What is typed counts too: a filter applies to what the reader has in front of them. */
const change = (part: Partial<Query> = {}) => open(addressOf({ ...asked(), q: input.value, page: 1, ...part }));

/* ──────────── Drawing ──────────── */

const quoted = (q: string) => [" para «", element("mark", { class: "ds-termo" }, q), "»"];

/** Types of the view, in order. */
const typesOf = ({ type, links }: Query): Type[] => TYPES.filter((each) => (type ? each === type : !links.length || hasLinks(each)));

function drawSummary({ query, total }: Results): void {
  const types = typesOf(query);
  const states = types.map((type) => fileOf(type).state);
  const pending = states.some((state) => state === "reading" || state === "unread");
  const where = query.type ? ` em ${TYPE_NAMES[query.type].toLowerCase()}` : "";
  const term = query.q ? quoted(query.q) : [];
  const parts: (Node | string)[] = [];
  if (!states.includes("ready")) parts.push(pending ? "A carregar os dados da pesquisa…" : "Sem dados para mostrar resultados", ...(pending ? [] : term));
  else {
    // Nothing found so far is not nothing at all.
    if (total || states.every((state) => state === "ready")) parts.push(element("strong", {}, formatCount(total)), total === 1 ? " resultado" : " resultados", ...term, where);
    else parts.push("Nada encontrado no que foi lido até agora", ...term);
    const late = (source: Source<unknown>) => (isFault(source.state) ? "por ler" : "a carregar");
    if (types.some((type) => fileOf(type) === contracts) && contracts.state !== "ready") parts.push(` · contratos ${late(contracts)}`);
    if (types.some((type) => fileOf(type) === index) && index.state !== "ready") parts.push(` · os outros tipos ${late(index)}`);
  }
  const summary = get("[data-resumo]");
  const next = element("p", {}, ...parts);
  // Said again only when it changes.
  if (summary.innerHTML !== next.innerHTML) summary.replaceChildren(...next.childNodes);
  get(".ds-resumo .ds-fonte").hidden = !states.includes("ready");
}

function countText(type: Type | null, { counts, query }: Results): string {
  if (type) return counts[type] === null ? "" : formatCount(counts[type]);
  // Under a link class only holders and entities are counted.
  const seen = TYPES.filter((each) => !query.links.length || hasLinks(each)).map((each) => counts[each]);
  return seen.includes(null) ? "" : formatCount(seen.reduce<number>((n, count) => n + count!, 0));
}

function drawControls(results: Results): void {
  const { query } = results;
  const press = (button: HTMLElement, on: boolean) => button.setAttribute("aria-pressed", String(on));
  for (const chip of every("[data-tipo]")) {
    const type = (chip.dataset.tipo || null) as Type | null;
    press(chip, type === query.type);
    get("[data-conta]", chip).textContent = countText(type, results);
  }
  const types = get<HTMLSelectElement>("[data-escolhe-tipo]");
  for (const option of types.options) {
    const type = (option.value || null) as Type | null;
    option.textContent = [type ? TYPE_NAMES[type] : "Todos", countText(type, results)].filter(Boolean).join(" · ");
  }
  types.value = query.type ?? "";
  get("[data-filtros-ligacao]").hidden = !hasLinks(query.type);
  for (const chip of every("[data-lig]")) press(chip, query.links.includes(chip.dataset.lig as LinkCode));
  press(get("[data-com]"), query.withContracts);
  const active = query.links.length + Number(query.withContracts);
  get("[data-abre-filtros]").textContent = active ? `Filtros · ${active}` : "Filtros";
  const orders = get<HTMLSelectElement>("[data-ordem]");
  orders.replaceChildren(...ordersOf(query.type).map((order) => element("option", { value: order }, orderName(order, query))));
  orders.value = query.order;
}

const rowsOf = (type: Type, { query, hits }: Results) => (query.type === type ? hits[type] : hits[type].slice(0, PREVIEW));

/** Every table of the view, or null when the guard refuses one: then its whole file failed. */
function tablesOf(results: Results): Map<Type, HTMLTableElement> | null {
  const tables = new Map<Type, HTMLTableElement>();
  for (const type of typesOf(results.query)) {
    const rows = rowsOf(type, results);
    if (!rows.length) continue;
    try {
      const stamp = { sources: type === "k" ? ["BASE" as const] : ["EpT" as const, "BASE" as const], date: day };
      tables.set(type, drawTable(resultTable(type, rows, [from, to]), { labelledBy: `resultado-${type}`, caption: TYPE_NAMES[type], stamp }));
    } catch {
      const source = fileOf(type);
      source.state = "failed";
      source.drop();
      return null;
    }
  }
  return tables;
}

function drawGroup(type: Type, results: Results, table: HTMLTableElement | undefined): void {
  const { query, counts } = results;
  const group = get(`[data-grupo=${type}]`);
  const { state } = fileOf(type);
  const single = query.type === type;
  const total = counts[type];
  // In the view of every type, one that has nothing takes no room. A file that failed is not nothing.
  group.hidden = !typesOf(query).includes(type) || (total === null ? type !== "k" : total === 0);
  if (group.hidden) return void get("[data-linhas]", group).replaceChildren();
  const rows = rowsOf(type, results);
  group.toggleAttribute("data-previa", !single);
  get("[data-conta]", group).textContent = total === null ? "" : formatCount(total);
  const more = get<HTMLAnchorElement>("[data-ver]", group);
  more.hidden = single || !total;
  more.href = addressOf({ ...query, type, page: 1 });
  more.textContent = total === 1 ? "Ver o resultado" : `Ver ${type === "e" || type === "d" ? "as" : "os"} ${formatCount(total)}`;
  get("[data-linhas]", group).replaceChildren(...(table ? [table] : []));
  const start = (query.page - 1) * PAGE_SIZE;
  get("[data-intervalo]", group).textContent = total === null
    ? isFault(state) ? "" : "A carregar os contratos…"
    : single ? `${formatCount(start + 1)}–${formatCount(start + rows.length)} de ${formatCount(total)}` : "";
  // Its date is that of a file that was read.
  get(".ds-fonte", group).hidden = total === null;
  if (type === "k") drawFault("contratos", contracts.state, "ficheiro dos contratos");
}

function drawFault(name: string, state: State, file: string): void {
  const notice = get(`[data-falha=${name}]`);
  notice.hidden = !isFault(state);
  get("p", notice).textContent = state === "other day"
    ? `O ${file} não é de ${formatDataDate(day)}, a data desta página.`
    : `Não foi possível ler o ${file}.`;
}

function drawNotes({ query, counts, total, outside }: Results): void {
  const out = get("[data-fora]");
  const { contract, entity } = outside;
  out.replaceChildren(
    ...(entity ? [`NIF ${entity.nif}, fora destas listas: `, link(entity.href, "procurar a entidade no Portal BASE", "ligacao"), " "] : []),
    ...(contract ? [`${contract.id} como n.º de contrato: `, link(contract.href, "abrir no Portal BASE", "ligacao")] : []),
  );
  out.hidden = !contract && !entity;

  const nothing = get("[data-nada]");
  nothing.hidden = total > 0 || !typesOf(query).every((type) => counts[type] !== null);
  const filtered = query.type !== null || query.links.length > 0 || query.withContracts;
  get("strong", nothing).textContent = `Nenhum resultado${query.q ? ` para «${query.q}»` : ""}${query.type === "k" ? " nos contratos desta pesquisa, só uma parte do Portal BASE" : filtered ? " com este tipo e estes filtros" : ""}.`;
  const clear = get<HTMLAnchorElement>("a", nothing);
  clear.hidden = !filtered;
  clear.href = addressOf({ ...query, type: null, links: [], withContracts: false, order: "rel", page: 1 });

  const others = get("[data-outros]");
  others.hidden = query.type !== null || !query.links.length || index.state !== "ready";
  others.replaceChildren("O tipo de ligação só existe em titulares e entidades. Nos outros tipos: ", ...TYPES.filter((type) => !hasLinks(type) && counts[type] !== 0).flatMap((type, i) => {
    const count = countText(type, { counts, query } as Results);
    return [i ? " · " : "", link(addressOf({ ...query, type, page: 1 }), `${TYPE_NAMES[type]}${count && ` (${count})`}`, "ligacao")];
  }));
}

function drawPages({ query, lastPage }: Results): void {
  const pages = get("[data-paginas]");
  pages.hidden = lastPage === 1;
  get("span", pages).textContent = `Página ${formatCount(query.page)} de ${formatCount(lastPage)}`;
  for (const [rel, page] of [["prev", query.page - 1], ["next", query.page + 1]] as const) {
    const way = get<HTMLAnchorElement>(`[rel=${rel}]`, pages);
    way.hidden = page < 1 || page > lastPage;
    way.href = addressOf({ ...query, page });
  }
}

const NAV: Partial<Record<Type, string>> = { p: "/politicos/", e: "/empresas/", b: "/adjudicantes/", k: "/pesquisa/?tipo=k", c: "/findings/" };

function drawMenu({ type }: Query): void {
  for (const item of document.querySelectorAll(".nav a")) {
    if (type && item.getAttribute("href") === NAV[type]) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
}

function draw(): void {
  const results = search(catalog, asked());
  const tables = tablesOf(results);
  // Without the refused file.
  if (!tables) return draw();
  const { query, counts } = results;
  // What does not exist leaves the address; the last page is known only once its file is read.
  const known = query.type === null || counts[query.type] !== null;
  const address = addressOf(known ? query : normalQuery(asked()));
  if (!isHere(address)) history.replaceState(history.state, "", address);
  drawSummary(results);
  drawControls(results);
  drawFault("indice", index.state, "índice de pesquisa");
  for (const type of TYPES) drawGroup(type, results, tables.get(type));
  drawNotes(results);
  drawPages(results);
  drawMenu(query);
  get("[data-ligacao]").hidden = true;
  refresh();
}

/* ──────────── Export ──────────── */

const FILE_NAMES = new Map<Source<unknown>, string>([[index, "índice de pesquisa"], [contracts, "ficheiro dos contratos"]]);

/** The whole selection, once every file it is made of was read; never part of it. */
function offer(): Offer {
  const query = asked();
  const missing = [...new Set(typesOf(query).map(fileOf))].filter((source) => source.state !== "ready");
  if (missing.length) {
    const failed = missing.filter((source) => isFault(source.state));
    const names = (failed.length ? failed : missing).map((source) => FILE_NAMES.get(source)).join(" e o ");
    return failed.length
      ? { waiting: `Falta ler o ${names}. Sem ele a seleção não está completa e não há ficheiro.`, retry: show }
      : { waiting: `A ler o ${names}…` };
  }
  const dataset = searchDataset(search(catalog, query), [from, to], stampOf(query.type));
  return { dataset, address: location.href };
}

function stampOf(type: Type | null): Stamp {
  const shown = get(type ? `[data-grupo=${type}] .ds-fonte` : ".ds-resumo .ds-fonte");
  return { ...readStamp(shown), ...(type !== "d" && type !== "c" && { until: root.dataset.ate! }) };
}

offerInstead(() => ({ choices: [{ key: "pesquisa", group: "Pesquisa", name: "Resultados da pesquisa", offer }], chosen: "pesquisa" }));

/* ──────────── Controls ──────────── */

root.addEventListener("click", (event) => {
  const target = (event.target as Element).closest<HTMLElement>("button, a");
  if (!target) return;
  const { tipo, lig } = target.dataset;
  if (target.matches("[data-tipo]")) change({ type: (tipo || null) as Type | null });
  else if (lig) {
    const { links } = asked();
    const code = lig as LinkCode;
    change({ links: links.includes(code) ? links.filter((each) => each !== code) : [...links, code] });
  } else if (target.matches("[data-com]")) change({ withContracts: !asked().withContracts });
  else if (target.matches("[data-tentar]")) {
    // The button leaves the page with the notice.
    get("[data-resumo]").focus();
    if (input.value.trim() === asked().q) show();
    else change();
  } else if (target.matches("[data-abre-filtros]")) target.setAttribute("aria-expanded", String(target.getAttribute("aria-expanded") !== "true"));
  else if (target.matches("[data-partilhar]")) void copyLink(target, location.href, get("[data-ligacao]"));
  else if (target.getAttribute("href")?.startsWith("/pesquisa/") && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    open(target.getAttribute("href")!);
    // The link is gone, or is now another one: reading goes on from the top.
    box.scrollIntoView();
    get("[data-resumo]").focus({ preventScroll: true });
  }
});
get("[data-escolhe-tipo]").addEventListener("change", (event) => change({ type: ((event.target as HTMLSelectElement).value || null) as Type | null }));
get("[data-ordem]").addEventListener("change", (event) => change({ order: (event.target as HTMLSelectElement).value as Order }));
box.addEventListener(SEARCH_EVENT, (event) => {
  event.preventDefault();
  change();
});
window.addEventListener("popstate", () => {
  input.value = asked().q;
  show();
});

input.value = asked().q;
show();

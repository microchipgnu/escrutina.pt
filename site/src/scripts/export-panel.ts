/**
 * The export panel. It opens over the page, says what the file will have before
 * it is made, and gives the same rows in three formats. Everything it says comes
 * from one dataset; while there is none it says what is missing.
 */
import { citationOf, datasetProblem, exportFile, factsOf, fieldsOf, fileNameOf, FORMATS, previewOf, type Dataset, type Format } from "../../../src/analysis/lib/export";
import { counted, number } from "../../../src/analysis/lib/words";
import { answer } from "./announce";
import { element } from "./element";
import { choicesIn, type Choice } from "./export-data";
import { copy, copyLink, save } from "./share";

const panel = document.querySelector<HTMLElement>("[data-painel-exportar]");
const dialog = panel instanceof HTMLDialogElement ? panel : null;
const get = <T extends HTMLElement = HTMLElement>(selector: string) => panel!.querySelector<T>(selector)!;

let choices: readonly Choice[] = [];
let chosen: string | null = null;
let format: Format = "excel";
let offered: { dataset: Dataset; address: string } | null = null;
let retry: (() => void) | undefined;
let opener: HTMLElement | null = null;

/** The day of the reader, not of the data. */
function today(): string {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

function drawChoices(): void {
  const groups = [...new Set(choices.map((c) => c.group))];
  get("[data-conjuntos]").replaceChildren(...groups.flatMap((group) => [
    ...(groups.length > 1 ? [element("h4", {}, group)] : []),
    ...choices.filter((c) => c.group === group).map((c) => element("label", { class: "ds-conjunto" },
      element("input", { type: "radio", name: "conjunto", value: c.key, checked: c.key === chosen && "" }),
      element("span", {}, c.name, ...(c.detail ? [element("small", {}, c.detail)] : [])))),
  ]));
}

function drawFormat(): void {
  for (const button of panel!.querySelectorAll<HTMLElement>("[data-formato]")) button.setAttribute("aria-pressed", String(button.dataset.formato === format));
  if (!offered) return;
  const { dataset } = offered;
  const total = dataset.rows.length;
  get("[data-nota-formato]").textContent = `${FORMATS[format].note}.`;
  get("[data-nome-ficheiro]").textContent = fileNameOf(dataset, format);
  const button = get<HTMLButtonElement>("[data-descarregar]");
  button.textContent = `Descarregar · ${counted(total, "linha", "linhas")} · ${FORMATS[format].label}`;
  button.disabled = total === 0;
  get("[data-sem-linhas]").hidden = total > 0;
  const rows = previewOf(dataset, format);
  const fields = fieldsOf(dataset);
  get("[data-previa-ficheiro]").hidden = total === 0;
  get("[data-conta-previa]").textContent = `${number(rows.length)} de ${counted(total, "linha", "linhas")}, ${counted(fields.length, "campo", "campos")}.`;
  get("table").replaceChildren(
    element("thead", {}, element("tr", {}, ...fields.map(({ key }) => element("th", { scope: "col" }, key)))),
    element("tbody", {}, ...rows.map((row) => element("tr", {}, ...row.map((text) => element("td", {}, text))))),
  );
}

function wait(text: string, again?: () => void): void {
  offered = null;
  retry = again;
  get("[data-pronto]").hidden = true;
  get("[data-espera]").hidden = false;
  // Said again only when it changes.
  const words = get("[data-espera] p");
  if (words.textContent !== text) words.textContent = text;
  get("[data-tentar-exportar]").hidden = !again;
}

function draw(): void {
  const choice = choices.find((c) => c.key === chosen);
  if (!choice) return wait("Escolha um conjunto para ver o que leva o ficheiro.");
  const offer = choice.offer();
  if ("waiting" in offer) return wait(offer.waiting, offer.retry);
  if (datasetProblem(offer.dataset)) return wait("Este conjunto não pode ser exportado: os seus dados não passaram na verificação deste sítio.");
  offered = offer;
  get("[data-espera]").hidden = true;
  get("[data-factos]").replaceChildren(...factsOf(offer.dataset).map(([term, text]) => element("div", {}, element("dt", {}, term), element("dd", {}, text))));
  get("[data-citacao]").textContent = citationOf(offer.dataset, { today: today(), address: offer.address });
  get(".g-ligacao").hidden = true;
  drawFormat();
  get("[data-pronto]").hidden = false;
}

const isOpen = () => (dialog ? dialog.open : panel !== null);

/** What was offered may have changed: a file was read, or another view is asked for. */
export function refresh(): void {
  if (isOpen()) draw();
}

export function choose(key: string | null): void {
  chosen = key;
  drawChoices();
  draw();
}

export function show(own: readonly Choice[], key: string | null, start: Format = "excel"): void {
  choices = own;
  format = start;
  choose(key);
}

function open(button: HTMLElement, own: readonly Choice[], key: string | null, start?: Format): void {
  opener = button;
  // Around the button that opened it, as the tip of a chart.
  dialog!.dataset.theme = button.closest<HTMLElement>("[data-theme]")!.dataset.theme;
  dialog!.showModal();
  show(own, key, start);
  dialog!.scrollTop = 0;
}

function download(): void {
  if (!offered?.dataset.rows.length) return;
  const { name, type, text } = exportFile(offered.dataset, format);
  save(new Blob([text], { type }), name);
}

function copyCitation(button: HTMLElement): void {
  const words = get("[data-citacao]");
  void copy(button, words.textContent!, { done: "Citação copiada", selected: "A citação ficou selecionada." }, () => getSelection()!.selectAllChildren(words));
}

/* ──────────── Page ──────────── */

let provide: (() => { choices: Choice[]; chosen: string | null }) | null = null;
/** A page whose rows are not all on screen says itself what can be taken. */
export function offerInstead(own: NonNullable<typeof provide>): void {
  provide = own;
}

/** What the reader has in front of them: the table of the open tab, or else the first one on screen. */
function inFront(area: ParentNode, all: readonly Choice[]): string | null {
  const seen = all.filter((c) => document.getElementById(c.key)?.getClientRects().length);
  return (seen.find((c) => document.getElementById(c.key)!.closest("[role=tabpanel]")) ?? seen[0] ?? all[0])?.key ?? null;
}

async function openPage(button: HTMLElement): Promise<void> {
  // What reads the whole of a list is asked for with it, not with every page.
  if (!provide && document.querySelector("[data-ficheiros-da-pesquisa]")) {
    try {
      await import("./export-lists");
    } catch {
      return answer(button, "Não foi possível abrir");
    }
  }
  if (provide) {
    const own = provide();
    return open(button, own.choices, own.chosen);
  }
  // The gallery has two of everything: each example offers its own.
  const area = button.closest(".amostra") ?? document;
  const { assunto = null, ficheiro } = button.dataset;
  const all = choicesIn(area, { subject: assunto, file: ficheiro });
  open(button, all, inFront(area, all));
}

function openChart(button: HTMLElement): void {
  const figure = button.closest<HTMLElement>("[data-figura]")!;
  const area = button.closest(".amostra") ?? document;
  const { assunto = null, ficheiro } = area.querySelector<HTMLElement>("[data-exportar-pagina]")?.dataset ?? {};
  open(button, choicesIn(area, { subject: assunto, file: ficheiro }), figure.id, "csv");
}

export function mountExport(): void {
  if (!panel) return;
  document.addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLElement>("button");
    if (button?.matches("[data-exportar-pagina]")) void openPage(button);
    else if (button?.matches("[data-exportar]")) openChart(button);
  });
  panel.addEventListener("change", (event) => {
    const input = (event.target as Element).closest<HTMLInputElement>("[name=conjunto]");
    if (!input) return;
    chosen = input.value;
    draw();
  });
  panel.addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLElement>("button");
    if (!button) return;
    if (button.matches("[data-voltar]")) dialog?.close();
    else if (button.dataset.formato) {
      format = button.dataset.formato as Format;
      drawFormat();
    } else if (button.matches("[data-descarregar]")) download();
    else if (button.matches("[data-tentar-exportar]")) {
      // The button leaves while the file is read.
      get("[data-espera] p").focus();
      retry?.();
    }
    else if (button.matches("[data-copiar-citacao]")) copyCitation(button);
    else if (button.matches("[data-copiar-vista]") && offered) void copyLink(button, offered.address, get(".g-ligacao"));
  });
  // The browser gives the focus back to the button, if a click gives it any.
  dialog?.addEventListener("close", () => {
    if (document.activeElement === document.body) opener?.focus({ preventScroll: true });
  });
  // Going back shows another view: the panel was about this one.
  window.addEventListener("popstate", () => dialog?.close());
}

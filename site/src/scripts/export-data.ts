/** The tables and charts of a page as datasets, read from what is on screen: their rows are nowhere else. */
import { MEASURES } from "../../../src/analysis/lib/explorer";
import { fileBase, type Dataset } from "../../../src/analysis/lib/export";
import { AMOUNT_NOT_SHOWN } from "../../../src/analysis/lib/nif";
import { SOURCES, type SourceKey, type Stamp, type YearCounts } from "../../../src/analysis/lib/person-guard";
import { counted } from "../../../src/analysis/lib/words";
import { drawnView, shareUrl } from "./charts";
import { tableView } from "./controls";
import { viewUrl } from "./share";

/** A dataset ready to be taken, or why it is not yet. */
export type Offer = { dataset: Dataset; address: string } | { waiting: string; retry?: () => void };
export interface Choice {
  key: string;
  group: string;
  name: string;
  detail?: string;
  offer(): Offer;
}

/** The page of the reader: whose it is and how its files start. */
export interface Subject {
  subject: string | null;
  file?: string;
}

const isSource = (name: string): name is SourceKey => Object.hasOwn(SOURCES, name);

/** From a ds/SourceStamp. */
export function readStamp(source: Element): Stamp {
  const [date, until] = [...source.querySelectorAll("time")].map((t) => t.dateTime);
  return { sources: [...source.querySelectorAll("abbr")].map((e) => e.textContent!).filter(isSource), date: date!, ...(until && { until }) };
}

type Head = { key: string; label: string; type: string };
const headsOf = (table: HTMLElement): Head[] =>
  [...table.querySelectorAll<HTMLElement>("th[data-coluna]")].map((th) => ({ key: th.dataset.coluna!, label: th.textContent!.trim(), type: th.dataset.tipo! }));

function seriesOf(cell: HTMLElement): YearCounts | null {
  const series = cell.querySelector<HTMLElement>("[data-serie]");
  if (!series) return null;
  const [from, to] = series.querySelector(".g-mini-anos")!.textContent!.split("–").map(Number);
  return { from: from!, to: to!, counts: series.dataset.serie!.split(" ").map(Number) };
}

const NUMBERS = ["count", "eur", "share"];

function valueOf(cell: HTMLElement | undefined, type: string): string | number | YearCounts | null {
  if (!cell) return null;
  if (type === "series") return seriesOf(cell);
  const value = cell.dataset.valor;
  if (value) return NUMBERS.includes(type) ? Number(value) : value;
  // Sorting does not read the words that take the place of an amount.
  return type === "eur" && cell.textContent!.trim() === AMOUNT_NOT_SHOWN ? AMOUNT_NOT_SHOWN : null;
}

/** Columns and rows as they were given to ds/DataTable. */
function contentOf(table: HTMLElement, scope: string, rows: readonly HTMLTableRowElement[]): Pick<Dataset, "columns" | "rows" | "absent"> {
  const heads = headsOf(table);
  const absent: Record<string, string> = {};
  const content = rows.map((row) => {
    const own = new Map([...row.cells].map((cell) => [cell.dataset.coluna, cell]));
    return { cells: Object.fromEntries(heads.map(({ key, type }) => {
      const value = valueOf(own.get(key), type);
      const said = type === "eur" && value === null ? own.get(key)?.textContent?.trim() : undefined;
      if (said && said !== "—") absent[key] = said;
      return [key, value];
    })) };
  });
  const columns = heads.map(({ key, label, type }) => (scope === "organisation" ? { key, label, type } : { key, kind: type, label })) as Dataset["columns"];
  return { columns, rows: content, absent };
}

/* ──────────── Tables ──────────── */

const WAYS: Record<string, [ascending: string, descending: string]> = {
  text: ["de A a Z", "de Z a A"],
  number: ["do menor para o maior", "do maior para o menor"],
  date: ["da mais antiga para a mais recente", "da mais recente para a mais antiga"],
};
const wayOf = (type: string) => WAYS[NUMBERS.includes(type) || type === "series" ? "number" : type === "date" ? "date" : "text"]!;

function orderOf(root: HTMLElement, sorted: HTMLTableCellElement | null): string {
  if (!sorted) return root.dataset.ordemPublicada!;
  const way = wayOf(sorted.dataset.tipo!)[sorted.getAttribute("aria-sort") === "ascending" ? 0 : 1];
  return `Pela coluna «${sorted.textContent!.trim()}», ${way}. A ordem escolhida não fica na ligação`;
}

const wordsOf = (chip: HTMLElement) => chip.firstChild!.textContent!.trim();
function filterText(root: HTMLElement, chip: HTMLElement): string {
  const head = root.querySelector<HTMLElement>(`th[data-coluna="${chip.dataset.filtroColuna}"]`)!;
  return head.dataset.tipo === "link" ? `${root.dataset.nomeFiltro ?? head.textContent!.trim()}: ${wordsOf(chip)}` : wordsOf(chip);
}
const slug = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-");

export function tableChoice(root: HTMLElement, { subject, file }: Subject, address = () => viewUrl(root).href): Choice {
  const { exportavel, parteDoNome, linhaE, cobre, dataPropria, comNota, assunto } = root.dataset;
  const name = root.querySelector("caption")!.textContent!.trim();
  const scope = exportavel as Dataset["scope"];
  return {
    key: root.id,
    group: "Tabelas",
    name,
    detail: counted(tableView(root).rows.length, "linha", "linhas"),
    offer() {
      const { rows, filters, sorted } = tableView(root);
      const stamp = readStamp(root.querySelector(".ds-fonte")!);
      return {
        address: address(),
        dataset: {
          ...contentOf(root, scope, rows),
          scope, name, stamp,
          subject: assunto ?? subject,
          unit: linhaE!,
          filters: filters.map((chip) => filterText(root, chip)),
          order: orderOf(root, sorted),
          coverage: cobre!,
          ...(comNota !== undefined && { noted: true }),
          ...(dataPropria && { ownDate: dataPropria }),
          file: fileBase(stamp, file, parteDoNome, ...filters.map((chip) => slug(wordsOf(chip)))),
        },
      };
    },
  };
}

/* ──────────── Charts ──────────── */

const NO_FILTER = /^Nenhum\b[.\s]*/;

function chartChoice(figure: HTMLElement): Choice {
  const name = figure.querySelector("figcaption .ds-titulo")!.textContent!.trim();
  return {
    key: figure.id,
    group: "Gráficos",
    name,
    detail: counted(drawnView(figure).rows, "linha", "linhas"),
    offer() {
      const { scope, unit, file, extent, filter, order, coverage, table, lines, key } = drawnView(figure);
      const all = filter.replace(NO_FILTER, "");
      const drawn = `Só o que está desenhado no gráfico${NO_FILTER.test(filter) && all ? `. ${all}` : ""}`;
      return {
        address: shareUrl(figure),
        dataset: {
          ...contentOf(table, scope, lines),
          scope, unit, file, extent, order, name,
          ...(Object.hasOwn(MEASURES, key) && { measure: key as Dataset["measure"] }),
          subject: figure.dataset.assunto!,
          filters: NO_FILTER.test(filter) ? [] : [filter.replace(/\.$/, "")],
          coverage: coverage ? `${drawn.replace(/\.$/, "")}. ${coverage}` : drawn,
          stamp: readStamp(figure.querySelector(".ds-fonte")!),
        },
      };
    },
  };
}

/* ──────────── Page ──────────── */

/** Everything that this part of the page lets the reader take, tables first. */
export function choicesIn(area: ParentNode, own: Subject): Choice[] {
  return [
    ...[...area.querySelectorAll<HTMLElement>("[data-exportavel]")].map((table) => tableChoice(table, own)),
    ...[...area.querySelectorAll<HTMLElement>("[data-figura]")].map(chartChoice),
  ];
}

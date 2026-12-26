/**
 * What the reader takes away: a dataset of the page as facts said before the
 * download, as a citation and as a file in three formats. Charts, tables, lists
 * and the search all come through here, so the numbers in the panel, on its
 * button and in the file are the same.
 */
import { csvLines, csvTexts, MEASURES, type Measure } from "./explorer.ts";
import { AMOUNT_NOT_SHOWN, publicNif } from "./nif.ts";
import {
  isDataDate, isProtected, SOURCES, stampProblem, tableProblem, textProblem,
  type OpenColumn, type ProtectedField, type ProtectedScope, type SafeText, type Stamp, type YearCounts,
} from "./person-guard.ts";
import { counted, dateInWords, number } from "./words.ts";

type Value = string | number | SafeText | YearCounts | null | undefined;
type Column = OpenColumn | ProtectedField;

export interface Dataset {
  scope: ProtectedScope | "organisation";
  name: string;
  /** Period or selection of a chart. */
  extent?: string;
  measure?: Measure;
  /** Whose rows these are; null when they are of the whole site. */
  subject: string | null;
  /** What one row is, e.g. «um contrato». */
  unit: string;
  /** Empty when nothing was left out by choice. */
  filters: readonly string[];
  /** What the reader typed: their words, not the site's. */
  query?: string;
  order: string;
  /** What the rows cover, caps included. */
  coverage: string;
  stamp: Stamp;
  columns: readonly Column[];
  rows: readonly { cells: Readonly<Record<string, Value>> }[];
  /** By column: said on the page where an amount is missing. */
  absent?: Readonly<Record<string, string>>;
  /** The amount may be missing or withheld: `valor_nota` goes beside it. */
  noted?: boolean;
  /** Column with the date of the data of each row, when it is not that of the whole. */
  ownDate?: string;
  /** Without source and dates in every row. */
  bare?: boolean;
  /** Name of the file, without what the format adds: see `fileBase`. */
  file: string;
}

/** What a table says of itself for the panel; its rows, columns, source and dates are read from the page. */
export interface TableExport extends Pick<Dataset, "unit" | "order" | "coverage" | "noted" | "ownDate"> {
  /** Its part of the name of the file. */
  file: string;
  /** Whose rows these are, when it is not the subject of the page. */
  subject?: string;
  /** Name of the filter by type of link, when the column does not say enough. */
  filterName?: string;
}

export const fileBase = ({ date }: Stamp, ...parts: (string | null | undefined)[]): string => ["escrutina", ...parts, date].filter(Boolean).join("-");

/* ──────────── Text ──────────── */

const HIDDEN_NUMBER = "[número não mostrado]";

/**
 * What the reader typed, without any personal tax number: neighbouring groups
 * of digits, with no letter between them, that make nine digits and are not a
 * number the site may show. Digits of every script count, and only 0-9 can be
 * a number that may be shown.
 */
export function withoutPersonalNumbers(text: string): string {
  return text.replace(/\p{Nd}\P{L}*/gu, (run) => {
    const groups = [...run.matchAll(/\p{Nd}+/gu)];
    // In characters: a digit of some scripts takes two places in a string.
    const sizes = groups.map(([group]) => [...group].length);
    let said = "";
    let end = 0;
    groups.forEach(({ index }, first) => {
      let size = 0;
      let last = first;
      while (size < 9 && last < groups.length) size += sizes[last++]!;
      if (size !== 9 || publicNif(groups.slice(first, last).map(([group]) => group).join("")) !== null) return;
      // One that shares groups with the one before is hidden with it.
      if (index >= end) said += run.slice(end, index) + HIDDEN_NUMBER;
      end = groups[last - 1]!.index + groups[last - 1]![0].length;
    });
    return said + run.slice(end);
  });
}

/** Name, what is drawn of it and the measure: tells this dataset from the others of its page. */
export const titleOf = ({ name, extent, measure }: Dataset): string =>
  [name + (extent ? ` [${extent}]` : ""), measure && MEASURES[measure].label].filter(Boolean).join(", ");

function filtersOf({ filters, query }: Dataset): string[] {
  return [...(query ? [`Pesquisa: «${withoutPersonalNumbers(query)}»`] : []), ...filters];
}

const linesText = (n: number) => counted(n, "linha", "linhas");
const sourcesOf = ({ sources }: Stamp) => sources.map((s) => SOURCES[s]);

/* ──────────── Guard ──────────── */

const YEARS = /^\d{4}–\d{4}$/;

/** Why the dataset is not offered, or null. Reasons never quote a value. */
export function datasetProblem(d: Dataset): string | null {
  const stamp = stampProblem(d.stamp);
  if (stamp) return stamp;
  const texts = [d.name, d.unit, d.order, d.coverage, ...d.filters, ...[d.extent, d.subject].filter((t) => t != null)] as string[];
  if (texts.some((t) => typeof t !== "string" || !t.trim())) return "texto em falta";
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(d.file)) return "nome inválido";
  const keys = fieldsOf(d).map((f) => f.key);
  if (!d.columns.length || new Set(keys).size !== keys.length) return "colunas inválidas";
  // Our own words write a NIF in one piece; in groups of three it is an amount.
  if (texts.some((t) => (t.match(/(?<!\d)\d{9}(?!\d)/g) ?? []).some((n) => publicNif(n) === null))) return "número pessoal";
  if (isProtected(d.scope)) return protectedProblem(d, texts);
  for (const { cells } of d.rows) {
    for (const c of d.columns as readonly OpenColumn[]) {
      const value = cells[c.key];
      if (value == null) continue;
      if (/(^|_)nif$/i.test(c.key) && publicNif(String(value)) === null) return "número pessoal";
      if (["eur", "count", "share"].includes(c.type) && !(Number.isFinite(value) || (c.type === "eur" && value === AMOUNT_NOT_SHOWN))) return "número inválido";
    }
  }
  return null;
}

function protectedProblem(d: Dataset, texts: readonly string[]): string | null {
  if (d.measure || d.noted) return "montante num conjunto com pessoas";
  // An extent may be nothing but years.
  const text = texts.map((t) => (YEARS.test(t) ? null : textProblem(t))).find(Boolean);
  return text ?? tableProblem({ caption: d.name, empty: d.name, columns: d.columns, rows: d.rows.map(({ cells }) => ({ cells })) });
}

/* ──────────── Fields and rows ──────────── */

export interface ExportField {
  key: string;
  label: string;
}

const ORIGIN: readonly ExportField[] = [
  { key: "fonte", label: "Fonte" },
  { key: "data_dos_dados", label: "Data dos dados" },
  { key: "contratos_ate", label: "Contratos até" },
];
const YEARLY = "contratos_por_ano";
const NOTE = "valor_nota";

const kindOf = (c: Column): string => ("kind" in c ? c.kind : c.type);
const noteColumn = (d: Dataset): Column | undefined => (d.noted ? d.columns.find((c) => kindOf(c) === "eur") : undefined);

export function fieldsOf(d: Dataset): ExportField[] {
  const noted = noteColumn(d);
  return [
    ...d.columns.flatMap((c) => [
      { key: kindOf(c) === "series" ? YEARLY : c.key, label: c.label },
      ...(c === noted ? [{ key: NOTE, label: "Porque não há valor" }] : []),
    ]),
    ...(d.bare ? [] : ORIGIN),
  ];
}

/** A cell of the JSON; the CSV writes the same one as text. */
type Cell = string | number | Record<string, number> | null;

function series({ from, counts }: YearCounts): Cell {
  const years = counts.flatMap((n, i) => (n > 0 ? [[String(from + i), n] as const] : []));
  return years.length ? Object.fromEntries(years) : null;
}

const plain = (text: SafeText): string => (typeof text === "string" ? text : text.map(plain).join(" "));

function cellOf(c: Column, value: Value): Cell {
  if (value == null || value === "") return null;
  if (kindOf(c) === "series") return series(value as YearCounts);
  if (kindOf(c) === "eur") return typeof value === "number" ? value : null;
  return typeof value === "number" ? value : plain(value as SafeText);
}

/** One object for each row, with the keys of `fieldsOf` in their order. */
export function recordsOf(d: Dataset, rows = d.rows): Record<string, Cell>[] {
  const noted = noteColumn(d);
  const [source, { date, until = null }] = [sourcesOf(d.stamp).join(" · "), d.stamp];
  return rows.map(({ cells }) => {
    const record: Record<string, Cell> = {};
    for (const c of d.columns) {
      const value = cells[c.key];
      record[kindOf(c) === "series" ? YEARLY : c.key] = cellOf(c, value);
      if (c === noted) record[NOTE] = value == null ? (d.absent?.[c.key] ?? null) : typeof value === "string" ? value : null;
    }
    if (d.bare) return record;
    const own = d.ownDate === undefined ? undefined : cells[d.ownDate];
    const dated = isDataDate(own) ? own : date;
    // The last day covered is known for the data of the site, not for an older extraction.
    return Object.assign(record, { fonte: source, data_dos_dados: dated, contratos_ate: dated === date ? until : null });
  });
}

/* ──────────── Files ──────────── */

export const FORMATS = {
  excel: { label: "CSV para Excel", note: "UTF-8 com BOM, campos separados por «;», vírgula decimal", type: "text/csv;charset=utf-8", end: "-excel.csv" },
  csv: { label: "CSV", note: "UTF-8 sem BOM, campos separados por «,», ponto decimal", type: "text/csv;charset=utf-8", end: ".csv" },
  json: { label: "JSON", note: "UTF-8, um objeto com o âmbito, os campos e as linhas", type: "application/json", end: ".json" },
} as const;
export type Format = keyof typeof FORMATS;

const inCsv = (cell: Cell): string | number | null =>
  typeof cell === "object" && cell !== null ? Object.entries(cell).map(([year, n]) => `${year}=${n}`).join(" ") : cell;

const table = (d: Dataset, rows = d.rows) => [fieldsOf(d).map((f) => f.key), ...recordsOf(d, rows).map((r) => Object.values(r).map(inCsv))];

function json(d: Dataset): string {
  const { stamp } = d;
  return JSON.stringify({
    conjunto: [titleOf(d), d.subject].filter(Boolean).join(" · "),
    uma_linha_e: d.unit,
    filtros: filtersOf(d),
    ordem: d.order,
    fontes: sourcesOf(stamp),
    data_dos_dados: stamp.date,
    contratos_ate: stamp.until ?? null,
    campos: fieldsOf(d).map((f) => f.key),
    linhas: recordsOf(d),
  }, null, 1);
}

export const fileNameOf = (d: Dataset, format: Format): string => d.file + FORMATS[format].end;

export function exportFile(d: Dataset, format: Format): { name: string; type: string; text: string } {
  const text = format === "json" ? json(d) : `${format === "excel" ? "\uFEFF" : ""}${csvLines(table(d), format).join("")}`;
  return { name: fileNameOf(d, format), type: FORMATS[format].type, text };
}

/** The first rows as the file writes them, but for the quotes of a CSV. */
export function previewOf(d: Dataset, format: Format, size = 5): string[][] {
  const rows = d.rows.slice(0, size);
  if (format !== "json") return table(d, rows).slice(1).map((line) => csvTexts(line, format));
  return recordsOf(d, rows).map((r) => Object.values(r).map((v) => (v === null ? "null" : typeof v === "object" ? JSON.stringify(v) : String(v))));
}

/* ──────────── Words of the panel ──────────── */

/** What is said before the download, in the order shown. */
export function factsOf(d: Dataset): [term: string, text: string][] {
  const fields = fieldsOf(d);
  const n = d.rows.length;
  const filters = filtersOf(d);
  return [
    ["Dados", d.name + (d.extent ? ` [${d.extent}]` : "")],
    ...(d.subject ? [["De", d.subject] as [string, string]] : []),
    ...(d.measure ? [["Medida", MEASURES[d.measure].label] as [string, string]] : []),
    ["Linhas", n === 0 ? `0 linhas. Cada linha é ${d.unit}` : `${linesText(n)}, ${n > 1 ? "cada uma " : ""}é ${d.unit}`],
    ["Filtros", filters.join("; ") || "Nenhum"],
    ["Ordem", d.order],
    ["Âmbito", d.coverage],
    ["Campos", `${number(fields.length)}: ${fields.map((f) => (f.label.toLowerCase() === f.key.replaceAll("_", " ") ? f.key : `${f.key} (${f.label})`)).join(", ")}`],
    ["Fontes", sourcesOf(d.stamp).join(" · ")],
    ["Datas", datesOf(d) + (d.ownDate ? ". Cada linha tem a data dos seus dados" : "")],
  ];
}

const datesOf = ({ stamp: { date, until } }: Dataset, joint = " · ") => `dados de ${dateInWords(date)}${until ? `${joint}contratos até ${dateInWords(until)}` : ""}`;

const list = new Intl.ListFormat("pt-PT");
/** Every part ends in one full stop, also after «S.A.». */
const sentence = (text: string) => text.replace(/\.?$/, ".");

/** `today` is the day of the reader, YYYY-MM-DD, and `address` the one that shows this view. */
export function citationOf(d: Dataset, { today, address }: { today: string; address: string }): string {
  const filters = filtersOf(d);
  return [
    `escrutina.pt (${d.stamp.date.slice(0, 4)}).`,
    sentence([titleOf(d), d.subject].filter(Boolean).join(". ")),
    ...(filters.length ? [sentence(filters.join("; "))] : []),
    `${linesText(d.rows.length)}.`,
    `Fontes: ${list.format(sourcesOf(d.stamp))}, ${datesOf(d, "; ")}.`,
    `Consultado a ${dateInWords(today)}.`,
    address,
  ].join(" ").replaceAll("\u00a0", " ");
}

/** A table of results, checked and drawn as ds/DataTable does it; it is ordered by the address and not by its columns. */
import { assertDataTable, assertNote, type DataTableProps, type LinkLabel, type Stamp, type YearCounts } from "../../../src/analysis/lib/person-guard";
import type { ResultTable } from "../../../src/analysis/lib/search-tables";
import { formatCell, isNumeric, sortValue, SPARK_HEIGHT, sparkline } from "../lib/ui";

type Value = string | number | YearCounts | null | undefined;
type Attributes = Record<string, string | number | false | undefined>;

const SVG = "http://www.w3.org/2000/svg";
const isSeries = (value: Value): value is YearCounts => typeof value === "object" && value !== null;

/** False and undefined leave an attribute out. */
function build<E extends Element>(made: E, attributes: Attributes, children: (Node | string)[]): E {
  for (const [name, value] of Object.entries(attributes)) if (value !== undefined && value !== false) made.setAttribute(name, String(value));
  made.append(...children);
  return made;
}
export const element = <K extends keyof HTMLElementTagNameMap>(tag: K, attributes: Attributes = {}, ...children: (Node | string)[]) =>
  build(document.createElement(tag), attributes, children);
const drawn = (tag: string, attributes: Attributes, ...children: Node[]) => build(document.createElementNS(SVG, tag), attributes, children);

export const link = (href: string, text: string, className?: string): HTMLAnchorElement =>
  element("a", href.startsWith("/") ? { href, class: className } : { href, class: className, target: "_blank", rel: "external noopener" }, text);

function series(value: YearCounts): HTMLElement {
  const { label, bars } = sparkline(value);
  const [height, base] = [SPARK_HEIGHT, SPARK_HEIGHT - 0.5];
  return element("span", { class: "g-mini" },
    drawn("svg", { width: "100%", height, role: "img", "aria-label": label },
      drawn("line", { class: "g-eixo", x1: 0, x2: "100%", y1: base, y2: base }),
      ...bars.map(({ year, ...box }) => drawn("rect", { class: "g-serie", ...box, "data-ano-contado": year }))),
    element("span", { class: "g-mini-anos" }, `${value.from}–${value.to}`));
}

function content(type: string, value: Value, href: string | undefined, absent: string | undefined): HTMLElement {
  if (isSeries(value)) return series(value);
  if (value == null) return element("span", {}, absent ?? "—");
  if (type === "link") return element("span", { class: "ds-lig" }, value as LinkLabel);
  const text = formatCell(type, value);
  return href ? link(href, text) : element("span", {}, text);
}

/** Throws when the guard refuses the rows, before any of them is made. */
export function drawTable(table: ResultTable, { labelledBy, caption, stamp }: { labelledBy: string; caption: string; stamp: Stamp }): HTMLTableElement {
  const { scope, columns, rows, absent, notes } = table;
  assertDataTable({ scope, columns, rows, id: labelledBy, caption, empty: "Sem resultados.", stamp } as DataTableProps);
  for (const text of notes) if (text) assertNote({ scope, text });
  const heads = columns.map((c) => ({ key: c.key as string, label: c.label as string, type: "kind" in c ? c.kind : c.type }));
  const num = (type: string) => isNumeric(type) && "";
  return element("table", { role: "table", "aria-labelledby": labelledBy },
    element("thead", { role: "rowgroup" },
      element("tr", { role: "row" }, ...heads.map((c) => element("th", { role: "columnheader", scope: "col", "data-num": num(c.type) }, c.label)))),
    element("tbody", { role: "rowgroup" }, ...rows.map((row, i) => {
      const cells = row.cells as Record<string, Value>;
      const hrefs = (row.hrefs ?? {}) as Record<string, string | undefined>;
      return element("tr", { role: "row" }, ...heads.map(({ key, label, type }, at) => {
        const value = cells[key];
        const note = at === 0 && notes[i];
        return element("td", {
          role: "cell", "data-coluna": key, "data-rotulo": label, "data-num": num(type), "data-mono": type === "identifier" && "",
          "data-valor": isSeries(value) ? undefined : sortValue(String(value ?? "")),
        }, content(type, value, hrefs[key], absent[key]), ...(note ? [element("span", { class: "ds-porque" }, note)] : []));
      }));
    })));
}

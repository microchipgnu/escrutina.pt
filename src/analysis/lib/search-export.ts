/**
 * The datasets that come from the two search files: the results of a search,
 * the three lists and the listed contracts. Always whole, never the page of
 * them on screen.
 */
import { fileBase, type Dataset } from "./export.ts";
import { field, linkLabel, type Stamp } from "./person-guard.ts";
import { listedBuyers, type ContractsFile, type ExplorerIndex } from "./search-files.ts";
import {
  EMPTY_CATALOG, NO_BUYER, normalQuery, readQuery, readTerms, search, TYPE_NAMES, TYPES, withContracts, withIndex,
  type Hit, type Order, type Query, type Results, type Type,
} from "./search-results.ts";
import { fold } from "./search-suggestions.ts";
import { BUYER_LIST_COLUMNS, buyerListRow, resultTable } from "./search-tables.ts";
import { FILING_YEAR } from "./words.ts";

type Axis = readonly [from: number, to: number];

/** One of each type. */
const ONE: Record<Type, string> = { p: "Titular", e: "Entidade declarada", b: "Adjudicante", k: "Contrato", c: "Caso", d: "Declaração" };
/** What one row of each type is. */
const UNITS: Record<Type, string> = {
  p: "um titular",
  e: "uma entidade declarada",
  b: "um adjudicante",
  k: "um contrato, pelo seu número no Portal BASE",
  c: "um caso publicado",
  d: "uma declaração de um titular",
};
const FILES: Record<Type, string> = { p: "titulares", e: "entidades", b: "adjudicantes", k: "contratos", c: "casos", d: "declaracoes" };
const CONTRACTS_LISTED =
  "Só uma parte do Portal BASE: os contratos recentes com entidades declaradas, os que constam das páginas das fornecedoras (até 100 contratos em cada uma) e os citados nos casos publicados";
const SUPPLIED = "Os contratos contados são aqueles em que a entidade declarada é fornecedora";
const COVERAGE: Record<Type, string> = {
  p: `Titulares com declarações na Entidade para a Transparência. ${SUPPLIED}`,
  e: `Entidades com NIF nas declarações dos titulares. ${SUPPLIED}. ${FILING_YEAR}`,
  b: "Adjudicantes que contrataram entidades declaradas. Só conta essas entidades, e não tudo o que o adjudicante contratou",
  k: CONTRACTS_LISTED,
  c: "Casos publicados. Cada um cita a sua própria extração",
  d: "Declarações lidas na Entidade para a Transparência. Uma declaração entregue por dois titulares tem uma linha por titular",
};

/** The page says it of the same view. Only contracts have «Mais recentes». */
export function orderName(order: Order, { type, q }: Pick<Query, "type" | "q">): string {
  if (order === "rel") return type === "k" && !q ? "Mais recentes" : "Relevância";
  return { nome: "Nome", lig: "N.º de ligações", valor: "Valor" }[order];
}
const TIES: Record<Exclude<Order, "rel">, string> = {
  nome: "de A a Z",
  lig: "do maior para o menor, depois por nome",
  valor: "do maior para o menor, depois por nome; sem valor, no fim",
};
function typeOrder({ type, q, order }: Query): string {
  const tie = order !== "rel" ? TIES[order] : type !== "k" ? "depois por nome" : q ? "depois por data, da mais recente para a mais antiga; sem data de assinatura no fim" : "na mesma data por nome do adjudicante; sem data de assinatura no fim";
  return `${orderName(order, { type, q })}, ${tie}`;
}

const listed = new Intl.ListFormat("pt-PT");
/** Under every type, each one with rows has the order it has when it is chosen. */
function orderText({ query, hits }: Results): string {
  if (query.type !== null) return typeOrder(query);
  const orders = new Map<string, string[]>();
  for (const type of TYPES) {
    if (!hits[type].length) continue;
    const order = typeOrder(normalQuery({ ...query, type }));
    orders.set(order, [...(orders.get(order) ?? []), TYPE_NAMES[type]]);
  }
  return ["Por tipo", ...[...orders].map(([order, types]) => `${orders.size > 1 ? listed.format(types) : "Em cada um"}: ${order}`)].join(". ");
}

function typed(type: Type, hits: readonly Hit[], axis: Axis): Pick<Dataset, "scope" | "unit" | "coverage" | "columns" | "rows" | "absent" | "noted" | "ownDate"> {
  const { scope, columns, rows, absent } = resultTable(type, hits, axis);
  return {
    scope, columns, rows, absent, unit: UNITS[type], coverage: COVERAGE[type],
    ...(type === "e" && { noted: true }),
    ...(type === "k" && { ownDate: "dados" }),
    ...(type === "c" && { ownDate: "extractedDate" }),
  };
}

const ALL_FIELDS = "Esta vista mistura tipos de registo, por isso o ficheiro só tem quatro campos. Com um tipo escolhido na pesquisa, leva todos os campos desse tipo.";
const NAMES = "O nome de um contrato é o do adjudicante; o de um caso, o seu título; o de uma declaração, o do titular";

/** A contract and a case also answer by names that the four fields do not have: those are said. */
function reason({ record: r, why }: Hit, words: readonly string[]): string | null {
  if (why !== null || !words.length || (r.type !== "k" && r.type !== "c")) return why;
  const name = fold(r.name);
  if (words.every((word) => name.includes(word))) return null;
  return r.type === "k" ? `Fornecedora: ${r.suppliers.join(" · ")}` : `Titular: ${r.holder} · Entidade: ${r.entity}`;
}

/** Results of every type: what each one is and its name, and nothing that only some of them have. */
function mixed(hits: readonly Hit[], { q, links }: Query): Pick<Dataset, "scope" | "unit" | "coverage" | "columns" | "rows" | "bare"> {
  const { words } = readTerms(q);
  return {
    scope: "person",
    unit: "um resultado: um registo de um dos tipos",
    coverage: `${ALL_FIELDS} ${NAMES}. ${links.length ? "O tipo de ligação só existe em titulares e entidades: os outros tipos ficam de fora" : `Contratos: ${CONTRACTS_LISTED.replace("Só", "só")}`}`,
    columns: [field("tipo"), field("identificador"), field("nome"), field("porque")],
    rows: hits.map(({ record: r, ...hit }) => ({
      // The number of an entity or a buyer only when it may be shown.
      cells: { tipo: ONE[r.type], identificador: "nif" in r ? r.nif : String(r.id), nome: r.name === NO_BUYER ? null : r.name, porque: reason({ record: r, ...hit }, words) },
    })),
    bare: true,
  };
}

/** The whole selection of a search, across its pages. The stamp is that of its type. */
export function searchDataset(results: Results, axis: Axis, stamp: Stamp): Dataset {
  const { query, selection } = results;
  const { type, q, links, withContracts } = query;
  const own = type === null ? mixed(selection, query) : typed(type, selection, axis);
  return {
    ...own,
    name: type === null ? "Resultados da pesquisa, todos os tipos" : `Resultados da pesquisa: ${TYPE_NAMES[type].toLowerCase()}`,
    subject: null,
    query: q,
    filters: [
      ...(links.length ? [`Tipo de ligação: ${links.map(linkLabel).join(" ou ")}`] : []),
      ...(withContracts ? [`Só com contratos${type === null ? ", nos titulares e nas entidades" : ""}`] : []),
    ],
    order: orderText(results),
    stamp,
    file: fileBase(stamp, "pesquisa", type && FILES[type]),
  };
}

export const LISTS = { titulares: "p", entidades: "e", adjudicantes: "b" } as const satisfies Record<string, Type>;
export type List = keyof typeof LISTS;

const LIST_ORDER: Record<List, string> = {
  titulares: "A da lista publicada: por número de entidades declaradas com contratos, do maior para o menor, depois por nome",
  entidades: "A da lista publicada: por valor dos contratos, do maior para o menor, depois por NIF",
  adjudicantes: "A da lista publicada: por valor adjudicado, do maior para o menor, depois por nome",
};

/** A whole list, in the order of its pages. */
export function listDataset(list: List, index: ExplorerIndex, axis: Axis, stamp: Stamp): Dataset {
  const type = LISTS[list];
  const records = withIndex(EMPTY_CATALOG, index).records[type]!;
  const own = typed(type, records.map((record) => ({ record, rank: 0, why: null })), axis);
  return {
    ...own,
    ...(list === "adjudicantes" && { columns: BUYER_LIST_COLUMNS, rows: listedBuyers(index.b).map(buyerListRow) }),
    name: TYPE_NAMES[type],
    subject: null,
    filters: [],
    order: LIST_ORDER[list],
    coverage: `A lista completa, todas as páginas. ${own.coverage}`,
    stamp,
    file: fileBase(stamp, list),
  };
}

/** All the listed contracts, as the search shows them when nothing is asked. */
export function listedContracts(file: ContractsFile, axis: Axis, stamp: Stamp): Dataset {
  const results = search(withContracts(EMPTY_CATALOG, file), readQuery(new URLSearchParams("tipo=k")));
  return { ...searchDataset(results, axis, stamp), name: "Contratos listados", file: fileBase(stamp, "contratos-listados") };
}

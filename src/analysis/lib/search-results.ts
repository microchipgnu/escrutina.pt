/**
 * The search page: what an address asks for and the rows that answer it. The
 * browser and the tests use the same functions over the same two files. An
 * amount only exists on the row of an entity.
 */
import { baseContractUrl, baseEntitySearchUrl, eptHolderUrl } from "./base-links.ts";
import { amountOf, publicNif } from "./nif.ts";
import { linkLabel, type LinkLabel } from "./person-guard.ts";
import type { ContractsFile, ExplorerIndex } from "./search-files.ts";
import { fold } from "./search-suggestions.ts";

/* ──────────── Address ──────────── */

/** In the order shown. */
export const TYPES = ["p", "e", "b", "k", "c", "d"] as const;
export type Type = (typeof TYPES)[number];
export const TYPE_NAMES: Record<Type, string> = {
  p: "Titulares",
  e: "Entidades declaradas",
  b: "Adjudicantes",
  k: "Contratos",
  c: "Casos",
  d: "Declarações",
};

export const LINK_CODES = ["A", "B", "C"] as const;
export type LinkCode = (typeof LINK_CODES)[number];

export type Order = "rel" | "nome" | "lig" | "valor";
/** The first one is the usual. Only entities have a value to go by. */
const ORDERS: Record<Type | "all", readonly Order[]> = {
  all: ["rel", "nome", "lig"],
  p: ["rel", "nome", "lig"],
  e: ["rel", "nome", "lig", "valor"],
  b: ["rel", "nome", "lig"],
  k: ["rel", "nome"],
  c: ["rel", "nome"],
  d: ["rel", "nome"],
};
export const ordersOf = (type: Type | null): readonly Order[] => ORDERS[type ?? "all"];

export interface Query {
  q: string;
  /** Null shows every type. */
  type: Type | null;
  links: readonly LinkCode[];
  withContracts: boolean;
  order: Order;
  page: number;
}

/** Holders and entities have a class of link and a number of contracts; the other types have neither. */
export const hasLinks = (type: Type | null): boolean => type === null || type === "p" || type === "e";

/** The nearest view that exists: what is unknown, or does not apply to the type, is left out. */
export function normalQuery(asked: Query): Query {
  const { type } = asked;
  const filters = hasLinks(type);
  return {
    // By whole characters: half of one, typed or cut, has no address.
    q: [...asked.q.replace(/\p{Surrogate}/gu, "").replace(/\s+/g, " ").trim()].slice(0, 200).join(""),
    type,
    links: filters ? LINK_CODES.filter((code) => asked.links.includes(code)) : [],
    withContracts: filters && asked.withContracts,
    order: ordersOf(type).includes(asked.order) ? asked.order : "rel",
    page: type !== null && Number.isSafeInteger(asked.page) && asked.page > 0 ? asked.page : 1,
  };
}

export function readQuery(params: URLSearchParams): Query {
  const type = params.get("tipo");
  const page = params.get("page") ?? "";
  return normalQuery({
    q: params.get("q") ?? "",
    type: TYPES.find((t) => t === type) ?? null,
    links: (params.get("lig") ?? "").split(",") as LinkCode[],
    withContracts: params.get("com") === "1",
    order: (params.get("ord") ?? "rel") as Order,
    page: /^\d+$/.test(page) ? Number(page) : 1,
  });
}

/** The address of a view, without what is usual. */
export function addressOf(query: Query): string {
  const { q, type, links, withContracts, order, page } = normalQuery(query);
  const parts = [
    q && `q=${encodeURIComponent(q)}`,
    type && `tipo=${type}`,
    links.length > 0 && `lig=${links.join(",")}`,
    withContracts && "com=1",
    order !== "rel" && `ord=${order}`,
    page > 1 && `page=${page}`,
  ].filter(Boolean);
  return `/pesquisa/${parts.length ? `?${parts.join("&")}` : ""}`;
}

/** Whether the view shows or counts contracts: only then is their file read. */
export const asksForContracts = ({ type, links }: Query): boolean => type === "k" || (type === null && links.length === 0);

/* ──────────── Records ──────────── */

interface Common {
  id: number | string;
  name: string;
  /** What the words are looked for in; an alias is looked in by itself. */
  text: string;
  /** Place by name, then by number. */
  place: number;
}
export interface HolderRecord extends Common {
  type: "p";
  id: number;
  office: string | null;
  link: LinkLabel | null;
  links: number;
  suppliers: number;
}
export interface EntityRecord extends Common {
  type: "e";
  nif: string | null;
  href: string;
  aliases: readonly { name: string; text: string }[];
  link: LinkLabel;
  links: number;
  contracts: number;
  byYear: readonly [number, number][];
  /** What its value cell says: null without contracts, words beside a personal number. Only a number has a place by value. */
  amount: ReturnType<typeof amountOf>;
}
export interface BuyerRecord extends Common {
  type: "b";
  nif: string | null;
  href: string;
  links: number;
}
export interface ContractRecord extends Common {
  type: "k";
  id: number;
  date: string | null;
  dataDate: string;
  suppliers: readonly string[];
}
export interface CaseRecord extends Common {
  type: "c";
  id: string;
  holder: string;
  entity: string;
  date: string;
}
export interface DeclarationRecord extends Common {
  type: "d";
  id: number;
  holderId: number;
}
export type SearchRecord = HolderRecord | EntityRecord | BuyerRecord | ContractRecord | CaseRecord | DeclarationRecord;
type RecordOf<T extends Type> = Extract<SearchRecord, { type: T }>;

export interface Catalog {
  /** Null for the types whose file has not been read. */
  records: { [T in Type]: readonly RecordOf<T>[] | null };
  /** Holder number that repeats a person, and the one kept. */
  kept: ReadonlyMap<number, number>;
}

const collator = new Intl.Collator("pt", { numeric: true });
const byId = (a: Common, b: Common) => (typeof a.id === "number" ? a.id - (b.id as number) : a.id < (b.id as string) ? -1 : a.id > (b.id as string) ? 1 : 0);

/** Numbers the places once, so that sorting compares names a single time. */
function placed<T extends Common>(records: T[]): T[] {
  // A record that belongs to two holders has their number too.
  const second = (r: Common) => ("holderId" in r ? (r as unknown as DeclarationRecord).holderId : 0);
  [...records].sort((a, b) => collator.compare(a.name, b.name) || byId(a, b) || second(a) - second(b)).forEach((r, i) => (r.place = i));
  return records;
}

export const EMPTY_CATALOG: Catalog = { records: { p: null, e: null, b: null, k: null, c: null, d: null }, kept: new Map() };

export function withIndex({ records }: Catalog, { p, e, b, a, explorer }: ExplorerIndex): Catalog {
  const names = new Map(p.map(([id, name]) => [id, name]));
  return {
    kept: new Map(a),
    records: {
      p: placed(p.map(([id, name, office, , links, code, suppliers]): HolderRecord => ({
        // The class describes the entities with contracts: without any, none is shown.
        type: "p", id, name, text: fold(name), place: 0, office, link: suppliers > 0 ? linkLabel(code) : null, links, suppliers,
      }))),
      e: placed(e.map(([nif, name, valueEUR, links, code], i): EntityRecord => {
        const { nif: shown, aliases, byYear } = explorer.entities[i]!;
        const contracts = byYear.reduce((n, [, count]) => n + count, 0);
        return {
          type: "e", id: nif, nif: shown, href: `/empresas/${nif}/`, name, text: fold(name), place: 0,
          aliases: aliases.map((alias) => ({ name: alias, text: fold(alias) })),
          link: linkLabel(code), links, contracts, byYear, amount: contracts > 0 ? amountOf(nif, valueEUR) : null,
        };
      })),
      b: placed(b.map(([nif, name, , links]): BuyerRecord => ({ type: "b", id: nif, nif: publicNif(nif), href: `/adjudicantes/${nif}/`, name, text: fold(name), place: 0, links }))),
      k: records.k,
      c: placed(explorer.cases.map((c): CaseRecord => ({
        type: "c", id: c.id, name: c.title, text: fold(`${c.title} ${c.holder} ${c.entity}`), place: 0, holder: c.holder, entity: c.entity, date: c.generatedAt,
      }))),
      d: placed(explorer.declarations.map(({ id, holderId }): DeclarationRecord => {
        const name = names.get(holderId)!;
        return { type: "d", id, holderId, name, text: fold(name), place: 0 };
      })),
    },
  };
}

export const NO_BUYER = "Adjudicante não indicado";

/** Newest first; without a signing date, last. */
const byDate = (a: ContractRecord, b: ContractRecord) =>
  a.date === b.date ? 0 : a.date === null ? 1 : b.date === null ? -1 : a.date < b.date ? 1 : -1;

export function withContracts(catalog: Catalog, { c, names, dates }: ContractsFile): Catalog {
  const folded = names.map(fold);
  const order = new Map([...names.keys()].sort((x, y) => collator.compare(names[x]!, names[y]!) || x - y).map((at, i) => [at, i]));
  // The buyers are few and the contracts many: by the place of the name, then by number.
  const sorted = [...c].sort((x, y) => (order.get(x[3]!) ?? -1) - (order.get(y[3]!) ?? -1) || x[0] - y[0]);
  const k = sorted.map(([id, date, dataDate, buyer, ...suppliers], place): ContractRecord => ({
    type: "k", id, date, place,
    dataDate: dates[dataDate]!,
    name: buyer === null ? NO_BUYER : names[buyer]!,
    text: [...(buyer === null ? [] : [buyer]), ...suppliers].map((at) => folded[at]).join(" · "),
    suppliers: suppliers.map((at) => names[at]!),
  }));
  return { ...catalog, records: { ...catalog.records, k } };
}

/* ──────────── What was typed ──────────── */

const PREFIX_TYPES: [prefix: RegExp, types: readonly Type[]][] = [
  [/titular/, ["p"]],
  [/declaracao/, ["d"]],
  [/ept/, ["p", "d"]],
  [/ni[fp]/, ["e", "b"]],
  [/./, ["k"]],
];
/** The space after the mark goes with the mark: if it could match on either side, repeated prefixes would take exponential time. */
const NUMBER = /^((?:(?:titular|declaracao|ept|nif|nipc|contratos?|portal|base)\s*(?:[:-]\s*)?)*)(?:n\.?\s*[ºo°]?\.?\s*)?[:#]?\s*(\d[\d\s]*)$/;

export interface Terms {
  /** Nothing was typed: every record answers. */
  blank: boolean;
  words: readonly string[];
  /** The digits when nothing else was typed, but for what says whose number it is. */
  digits: string | null;
  /** The types that number may belong to. */
  types: readonly Type[];
}

/** Words alone: «Silva, Lda.» and «silva lda» ask for the same. */
const plain = (text: string): string => text.replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function readTerms(q: string): Terms {
  const folded = fold(q);
  const words = plain(folded).split(" ").filter(Boolean);
  const blank = folded === "";
  const [, prefix = "", digits] = NUMBER.exec(folded) ?? [];
  if (!digits) return { blank, words, digits: null, types: TYPES };
  return {
    blank,
    // After a prefix it is a number and nothing else; alone it may be part of a name.
    words: prefix ? [] : words,
    digits: digits.replace(/\s/g, ""),
    types: prefix ? PREFIX_TYPES.find(([is]) => is.test(prefix))![1] : TYPES,
  };
}

/** How a record answers: the lower, the closer. `why` says what the number is there, or which other name matched. */
export interface Hit<R extends SearchRecord = SearchRecord> {
  record: R;
  rank: number;
  why: string | null;
}

const EXACT = 0;
const WITHOUT_QUERY = 9;

/** 1 the whole text or its start, 2 every word starts one, 3 elsewhere; null when a word is missing. */
function wordRank(text: string, words: readonly string[]): number | null {
  if (!words.length || !words.every((word) => text.includes(word))) return null;
  const starts = ` ${plain(text)}`;
  if (starts.startsWith(` ${words.join(" ")}`)) return 1;
  return words.every((word) => starts.includes(` ${word}`)) ? 2 : 3;
}

/** What the number is on this record, if it is there. */
function numberIn(record: SearchRecord, digits: string, kept: Catalog["kept"]): { rank: number; why: string } | null {
  const number = Number(digits);
  switch (record.type) {
    case "p":
      if (record.id === number) return { rank: EXACT, why: `${number} é o n.º de titular na EpT` };
      return kept.get(number) === record.id ? { rank: EXACT, why: `O n.º ${number} é outro registo deste titular na EpT` } : null;
    case "d":
      return record.id === number ? { rank: EXACT, why: `${number} é o n.º da declaração na EpT` } : null;
    case "k":
      return record.id === number ? { rank: EXACT, why: `${number} é o n.º do contrato no Portal BASE` } : null;
    case "c":
      return null;
    default:
      if (!record.nif?.startsWith(digits)) return null;
      return record.nif === digits ? { rank: EXACT, why: `${digits} é o NIF` } : { rank: 1, why: `O NIF começa por ${digits}` };
  }
}

function hitOf(record: SearchRecord, { blank, words, digits, types }: Terms, kept: Catalog["kept"]): { rank: number; why: string | null } | null {
  if (blank) return { rank: WITHOUT_QUERY, why: null };
  if (record.type === "c" && words.join("-") === record.id) return { rank: EXACT, why: "É o identificador deste caso" };
  const number = digits !== null && types.includes(record.type) ? numberIn(record, digits, kept) : null;
  if (number) return number;
  const rank = wordRank(record.text, words);
  if (rank !== null) return { rank, why: null };
  const alias = record.type === "e" && record.aliases.find((a) => wordRank(a.text, words) !== null);
  return alias ? { rank: 4, why: `Também declarada como «${alias.name}»` } : null;
}

/* ──────────── Filters and order ──────────── */

function passes(record: SearchRecord, links: readonly LinkLabel[], onlyWithContracts: boolean): boolean {
  if (record.type !== "p" && record.type !== "e") return true;
  if (links.length > 0 && !links.includes(record.link!)) return false;
  return !onlyWithContracts || (record.type === "p" ? record.suppliers : record.contracts) > 0;
}

type Compare = (a: Hit, b: Hit) => number;
const byPlace: Compare = (a, b) => a.record.place - b.record.place;
const linksOf = ({ record }: Hit) => ("links" in record ? record.links : 0);
const valueOf = ({ record }: Hit) => (record.type === "e" && typeof record.amount === "number" ? record.amount : null);
/** Largest first; without an amount, after every amount, 0 € included. */
const byValue: Compare = (a, b) => {
  const [x, y] = [valueOf(a), valueOf(b)];
  return x === y ? 0 : x === null ? 1 : y === null ? -1 : y - x;
};
const ORDER_BY: Record<Order, Compare> = {
  rel: (a, b) => a.rank - b.rank || (a.record.type === "k" ? byDate(a.record, b.record as ContractRecord) : 0) || byPlace(a, b),
  nome: byPlace,
  lig: (a, b) => linksOf(b) - linksOf(a) || byPlace(a, b),
  valor: (a, b) => byValue(a, b) || byPlace(a, b),
};

/* ──────────── Results ──────────── */

export const PAGE_SIZE = 100;

export interface Results {
  query: Query;
  /** Of each type, with the filters that apply to it; null when it was not read. */
  counts: Record<Type, number | null>;
  /** What the view adds up. Types that were not read are not in it. */
  total: number;
  /** The rows of a type: a page of them when it is the one asked for, all of them otherwise. */
  hits: Record<Type, readonly Hit[]>;
  /** All that the view adds up, on every page, in the order shown. */
  selection: readonly Hit[];
  lastPage: number;
  /** Where to look for a number at its source, whether or not it is among the rows. */
  outside: { contract: { id: string; href: string } | null; entity: { nif: string; href: string } | null };
}

/** By every entity and buyer, filtered out or not. Until they are read nothing is said of a NIF. */
function outsideOf({ digits, types }: Terms, { e, b }: Catalog["records"], type: Type | null): Results["outside"] {
  if (digits === null) return { contract: null, entity: null };
  const isNif = digits.length === 9 && types.includes("e");
  const unlisted = isNif && e !== null && b !== null && ![...e, ...b].some((r) => r.nif === digits);
  // Asked for among the contracts it is one, whatever else it may be; elsewhere a NIF of the lists is not.
  const asContract = type === "k" || (types.includes("k") && (!isNif || unlisted));
  const id = String(Number(digits));
  return {
    contract: asContract && digits.length <= 10 && Number(digits) > 0 ? { id, href: baseContractUrl(id) } : null,
    entity: unlisted && publicNif(digits) ? { nif: digits, href: baseEntitySearchUrl(digits) } : null,
  };
}

export function search({ records, kept }: Catalog, asked: Query): Results {
  const query = normalQuery(asked);
  const { type, links, withContracts: onlyWithContracts, order } = query;
  const terms = readTerms(query.q);
  const labels = links.map(linkLabel);
  const hits = {} as Record<Type, readonly Hit[]>;
  const counts = {} as Results["counts"];
  for (const each of TYPES) {
    const found: Hit[] = [];
    for (const record of records[each] ?? []) {
      const hit = passes(record, labels, onlyWithContracts) && hitOf(record, terms, kept);
      if (hit) found.push({ record, ...hit });
    }
    hits[each] = found;
    counts[each] = records[each] && found.length;
  }
  const outside = outsideOf(terms, records, type);

  const seen = TYPES.filter((each) => (type === null ? !links.length || hasLinks(each) : each === type));
  for (const each of TYPES) {
    // Under every type, an order that this one does not have leaves it in its usual one.
    hits[each] = seen.includes(each) ? [...hits[each]].sort(ORDER_BY[ordersOf(each).includes(order) ? order : "rel"]) : [];
  }
  const selection = seen.flatMap((each) => hits[each]);
  const total = selection.length;
  const lastPage = type === null ? 1 : Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(query.page, lastPage);
  if (type !== null) hits[type] = hits[type].slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  return { query: { ...query, page }, counts, total, hits, selection, lastPage, outside };
}

/** Where a row leads. Contracts and declarations open at their source. */
export function hrefOf(record: SearchRecord): string {
  switch (record.type) {
    case "p":
      return `/politicos/${record.id}/`;
    case "k":
      return baseContractUrl(record.id);
    case "c":
      return `/findings/${record.id}/`;
    case "d":
      return eptHolderUrl(record.holderId);
    default:
      return record.href;
  }
}

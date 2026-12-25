/**
 * Suggestions over the published /search-index.json, shared by the browser
 * search box and its tests. Reads names, offices and identifiers only: what
 * the index says of money is about organisations, and is not kept here.
 */
import { baseContractUrl, baseEntitySearchUrl } from "./base-links.ts";
import { publicNif } from "./nif.ts";
import { rowProblem } from "./person-guard.ts";
import type { SearchIndex } from "./publication.ts";

export interface Suggestion {
  key: string;
  kind: "titular" | "entidade" | "adjudicante" | "externa";
  name: string;
  /** What tells this result apart from one with the same name. */
  detail: string;
  href: string;
}

interface Entry extends Suggestion {
  id: string;
  folded: string;
  /** NIF that may be searched by prefix; null for people. */
  nif: string | null;
}

export interface SuggestionIndex {
  generatedAt: string;
  entries: readonly Entry[];
}

export const SUGGESTION_LIMIT = 8;
const KIND_ORDER = { titular: 0, entidade: 1, adjudicante: 2, externa: 3 } as const;
const collator = new Intl.Collator("pt", { numeric: true });

export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

type Check = (cell: unknown) => boolean;
const isId: Check = (cell) => Number.isSafeInteger(cell) && (cell as number) > 0;
const isCount: Check = (cell) => Number.isSafeInteger(cell) && (cell as number) >= 0;
const isNif: Check = (cell) => typeof cell === "string" && /^\d{9}$/.test(cell);
const isText: Check = (cell) => typeof cell === "string";
const isTextOrNull: Check = (cell) => cell === null || isText(cell);

const isNull: Check = (cell) => cell === null;

/** The cells of each v2 tuple, in order. A missing cell passes no check. */
const TUPLES = {
  // Holder, name, office, reserved, entities, link class, entities with contracts.
  p: [isId, isText, isTextOrNull, isNull, isCount, isTextOrNull, isCount],
  // NIF, name, euros, holders, link class.
  e: [isNif, isText, Number.isFinite, isCount, isTextOrNull],
  // NIF, name, euros, entities.
  b: [isNif, isText, Number.isFinite, isCount],
  // Duplicate holder, holder kept.
  a: [isId, isId],
} satisfies Record<string, Check[]>;

export const allDifferent = (values: readonly unknown[]): boolean => new Set(values).size === values.length;

/** The texts of a holder by the rule of the tables that show them, so that no suggestion shows what they refuse. */
const isShowable = ([id, name, office]: SearchIndex["p"][number]): boolean =>
  rowProblem(["holder", "holderId", "office"], { cells: { holder: name, holderId: String(id), office: office?.trim() || null } }) === null;

function assertTuples(index: Record<string, unknown>): void {
  for (const [key, checks] of Object.entries(TUPLES)) {
    const rows = index[key];
    // Only the repeated numbers may be none.
    const valid = Array.isArray(rows) && (rows.length > 0 || key === "a") &&
      rows.every((row) => Array.isArray(row) && checks.every((check, i) => check(row[i]))) &&
      allDifferent(rows.map(([id]) => id));
    if (!valid) throw new Error("índice inválido");
  }
  // A number that repeats a person leads to one who is there, and has no row of its own.
  const { p, a } = index as unknown as SearchIndex;
  if (!p.every(isShowable)) throw new Error("índice inválido");
  const holders = new Set(p.map(([id]) => id));
  if (!a.every(([other, kept]) => holders.has(kept) && !holders.has(other))) throw new Error("índice inválido");
}

function holderEntry([id, name, office]: SearchIndex["p"][number]): Entry {
  return {
    key: `p${id}`,
    id: String(id),
    kind: "titular",
    name,
    folded: fold(name),
    nif: null,
    detail: `${office?.trim() || "Cargo não indicado"} · titular EpT ${id}`,
    href: `/politicos/${id}/`,
  };
}

function organisationEntry(kind: "entidade" | "adjudicante", [nif, name]: SearchIndex["e"][number] | SearchIndex["b"][number]): Entry {
  // A personal number is neither shown nor searched.
  const shown = publicNif(nif);
  const type = kind === "entidade" ? "Entidade" : "Adjudicante";
  return {
    key: `${kind[0]}${nif}`,
    id: nif,
    kind,
    name,
    folded: fold(name),
    nif: shown,
    detail: shown ? `${type} · NIF ${shown}` : type,
    href: `/${kind === "entidade" ? "empresas" : "adjudicantes"}/${nif}/`,
  };
}

/** The file is whole, but from another day than the page. */
export class OtherDayError extends Error {}

/**
 * Throws on anything but a complete v2 index generated on the day of the page's
 * own data (YYYY-MM-DD); the caller offers a retry.
 */
export function checkSearchIndex(raw: unknown, snapshotDate: string): SearchIndex {
  const index = raw as Record<string, unknown> | null;
  if (typeof index !== "object" || index === null || index.v !== 2) {
    throw new Error("índice inválido");
  }
  const { generatedAt } = index;
  if (typeof generatedAt !== "string" || Number.isNaN(Date.parse(generatedAt))) {
    throw new Error("índice inválido");
  }
  if (generatedAt.slice(0, 10) !== snapshotDate) throw new OtherDayError("índice de outra data");
  assertTuples(index);
  return index as unknown as SearchIndex;
}

export function suggestionIndex({ generatedAt, p, e, b }: SearchIndex): SuggestionIndex {
  return {
    generatedAt,
    entries: [
      ...p.map(holderEntry),
      ...e.map((t) => organisationEntry("entidade", t)),
      ...b.map((t) => organisationEntry("adjudicante", t)),
    ],
  };
}

export const parseSearchIndex = (raw: unknown, snapshotDate: string): SuggestionIndex => suggestionIndex(checkSearchIndex(raw, snapshotDate));

function externalSuggestions(digits: string): Suggestion[] {
  const contract: Suggestion = {
    key: `x${digits}`,
    kind: "externa",
    name: "Abrir como contrato no Portal BASE",
    detail: `Contrato n.º ${digits}`,
    href: baseContractUrl(digits),
  };
  if (!publicNif(digits)) return [contract];
  return [
    {
      key: `n${digits}`,
      kind: "externa",
      name: "Entidade fora do índice: pesquisar no Portal BASE",
      detail: `NIF ${digits}`,
      href: baseEntitySearchUrl(digits),
    },
    contract,
  ];
}

/** 0 exact, 1 prefix, 2 start of a word, 3 elsewhere, -1 no match. */
function matchRank(name: string, query: string): number {
  if (name === query) return 0;
  const at = name.indexOf(query);
  if (at <= 0) return at === 0 ? 1 : -1;
  return name.includes(` ${query}`) ? 2 : 3;
}

function byNameThenId(a: Entry, b: Entry): number {
  return (
    KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
    collator.compare(a.name, b.name) ||
    collator.compare(a.id, b.id)
  );
}

export function suggest(index: SuggestionIndex, query: string): Suggestion[] {
  const digits = query.replace(/\s/g, "");
  if (/^\d+$/.test(digits)) {
    const hits = index.entries.filter((e) => e.nif?.startsWith(digits)).sort(byNameThenId);
    return hits.length ? hits.slice(0, SUGGESTION_LIMIT) : externalSuggestions(digits);
  }
  const folded = fold(query);
  if (!folded) return [];
  return index.entries
    .map((entry) => ({ entry, rank: matchRank(entry.folded, folded) }))
    .filter((hit) => hit.rank >= 0)
    .sort((a, b) => a.rank - b.rank || byNameThenId(a.entry, b.entry))
    .slice(0, SUGGESTION_LIMIT)
    .map((hit) => hit.entry);
}

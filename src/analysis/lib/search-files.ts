/**
 * The two files the search page reads: what /search-index.json gains in
 * `explorer`, and /search-contracts.json. They are put together here when the
 * site is built and checked here before the browser uses them. Names, dates,
 * identifiers and counts only.
 */
import type { CaseSource, CaseSummary } from "./case-summary.ts";
import { isPersonalNif, publicNif } from "./nif.ts";
import { isDataDate, rowProblem } from "./person-guard.ts";
import type { HolderRollup, RecentContract, SearchIndex } from "./publication.ts";
import { allDifferent, fold, OtherDayError } from "./search-suggestions.ts";

/* ──────────── Shapes ──────────── */

export interface Explorer {
  /** One for each row of `e`, in the same order. The number is null when it is personal. */
  entities: { nif: string | null; aliases: string[]; byYear: [year: number, contracts: number][] }[];
  /** `generatedAt` is the day of the extraction the case cites. */
  cases: { id: string; title: string; holder: string; entity: string; generatedAt: string }[];
  /** One for each declaration and holder it is filed under. */
  declarations: { id: number; holderId: number }[];
}
export type ExplorerIndex = SearchIndex & { explorer: Explorer };

/** Contract, signing date, data date, buyer and suppliers; the last three are places in `dates` and `names`. */
export type ContractTuple = [id: number, date: string | null, dataDate: number, buyer: number | null, ...suppliers: number[]];

export interface ContractsFile {
  v: 1;
  generatedAt: string;
  dates: string[];
  names: string[];
  /** One for each BASE number, from the lowest to the highest. */
  c: ContractTuple[];
}

/* ──────────── Build ──────────── */

interface ListedContract {
  id: number;
  date?: string;
  otherPartyName?: string;
}

export interface EntityFile {
  nif: string;
  declaredNames: readonly string[];
  activity: {
    perYear: readonly { year: number; supplier: { count: number } }[];
    supplierTop: readonly ListedContract[];
  };
}

type HolderFile = Pick<HolderRollup, "holderId" | "mostRecentDeclarationId"> & {
  companies: readonly { links: readonly { declarationId: number }[] }[];
};

function required<T>(name: string, rows: readonly T[] | null | undefined): readonly T[] {
  if (!rows?.length) throw new Error(`pesquisa: falta a coleção «${name}»`);
  return rows;
}

const byNumber = <T extends { id: number }>(a: T, b: T) => a.id - b.id;

function declarationsOf({ holderId, mostRecentDeclarationId, companies }: HolderFile): Explorer["declarations"] {
  const ids = new Set(companies.flatMap((c) => c.links.map((l) => l.declarationId)));
  if (mostRecentDeclarationId !== null) ids.add(mostRecentDeclarationId);
  return [...ids].map((id) => ({ id, holderId }));
}

/**
 * The entities as they are listed: the largest value first, then by number. One
 * with a personal number has no value, here or in its place on the list.
 */
export function listedEntities(e: SearchIndex["e"]): SearchIndex["e"] {
  return e
    .map(([nif, name, valueEUR, holders, link]): SearchIndex["e"][number] => [nif, name, isPersonalNif(nif) ? 0 : valueEUR, holders, link])
    .sort((a, b) => b[2] - a[2] || (a[0] < b[0] ? -1 : 1));
}

/** The buyers as they are listed: the largest value first, then by name. */
export const listedBuyers = (b: SearchIndex["b"]): SearchIndex["b"] => [...b].sort((x, y) => (y[2] || 0) - (x[2] || 0) || x[1].localeCompare(y[1], "pt"));

/** `entities` are the files of the rows of `e`, in their order. */
export function buildExplorer(index: SearchIndex, entities: readonly EntityFile[], holders: readonly HolderFile[], cases: readonly CaseSummary[]): ExplorerIndex {
  required("entidades", entities);
  required("titulares", holders);
  if (entities.length !== index.e.length || holders.length !== index.p.length) throw new Error("pesquisa: fichas e índice não têm as mesmas linhas");
  if (index.e.some(([nif], i) => entities[i]!.nif !== nif)) throw new Error("pesquisa: fichas e índice não têm a mesma ordem");
  const files = new Map(entities.map((file) => [file.nif, file]));
  const e = listedEntities(index.e);
  return {
    ...index,
    e,
    explorer: {
      entities: e.map(([nif, name]) => {
        const { declaredNames, activity } = files.get(nif)!;
        return {
          nif: publicNif(nif),
          aliases: declaredNames.filter((alias) => fold(alias) !== fold(name)),
          byYear: activity.perYear.filter((y) => y.supplier.count > 0).map((y) => [y.year, y.supplier.count]),
        };
      }),
      cases: cases.map((c) => ({ id: c.findingId, title: c.title, holder: c.holderName, entity: c.entityName, generatedAt: c.extractedDate })),
      declarations: [...required("declarações", holders.flatMap(declarationsOf))].sort((a, b) => byNumber(a, b) || a.holderId - b.holderId),
    },
  };
}

export interface CitedContracts {
  summary: Pick<CaseSummary, "entityNif" | "entityName" | "extractedDate">;
  contracts: Pick<CaseSource["contracts"]["supplier"][number], "contractId" | "signingDate" | "buyerName">[];
}

interface Contract {
  id: number;
  date: string | null;
  dataDate: string;
  buyer: string | null;
  /** By number, so that one company is not told twice under two names. */
  suppliers: Map<string, string>;
}

/**
 * The recent contracts, those listed on the pages of their suppliers and those
 * cited by published cases. A contract still listed keeps the date and the
 * buyer it is listed with now; a case can only add a supplier.
 */
export function buildContracts(
  { generatedAt, e }: Pick<SearchIndex, "generatedAt" | "e">,
  entities: readonly EntityFile[],
  recent: readonly RecentContract[],
  cited: readonly CitedContracts[],
): ContractsFile {
  const today = generatedAt.slice(0, 10);
  const found = new Map<number, Contract>();
  const add = (contract: Omit<Contract, "suppliers">, nif: string, name: string) => {
    const { suppliers } = found.get(contract.id) ?? found.set(contract.id, { ...contract, suppliers: new Map() }).get(contract.id)!;
    if (!suppliers.has(nif)) suppliers.set(nif, name);
  };

  required("entidades", entities).forEach(({ activity }, i) => {
    for (const c of activity.supplierTop) add({ id: c.id, date: c.date ?? null, dataDate: today, buyer: c.otherPartyName ?? null }, e[i]![0], e[i]![1]);
  });
  for (const c of required("contratos recentes", recent)) add({ id: c.contractId, date: c.date, dataDate: today, buyer: c.buyerName ?? null }, c.companyNif, c.companyName);
  // The newest extraction first: it is the one that stays.
  for (const { summary, contracts } of [...cited].sort((a, b) => (a.summary.extractedDate < b.summary.extractedDate ? 1 : -1))) {
    for (const c of contracts) {
      add({ id: c.contractId, date: c.signingDate?.slice(0, 10) ?? null, dataDate: summary.extractedDate, buyer: c.buyerName }, summary.entityNif, summary.entityName);
    }
  }

  const rows = [...found.values()].sort(byNumber);
  const dates = [...new Set([today, ...rows.map((c) => c.dataDate)])];
  const names = [...new Set(rows.flatMap((c) => [...(c.buyer === null ? [] : [c.buyer]), ...c.suppliers.values()]))].sort();
  const place = new Map(names.map((name, i) => [name, i]));
  return {
    v: 1,
    generatedAt,
    dates,
    names,
    // Two suppliers of one name are told once.
    c: rows.map((c) => [c.id, c.date, dates.indexOf(c.dataDate), c.buyer === null ? null : place.get(c.buyer)!, ...new Set([...c.suppliers.values()].map((s) => place.get(s)!))]),
  };
}

/* ──────────── Check ──────────── */

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const isId = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0;
const isDay = (value: unknown) => isDataDate(value) && value.length === 10;
const every = (rows: unknown, check: (row: any, i: number) => boolean): boolean => Array.isArray(rows) && rows.every(check);

const isYear = (pair: unknown) =>
  Array.isArray(pair) && pair.length === 2 && isId(pair[1]) && Number.isInteger(pair[0]) && pair[0] >= 1900 && pair[0] < 2200;

type Row = Record<string, any>;
/** Beside a person a name says no amount either: by the rule of a name in a table of people. */
const isPersonalName = (name: string) => rowProblem(["entity"], { cells: { entity: name } }) === null;
const isEntity = (row: Row, nif: string | undefined) =>
  row.nif === publicNif(nif) && every(row.aliases, isText) && allDifferent(row.aliases) &&
  every(row.byYear, isYear) && allDifferent(row.byYear.map(([year]: [number]) => year));
const isCase = (row: Row) => /^[a-z0-9-]+$/.test(String(row.id)) && [row.title, row.holder, row.entity].every(isText) && isDay(row.generatedAt) &&
  // By the rule of the table that shows it.
  rowProblem(["case", "holder", "entity"], { cells: { case: row.title, holder: row.holder, entity: row.entity }, hrefs: { case: `/findings/${row.id}/` } }) === null;

function explorerIsWhole({ entities, cases, declarations }: Row, { e, p }: SearchIndex): boolean {
  const holders = new Set(p.map(([id]) => id));
  return (
    e.every(([nif, name, valueEUR], i) => !isPersonalNif(nif) || (valueEUR === 0 && [name, ...(entities?.[i]?.aliases ?? [])].every(isPersonalName))) &&
    every(entities, (row, i) => isRecord(row) && isEntity(row, e[i]?.[0])) && entities.length === e.length &&
    every(cases, (row) => isRecord(row) && isCase(row)) && allDifferent(cases.map((row: Row) => row.id)) &&
    // There may be no published case; the rest is never empty.
    declarations?.length > 0 && every(declarations, (row) => isRecord(row) && isId(row.id) && holders.has(row.holderId as number)) &&
    // The same declaration may be filed under two holders, once under each.
    allDifferent(declarations.map((row: Row) => `${row.id} ${row.holderId}`))
  );
}

/** Takes an index that search-suggestions.ts has already checked. */
export function checkExplorer(index: SearchIndex): ExplorerIndex {
  const { explorer } = index as Partial<ExplorerIndex>;
  if (!isRecord(explorer) || !explorerIsWhole(explorer, index)) throw new Error("índice sem os dados da pesquisa");
  return index as ExplorerIndex;
}

/** Throws on anything but a complete file generated on the day of the page's own data (YYYY-MM-DD). */
export function checkContracts(raw: unknown, snapshotDate: string): ContractsFile {
  if (!isRecord(raw) || raw.v !== 1 || !isText(raw.generatedAt) || !isDay(raw.generatedAt.slice(0, 10))) throw new Error("contratos inválidos");
  if (raw.generatedAt.slice(0, 10) !== snapshotDate) throw new OtherDayError("contratos de outra data");
  const { dates, names, c } = raw;
  const within = (list: unknown) => (at: unknown) => Number.isInteger(at) && (at as number) >= 0 && (at as number) < (list as unknown[]).length;
  let last = 0;
  const whole = every(dates, isDay) && allDifferent(dates as string[]) && every(names, isText) && allDifferent(names as string[]) && every(c, (row) => {
    if (!Array.isArray(row) || row.length < 5 || !isId(row[0]) || row[0] <= last) return false;
    last = row[0];
    const [, date, dataDate, buyer, ...suppliers] = row;
    return (date === null || isDay(date)) && within(dates)(dataDate) && (buyer === null || within(names)(buyer)) && suppliers.every(within(names)) && allDifferent(suppliers);
  });
  if (!whole || !last) throw new Error("contratos inválidos");
  return raw as unknown as ContractsFile;
}

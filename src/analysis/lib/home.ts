/**
 * What the home page shows: contracts per month, the groups of declared
 * shareholdings, the recent contracts and the identifiers of its cover. The
 * marks, the tip, the table and the file are renderings of the rows made here.
 */
import { baseContractUrl } from "./base-links.ts";
import type { ChartProps } from "./explorer.ts";
import { amountOf, publicNif } from "./nif.ts";
import { field, isDataDate, type OpenColumn, type OpenRow } from "./person-guard.ts";
import type { RecentContract, SearchIndex, SharePair } from "./publication.ts";

const nf = new Intl.NumberFormat("pt-PT");
const collator = new Intl.Collator("pt", { numeric: true });
const byText = (a: string, b: string) => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
const counted = (n: number, one: string, many: string) => `${nf.format(n)} ${n === 1 ? one : many}`;

/* ──────────── Months ──────────── */

export type Election = "autárquicas" | "legislativas";

/** Months with a national vote for local councils or for parliament. */
const ELECTIONS: Record<string, Election> = {
  "2013-09": "autárquicas",
  "2015-10": "legislativas",
  "2017-10": "autárquicas",
  "2019-10": "legislativas",
  "2021-09": "autárquicas",
  "2022-01": "legislativas",
  "2024-03": "legislativas",
  "2025-05": "legislativas",
  "2025-10": "autárquicas",
};

export interface MonthRow extends OpenRow {
  /** YYYY-MM */
  key: string;
  value: number;
  /** The data stops before the end of this month. */
  partial: boolean;
  election: Election | null;
}

export const MONTH_COLUMNS: readonly OpenColumn[] = [
  { key: "mes", label: "Mês", type: "date" },
  { key: "contratos", label: "Contratos", type: "count" },
  { key: "periodo", label: "Período", type: "text" },
  { key: "eleicoes", label: "Eleições no mês", type: "text" },
];

const monthNumber = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1;
const monthName = (n: number) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
const lastDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);

/** One row per month from the first to the last; a month without contracts is a zero. Counts only. */
export function monthRows(monthly: readonly (readonly [month: string, count: number, ...unknown[]])[], until: string): MonthRow[] {
  if (!isDataDate(until) || until.length !== 10) throw new Error("meses: data dos dados inválida");
  if (monthly.some(([month]) => !isDataDate(month) || month.length !== 7)) throw new Error("meses: mês inválido");
  if (monthly.some(([, count]) => !Number.isSafeInteger(count) || count < 0)) throw new Error("meses: contagem inválida");
  const counts = new Map(monthly.map(([month, count]) => [month, count]));
  if (counts.size !== monthly.length) throw new Error("meses: mês repetido");
  if (!monthly.length) return [];
  const numbers = [...counts.keys()].map(monthNumber);
  const first = Math.min(...numbers);
  return Array.from({ length: Math.max(...numbers) - first + 1 }, (_, i) => {
    const key = monthName(first + i);
    const value = counts.get(key) ?? 0;
    const partial = until < lastDay(key);
    const election = ELECTIONS[key] ?? null;
    return {
      key, value, partial, election,
      cells: { mes: key, contratos: value, periodo: partial ? "incompleto" : "completo", eleicoes: election },
    };
  });
}

/* ──────────── Groups of declared shareholdings ──────────── */

export interface ShareGroup {
  entities: { nif: string; name: string }[];
  holders: { holderId: number; name: string }[];
  /** One per line drawn, by entity and then by holder. */
  pairs: SharePair[];
}

export const pairKey = (p: SharePair) => `${p.holderId}|${p.companyNif}`;

/** Everything reached from one pair through a shared holder or a shared entity. */
function connected(start: SharePair, pairs: Map<string, SharePair>): SharePair[] {
  const found = [start];
  pairs.delete(pairKey(start));
  for (const at of found) {
    for (const [key, p] of pairs) {
      if (p.holderId !== at.holderId && p.companyNif !== at.companyNif) continue;
      found.push(p);
      pairs.delete(key);
    }
  }
  return found;
}

function groupOf(pairs: readonly SharePair[]): ShareGroup {
  const entities = [...new Map(pairs.map((p) => [p.companyNif, { nif: p.companyNif, name: p.companyName }])).values()]
    .sort((a, b) => byText(a.name, b.name) || byText(a.nif, b.nif));
  const holders = [...new Map(pairs.map((p) => [p.holderId, { holderId: p.holderId, name: p.politicoName }])).values()]
    .sort((a, b) => byText(a.name, b.name) || a.holderId - b.holderId);
  const place = (p: SharePair) =>
    entities.findIndex((e) => e.nif === p.companyNif) * holders.length + holders.findIndex((h) => h.holderId === p.holderId);
  return { entities, holders, pairs: [...pairs].sort((a, b) => place(a) - place(b)) };
}

const sizeOf = (g: ShareGroup) => g.entities.length + g.holders.length;

/** Groups of three or more names, the largest first, then by the first entity's name. */
export function shareGroups(pairs: readonly SharePair[]): ShareGroup[] {
  const left = new Map(pairs.map((p) => [pairKey(p), p]));
  const groups: ShareGroup[] = [];
  for (const start of left.values()) groups.push(groupOf(connected(start, left)));
  return groups
    .filter((g) => sizeOf(g) >= 3)
    .sort((a, b) =>
      sizeOf(b) - sizeOf(a) || byText(a.entities[0]!.name, b.entities[0]!.name) || byText(a.entities[0]!.nif, b.entities[0]!.nif));
}

/** "2 entidades, 1 titular" */
export const groupLabel = (g: ShareGroup) =>
  `${counted(g.entities.length, "entidade", "entidades")}, ${counted(g.holders.length, "titular", "titulares")}`;

/** Groups shown before «Mostrar os n», by width of the window. */
export const GROUPS_SHOWN = { narrow: 2, wide: 6 } as const;

type PersonView = Exclude<ChartProps, { scope: "organisation" }>["views"][number];

/** The first groups, or all of them. The rows of each view start the next. */
export function groupViews(groups: readonly ShareGroup[], pairs: readonly SharePair[]): PersonView[] {
  const total = groups.length;
  const drawn = (some: readonly ShareGroup[]) => some.flatMap((g) => g.pairs);
  const isolated = new Set(pairs.map(pairKey)).size - drawn(groups).length;
  const sizes = [GROUPS_SHOWN.narrow, GROUPS_SHOWN.wide].filter((n) => n < total);
  return [...sizes, total].map((shown): PersonView => {
    const some = shown < total;
    const rows = drawn(groups.slice(0, shown));
    return {
      ...(sizes.length > 0 && { portion: some ? String(shown) : "todos" }),
      extent: some ? `${shown} de ${total} grupos` : counted(total, "grupo", "grupos"),
      sentence:
        `Os titulares declararam participações sociais em entidades com contratos públicos: ${counted(isolated + drawn(groups).length, "par", "pares")} titular–entidade. ` +
        `${counted(isolated, "par isolado, de um titular e uma entidade, não está desenhado", "são pares isolados, de um titular e uma entidade, e não estão desenhados")}. ` +
        `Os outros formam ${counted(total, "grupo", "grupos")} de três ou mais nomes; ${some ? `aqui estão ${shown}` : total === 1 ? "está aqui" : "estão aqui todos"}, com ${counted(rows.length, "par", "pares")}.`,
      filter: some ? `Os ${shown} maiores grupos de três ou mais nomes, de ${total}.` : "Todos os grupos de três ou mais nomes. Os pares isolados ficam de fora.",
      order: "Grupos com mais nomes primeiro, depois por nome da entidade; em cada um, por entidade e titular",
      legend: [{ mark: "serie", label: "entidade, à esquerda" }],
      columns: [field("entity"), field("nif"), field("holder"), field("holderId")],
      rows: rows.map((p) => ({
        key: pairKey(p),
        // A sole trader's number is personal and is not shown.
        cells: { entity: p.companyName, nif: publicNif(p.companyNif), holder: p.politicoName, holderId: String(p.holderId) },
        hrefs: { entity: `/empresas/${p.companyNif}/`, holder: `/politicos/${p.holderId}/` },
      })),
    };
  });
}

/* ──────────── Recent contracts ──────────── */

export const RECENT_COLUMNS: readonly OpenColumn[] = [
  { key: "contrato", label: "Contrato BASE", type: "identifier" },
  { key: "data", label: "Assinatura", type: "date" },
  { key: "adjudicante", label: "Adjudicante", type: "text" },
  { key: "fornecedora", label: "Fornecedora", type: "text" },
  { key: "procedimento", label: "Procedimento", type: "text" },
  { key: "titulares", label: "Titulares", type: "count" },
  { key: "preco", label: "Preço contratual", type: "eur" },
];

/** Contracts between organisations. Of the holders, only how many declared the supplier. */
export function recentRows(contracts: readonly RecentContract[]): OpenRow[] {
  return contracts.map((c) => ({
    cells: {
      contrato: String(c.contractId),
      data: c.date,
      adjudicante: c.buyerName ?? null,
      fornecedora: c.companyName,
      procedimento: c.procedureType ?? null,
      titulares: c.holderCount,
      preco: amountOf(c.companyNif, c.valueEUR ?? null),
    },
    hrefs: { contrato: baseContractUrl(c.contractId), fornecedora: `/empresas/${c.companyNif}/` },
  }));
}

/* ──────────── Cover ──────────── */

type Contracts = readonly Pick<RecentContract, "contractId">[];
type Organisations = Pick<SearchIndex, "e" | "b">;

/** Companies and public bodies. The other ranges include people, estates and fillers such as 000000000. */
const isOrganisationNif = (nif: string) => /^[56]\d{8}$/.test(nif);

/**
 * Lines of published identifiers: contract numbers and the numbers of entities
 * and buyers, spread over the whole index. Always the same for the same data.
 */
export function identifierLines(contracts: Contracts, { e, b }: Organisations, lines: number, perLine: number): string[] {
  const nifs = [...new Set([...e, ...b].map(([nif]) => nif))].filter(isOrganisationNif).sort();
  const slots = lines * perLine;
  return Array.from({ length: lines }, (_, line) =>
    Array.from({ length: perLine }, (_, at) =>
      at % 3 === 1 && contracts.length
        ? contracts[(line * 7 + (at - 1) / 3) % contracts.length]!.contractId
        : nifs[Math.floor(((at * lines + line) * nifs.length) / slots)],
    ).filter((id) => id !== undefined).join("  "));
}

export interface SearchExample {
  label: string;
  query: string;
}

/** A name, a NIF and a contract number that the published index answers: public buyers, never a person. */
export function searchExamples(contracts: Contracts, { b }: Pick<Organisations, "b">): SearchExample[] {
  const [named, numbered] = b.filter(([nif]) => isOrganisationNif(nif));
  return [
    ...(named ? [{ label: named[1], query: named[1] }] : []),
    ...(numbered ? [{ label: `NIF ${numbered[0].replace(/(\d{3})(?=\d)/g, "$1\u00a0")}`, query: numbered[0] }] : []),
    ...contracts.slice(0, 1).map(({ contractId }) => ({ label: `contrato ${contractId}`, query: String(contractId) })),
  ];
}

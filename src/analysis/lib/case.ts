/**
 * A published case as rows: the declared relationship, the cited contracts and
 * their buyers. Only the supplier rows of the extraction the case cites are
 * read, never the entity's current total. Counts and dates only.
 */
import { baseContractUrl } from "./base-links.ts";
import { caseSummary, citedOffices, isSafePassage, OMITTED, readable, type CaseSource, type CaseSummary, type CitedContract } from "./case-summary.ts";
import { LANE, overlapEntities, overlapViews, type OverlapEntity } from "./overlap.ts";
import { field, textProblem, type ProtectedField, type ProtectedRow } from "./person-guard.ts";
import { linkOut, projectLink, type DeclaredLinkOut } from "./publication.ts";
import { classifyTier } from "./tiers.ts";

const nf = new Intl.NumberFormat("pt-PT");
export const counted = (n: number, one: string, many: string): string => `${nf.format(n)} ${n === 1 ? one : many}`;

type Cited = Pick<CaseSummary, "contracts" | "uniqueContracts">;
const repeats = (c: Cited): boolean => c.uniqueContracts < c.contracts;

/** «145 contratos», or «124 registos, 123 contratos distintos» when a BASE number repeats. */
export function citedText(c: Cited): string {
  return repeats(c)
    ? `${counted(c.contracts, "registo", "registos")}, ${counted(c.uniqueContracts, "contrato distinto", "contratos distintos")}`
    : counted(c.contracts, "contrato", "contratos");
}

/** What a cited row is called: a record when contracts and rows are not the same number. */
export interface Noun {
  one: string;
  many: string;
  /** Above the yearly bars, on one line of the narrowest chart. */
  heading: string;
}
export const citedNoun = (c: Cited): Noun =>
  repeats(c) ? { one: "registo de contrato", many: "registos de contrato", heading: "Registos de contrato" } : { one: "contrato", many: "contratos", heading: LANE.contratos };

/* ──────────── Declared relationship ──────────── */

const citedLinks = (f: CaseSource): DeclaredLinkOut[] => (f.declaredLinks ?? []).map((l) => projectLink(linkOut(l)));

/** The same classifier as the rollups, over the cited links. */
const linkClass = (links: readonly DeclaredLinkOut[]) =>
  classifyTier(new Set(links.map((l) => `declared_${l.kind}`)), new Set(links.flatMap((l) => l.declaredRole ?? [])));

/* ──────────── Overlap ──────────── */

export interface CaseOverlap {
  /** One entity: the case's. Its links and offices stand even when no contract can be drawn. */
  entity: OverlapEntity;
  axis: [number, number];
  /** Null when no cited row has a year on the axis. */
  views: ReturnType<typeof overlapViews> | null;
  /** The rows that count in the total and have no bar. */
  outside: string | null;
}

function outsideText(undated: number, elsewhere: number, [first, last]: readonly [number, number]): string | null {
  const parts = [
    ...(undated ? [`${counted(undated, "registo", "registos")} sem data de assinatura`] : []),
    ...(elsewhere ? [`${counted(elsewhere, "registo assinado", "registos assinados")} fora de ${first}–${last}`] : []),
  ];
  return parts.length ? `Fora do eixo: ${parts.join(" e ")}. ${undated + elsewhere === 1 ? "Conta" : "Contam"} no total citado, não nas barras.` : null;
}

/** Offices, declared links and the cited rows per signing year, up to the year of the extraction. */
export function caseOverlap(f: CaseSource, firstYear: number): CaseOverlap {
  const summary = caseSummary(f);
  const axis: [number, number] = [firstYear, Number(summary.extractedDate.slice(0, 4))];
  const byYear = new Map<number, number>();
  let undated = 0;
  let elsewhere = 0;
  for (const { signingDate } of f.contracts.supplier) {
    const year = signingDate ? Number(signingDate.slice(0, 4)) : null;
    if (year === null) undated++;
    else if (year < axis[0] || year > axis[1]) elsewhere++;
    else byYear.set(year, (byYear.get(year) ?? 0) + 1);
  }

  const links = citedLinks(f);
  const { eptTitularUrl: eptUrl } = f.politico;
  const company = {
    nif: summary.entityNif,
    displayName: summary.entityName,
    links,
    tier: linkClass(links),
    exposure: {
      contractCount: summary.contracts,
      firstYear: summary.years?.[0] ?? null,
      lastYear: summary.years?.[1] ?? null,
      byYear: [...byYear].sort(([a], [b]) => a - b),
    },
  };
  const entities = overlapEntities({ offices: citedOffices(f), companies: [company], eptUrl }, axis, summary.extractedDate);
  const outside = outsideText(undated, elsewhere, axis);
  if (!byYear.size) return { entity: entities[0]!, axis, views: null, outside };

  const said = citedText(summary);
  const views = overlapViews(entities, eptUrl, String(axis[1])).map((view) => ({
    ...view,
    extent: `${said}, na extração citada`,
    sentence:
      "Cargos do titular, ligações que declarou a esta entidade e contratos públicos da entidade como fornecedora, no mesmo eixo de tempo. " +
      `Só entra o que está na extração citada: ${said}. Nenhum contrato é do titular.`,
    filter: ["Só a extração citada pelo caso.", outside].filter(Boolean).join(" "),
    order: "Cargos, ligações e anos",
    ...(repeats(summary) && asRecords(view as ProtectedView)),
  })) as ReturnType<typeof overlapViews>;
  return { entity: entities[0]!, axis, views, outside };
}

interface ProtectedView {
  legend: readonly { mark: string; label: string }[];
  columns: readonly ProtectedField[];
  rows: readonly (ProtectedRow & { key: string })[];
}

/** The yearly counts are of rows, so the legend and the column say so. */
const asRecords = ({ legend, columns, rows }: ProtectedView) => ({
  legend: legend.map((l) => (l.mark === "serie" ? { ...l, label: "registos de contrato da entidade, por ano" } : l)),
  columns: columns.map((c) => (c.key === "contracts" ? field("records") : c)),
  rows: rows.map(({ cells: { contracts, ...cells }, ...row }) => ({ ...row, cells: { ...cells, records: contracts } })),
});

/* ──────────── Tables ──────────── */

const ORGANISATION = /^[5-9]\d{8}$/;
/** Keeps the published order, by the first row of each group. */
function groupBy<K>(rows: readonly CitedContract[], key: (c: CitedContract) => K): Map<K, CitedContract[]> {
  const groups = new Map<K, CitedContract[]>();
  for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
  return groups;
}
const buyerKey = (c: CitedContract) => c.buyerNif ?? c.buyerName;

/** Published as it is, or left out whole and marked. */
function shown(published: string | null): string | null {
  if (!published) return null;
  const text = readable(published);
  return isSafePassage(text) && !textProblem(text) ? text : OMITTED;
}

/** The name most rows give; between equals, the first one, which is the latest. */
function usualName(rows: readonly CitedContract[]): string | null {
  const times = new Map<string, number>();
  for (const { buyerName } of rows) if (buyerName) times.set(buyerName, (times.get(buyerName) ?? 0) + 1);
  return [...times].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** `hasPage` says which buyers can be opened on the site. */
export function caseTables(f: CaseSource, hasPage: (nif: string) => boolean) {
  const cited = f.contracts.supplier;
  const buyerHref = (nif: string | null) => (nif && hasPage(nif) ? { buyer: `/adjudicantes/${nif}/` } : {});
  const total = groupBy(cited, (c) => c.contractId);
  const seen = new Map<number, number>();

  const contracts = cited.map((c): ProtectedRow => {
    const nth = (seen.get(c.contractId) ?? 0) + 1;
    seen.set(c.contractId, nth);
    const times = total.get(c.contractId)!.length;
    return {
      cells: {
        contractId: String(c.contractId),
        signedDate: c.signingDate?.slice(0, 10) ?? null,
        buyer: c.buyerName,
        object: shown(c.object),
        procedure: shown(c.procedureType),
        // Tells apart the rows that share a number.
        ...(times > 1 && { note: `registo ${nth} de ${times} deste contrato` }),
      },
      hrefs: { contractId: baseContractUrl(c.contractId), ...buyerHref(c.buyerNif) },
    };
  });

  const repeated = [...total].filter(([, rows]) => rows.length > 1).map(([id, rows]) => ({ contractId: id, times: rows.length }));
  const buyers = [...groupBy(cited, buyerKey).values()]
    .map((rows) => ({ name: usualName(rows), nif: rows[0]!.buyerNif, records: rows.length, contracts: new Set(rows.map((c) => c.contractId)).size }))
    .sort((a, b) => b.records - a.records || (a.name ?? "").localeCompare(b.name ?? "", "pt"))
    .map(({ name, nif, records, contracts: distinct }): ProtectedRow => ({
      cells: {
        buyer: name,
        buyerNif: nif && ORGANISATION.test(nif) ? nif : null,
        ...(repeated.length > 0 && { records }),
        contracts: distinct,
      },
      hrefs: buyerHref(nif),
    }));

  return {
    contracts,
    contractColumns: [field("contractId"), field("signedDate"), field("buyer"), field("object"), field("procedure"), ...(repeated.length ? [field("note")] : [])],
    buyers,
    buyerColumns: [field("buyer"), field("buyerNif"), ...(repeated.length ? [field("records")] : []), field("contracts")],
    repeated,
    /** Whether a text of a row was left out. */
    omitted: contracts.some(({ cells }) => cells.object === OMITTED || cells.procedure === OMITTED),
  };
}

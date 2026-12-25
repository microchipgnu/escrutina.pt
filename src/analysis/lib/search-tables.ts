/**
 * The results of each type as the rows of a table, in the shape that
 * ds/DataTable takes: holders, cases and declarations through the closed
 * vocabulary of person-guard.ts, which has no money.
 */
import { publicNif } from "./nif.ts";
import { yearCounts } from "./overlap.ts";
import { field, type DataTableProps, type OpenColumn, type OpenRow, type ProtectedRow } from "./person-guard.ts";
import type { SearchIndex } from "./publication.ts";
import { hrefOf, NO_BUYER, type CaseRecord, type ContractRecord, type BuyerRecord, type DeclarationRecord, type EntityRecord, type Hit, type HolderRecord, type Type } from "./search-results.ts";

type TableOf<P> = P extends unknown ? Omit<P, "id" | "caption" | "empty" | "stamp"> : never;

export type ResultTable = TableOf<DataTableProps> & {
  /** Said instead of a dash where a cell has nothing. */
  absent: Readonly<Record<string, string>>;
  /** Under the name of each row: what the number is there, or the other name that matched. */
  notes: readonly (string | null)[];
};

type Axis = readonly [from: number, to: number];
type Rows = readonly Hit[];
const recordsOf = <R>(hits: Rows) => hits.map((h) => h.record as unknown as R);

const ENTITY_COLUMNS: OpenColumn[] = [
  { key: "entidade", label: "Entidade", type: "text" },
  { key: "nif", label: "NIF", type: "identifier" },
  { key: "ligacao", label: "Tipo de ligação", type: "link" },
  { key: "titulares", label: "Titulares", type: "count" },
  { key: "contratos", label: "Contratos", type: "count" },
  { key: "por_ano", label: "Contratos por ano", type: "series" },
  { key: "valor_eur", label: "Valor dos contratos", type: "eur" },
];
/** An entity has no amount only when it has no contracts. The list pages say it too. */
export const ENTITY_ABSENT: ResultTable["absent"] = { valor_eur: "sem contratos" };
const BUYER_COLUMNS: OpenColumn[] = [
  { key: "adjudicante", label: "Adjudicante", type: "text" },
  { key: "nif", label: "NIF", type: "identifier" },
  { key: "entidades", label: "Entidades declaradas contratadas", type: "count" },
];
/** In its list a buyer has the value of its contracts too. */
export const BUYER_LIST_COLUMNS: OpenColumn[] = [...BUYER_COLUMNS, { key: "valor_eur", label: "Valor adjudicado", type: "eur" }];
export const buyerListRow = ([nif, name, valueEUR, entities]: SearchIndex["b"][number]): OpenRow => ({
  cells: { adjudicante: name, nif: publicNif(nif), entidades: entities, valor_eur: valueEUR },
  hrefs: { adjudicante: `/adjudicantes/${nif}/` },
});
const CONTRACT_COLUMNS: OpenColumn[] = [
  { key: "contrato", label: "Contrato BASE", type: "identifier" },
  { key: "data", label: "Data do contrato", type: "date" },
  { key: "adjudicante", label: "Adjudicante", type: "text" },
  { key: "fornecedoras", label: "Fornecedora", type: "text" },
  { key: "dados", label: "Data dos dados", type: "date" },
];

const holderRow = (r: HolderRecord): ProtectedRow => ({
  cells: { holder: r.name, holderId: String(r.id), office: r.office?.trim() || null, link: r.link, entities: r.links, suppliers: r.suppliers },
  hrefs: { holder: hrefOf(r) },
});
const entityRow = (axis: Axis) => (r: EntityRecord): OpenRow => ({
  cells: {
    entidade: r.name, nif: r.nif, ligacao: r.link, titulares: r.links, contratos: r.contracts,
    por_ano: r.contracts > 0 ? yearCounts(r.byYear, axis) : null,
    valor_eur: r.amount,
  },
  hrefs: { entidade: hrefOf(r) },
});
const buyerRow = (r: BuyerRecord): OpenRow => ({ cells: { adjudicante: r.name, nif: r.nif, entidades: r.links }, hrefs: { adjudicante: hrefOf(r) } });
const contractRow = (r: ContractRecord): OpenRow => ({
  cells: { contrato: String(r.id), data: r.date, adjudicante: r.name === NO_BUYER ? null : r.name, fornecedoras: r.suppliers.join(" · "), dados: r.dataDate },
  hrefs: { contrato: hrefOf(r) },
});
const caseRow = (r: CaseRecord): ProtectedRow => ({
  cells: { case: r.name, holder: r.holder, entity: r.entity, extractedDate: r.date },
  hrefs: { case: hrefOf(r) },
});
const declarationRow = (r: DeclarationRecord): ProtectedRow => ({
  cells: { declarationId: String(r.id), holder: r.name, holderId: String(r.holderId) },
  hrefs: { declarationId: hrefOf(r), holder: `/politicos/${r.holderId}/` },
});

/** `axis` is the years of the contracts, first and last. */
export function resultTable(type: Type, hits: Rows, axis: Axis): ResultTable {
  const notes = hits.map((h) => h.why);
  switch (type) {
    case "p":
      return {
        scope: "person", notes, rows: recordsOf<HolderRecord>(hits).map(holderRow),
        columns: [field("holder"), field("holderId"), field("office"), field("link"), field("entities"), field("suppliers")],
        absent: { office: "Cargo não indicado", link: "sem entidades com contratos" },
      };
    case "e":
      return { scope: "organisation", notes, columns: ENTITY_COLUMNS, rows: recordsOf<EntityRecord>(hits).map(entityRow(axis)), absent: ENTITY_ABSENT };
    case "b":
      return { scope: "organisation", notes, columns: BUYER_COLUMNS, rows: recordsOf<BuyerRecord>(hits).map(buyerRow), absent: {} };
    case "k":
      return { scope: "organisation", notes, columns: CONTRACT_COLUMNS, rows: recordsOf<ContractRecord>(hits).map(contractRow), absent: { data: "sem data de assinatura", adjudicante: NO_BUYER } };
    case "c":
      return { scope: "case", notes, columns: [field("case"), field("holder"), field("entity"), field("extractedDate")], rows: recordsOf<CaseRecord>(hits).map(caseRow), absent: {} };
    case "d":
      return { scope: "declaration", notes, columns: [field("declarationId"), field("holder"), field("holderId")], rows: recordsOf<DeclarationRecord>(hits).map(declarationRow), absent: {} };
  }
}

/** Counts in words. No imports: the browser scripts reach this file through lib/ui.ts. */

export const number = (n: number): string => n.toLocaleString("pt-PT");

/** "1 contrato", "364 contratos". */
export const contracts = (n: number): string => `${number(n)} ${n === 1 ? "contrato" : "contratos"}`;

/** "do 1 contrato", "dos 364 contratos". */
export const ofContracts = (n: number): string => `${n === 1 ? "do" : "dos"} ${contracts(n)}`;

/** «1 linha», «8 286 linhas». */
export const counted = (n: number, one: string, many: string): string => `${number(n)} ${n === 1 ? one : many}`;

/**
 * Said wherever the contracts of an entity as supplier are counted by year. BASE files a contract
 * under a year even when it gives no signing date. No full stop: it also ends the scope of an export.
 */
export const FILING_YEAR = "Os contratos por ano contam-se pelo ano de registo no Portal BASE, que existe mesmo quando falta a data de assinatura";

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "2026-12-05" → "5 dez 2026"; also accepts YYYY-MM and YYYY. */
export function dateInWords(date: string): string {
  const [year, month, day] = date.split("-");
  return [day && Number(day), month && MONTHS[Number(month) - 1], year].filter(Boolean).join("\u00a0");
}

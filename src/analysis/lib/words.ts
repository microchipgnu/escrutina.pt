/** Counts in words. No imports: the browser scripts reach this file through lib/ui.ts. */

export const number = (n: number): string => n.toLocaleString("pt-PT");

/** "1 contrato", "364 contratos". */
export const contracts = (n: number): string => `${number(n)} ${n === 1 ? "contrato" : "contratos"}`;

/** "do 1 contrato", "dos 364 contratos". */
export const ofContracts = (n: number): string => `${n === 1 ? "do" : "dos"} ${contracts(n)}`;

/** «1 linha», «8 286 linhas». */
export const counted = (n: number, one: string, many: string): string => `${number(n)} ${n === 1 ? one : many}`;

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "2026-12-05" → "5 dez 2026"; also accepts YYYY-MM and YYYY. */
export function dateInWords(date: string): string {
  const [year, month, day] = date.split("-");
  return [day && Number(day), month && MONTHS[Number(month) - 1], year].filter(Boolean).join("\u00a0");
}

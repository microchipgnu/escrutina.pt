/**
 * Presentation helpers for the explorer UI. Pure functions only —
 * data loading stays in data.ts.
 */

import { AMOUNT_NOT_SHOWN } from "../../../src/analysis/lib/nif";
import { isReversed, REVERSED_NOTE } from "../../../src/analysis/lib/overlap";
import type { YearCounts } from "../../../src/analysis/lib/person-guard";
import { contracts } from "../../../src/analysis/lib/words.ts";

export type BadgeVariant = "ok" | "warn" | "danger" | "info" | "purple" | "neutral";

/** Compact label for tight table cells. */
export function shortProcedure(procedureType: string | null | undefined): string {
  const t = procedureType ?? "—";
  const lower = t.toLowerCase();
  if (lower.includes("ajuste direto")) return "Ajuste Direto";
  if (lower.includes("consulta prévia") || lower.includes("consulta previa"))
    return "Consulta Prévia";
  if (lower.startsWith("concurso público") || lower.startsWith("concurso publico"))
    return "Concurso Público";
  if (lower.includes("concurso limitado")) return "Concurso Limitado";
  return t.length > 28 ? t.slice(0, 26) + "…" : t;
}

/** "€30,1 M" style for tight cells. Full values keep data.ts formatEUR. */
export function formatCompactEUR(n: number | null | undefined): string {
  if (n == null) return "—";
  return new Intl.NumberFormat("pt-PT", {
    style: "currency",
    currency: "EUR",
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(n);
}

export function formatCount(n: number | null | undefined): string {
  if (n == null) return "—";
  return new Intl.NumberFormat("pt-PT").format(n);
}

export function formatPct(fraction: number | null | undefined): string {
  if (fraction == null || !isFinite(fraction)) return "—";
  return new Intl.NumberFormat("pt-PT", {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(fraction);
}

/** One decimal; a part too small for it is said to be small, not zero. */
export function formatShare(share: number | null | undefined): string {
  return share != null && share > 0 && share < 0.0005 ? `<\u00a0${formatPct(0.001)}` : formatPct(share);
}

export { baseContractUrl, baseEntitySearchUrl } from "../../../src/analysis/lib/base-links.ts";
export { contracts, ofContracts } from "../../../src/analysis/lib/words.ts";

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "2026-12-05" → "5 dez 2026"; also accepts YYYY-MM and YYYY. */
export function formatDataDate(date: string): string {
  const [year, month, day] = date.split("-");
  return [day && Number(day), month && MONTHS[Number(month) - 1], year]
    .filter(Boolean)
    .join("\u00a0");
}

/** «1 mai 2015 a 15 out 2021», with a missing or impossible end said in words; empty without a start. */
export function formatSpan({ start, end }: { start: string | null; end: string | null }): string {
  if (!start) return "";
  if (!end) return `desde ${formatDataDate(start)}, sem data de fim declarada`;
  return `${formatDataDate(start)} a ${formatDataDate(end)}${isReversed({ start, end }) ? ` · ${REVERSED_NOTE}` : ""}`;
}

/** Whole euros, or cents when there are any. */
export function formatExactEUR(n: number): string {
  return new Intl.NumberFormat("pt-PT", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
  }).format(n);
}

/** Text of a table cell. */
export function formatCell(type: string, value: string | number | null | undefined): string {
  if (value == null) return "—";
  if (value === AMOUNT_NOT_SHOWN) return value;
  if (type === "count") return formatCount(value as number);
  if (type === "eur") return formatExactEUR(value as number);
  if (type === "share") return formatShare(value as number);
  if (type === "date") return formatDataDate(value as string);
  return String(value);
}

/** What sorting reads: an amount that is not shown goes last, with those that are missing. */
export const sortValue = (value: string): string => (value === AMOUNT_NOT_SHOWN ? "" : value);

export const isNumeric = (type: string): boolean => ["count", "eur", "share"].includes(type);

export const SPARK_HEIGHT = 22;

/** Contracts per year without axis: the bars, in percent of the width, and the series in words. */
export function sparkline({ from, to, counts }: YearCounts) {
  const max = Math.max(...counts);
  const total = counts.reduce((sum, n) => sum + n, 0);
  const step = 100 / counts.length;
  return {
    label:
      `${from}–${to}: ${contracts(total)}` + (max > 0 ? `, máximo de ${formatCount(max)} em ${from + counts.indexOf(max)}` : ""),
    bars: counts.flatMap((n, i) => (n > 0
      ? [{ year: from + i, x: `${(i + 0.12) * step}%`, y: (1 - n / max) * (SPARK_HEIGHT - 2), width: `${0.76 * step}%`, height: (n / max) * (SPARK_HEIGHT - 2) }]
      : [])),
  };
}

export const DISCLAIMER =
  "Uma ligação declarada e um contrato da mesma entidade podem coexistir sem qualquer irregularidade: " +
  "a coincidência não constitui, por si, indício de ilegalidade.";

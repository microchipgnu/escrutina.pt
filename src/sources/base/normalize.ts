/**
 * Normalize a raw BASE contratos XLSX row into our canonical Contrato record.
 *
 * The XLSX ships "NIF - Name" compound strings for buyer/supplier/competitor.
 * Names themselves can contain " - " (e.g. "Oasipor - Importação e Exportação"),
 * so we anchor the parser on the leading 9-digit NIF.
 *
 * HTML entities (`&amp;`, `&quot;`, …) appear in names and are decoded.
 */

import type { Entity } from "@/core/types";

const HTML_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&nbsp;": " ",
};

export function decodeEntities(s: string): string {
  return s
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (m) => HTML_ENTITIES[m] ?? m)
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, d) => String.fromCodePoint(parseInt(d, 16)));
}

/** "NIF - Name" → { nif, name }. Tolerates missing spaces around the hyphen. */
export function parseNifName(raw: string | null | undefined): Entity | null {
  if (!raw) return null;
  const s = decodeEntities(String(raw)).trim();
  const m = s.match(/^(\d{9})\s*-\s*(.+?)\s*$/s);
  if (!m) return null;
  return { nif: m[1]!, name: m[2]! };
}

/**
 * Parse multi-entity strings like `adjudicatarios` and `concorrentes`.
 * Entities may be separated by newlines, semicolons, or just sit back-to-back.
 * We split by newline first; fall back to scanning for every 9-digit NIF.
 */
export function parseNifNameList(raw: string | null | undefined): Entity[] {
  if (!raw) return [];
  const text = decodeEntities(String(raw));
  const byLine = text
    .split(/[\r\n;]+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const out: Entity[] = [];
  const seen = new Set<string>();
  for (const line of byLine) {
    const parsed = parseNifName(line);
    if (parsed && !seen.has(parsed.nif)) {
      seen.add(parsed.nif);
      out.push(parsed);
    }
  }
  // Fallback: if splitting failed (no newlines) but there are still multiple
  // 9-digit NIFs in the raw string, pick them up by position.
  if (out.length <= 1 && /\d{9}.+\d{9}/.test(text)) {
    const re = /(\d{9})\s*-\s*([^\n\r;]*?)(?=\s*\d{9}\s*-|\s*$)/gs;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const nif = m[1]!;
      const name = m[2]!.trim();
      if (!name || seen.has(nif)) continue;
      seen.add(nif);
      out.push({ nif, name });
    }
  }
  return out;
}

export function toIsoDate(v: unknown): string | null {
  if (v === null || v === undefined || v === "" || v === "NULL") return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.valueOf())) return null;
    return v.toISOString();
  }
  const d = new Date(String(v));
  if (Number.isNaN(d.valueOf())) return null;
  return d.toISOString();
}

export function toNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === "" || v === "NULL") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

export function toString(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = decodeEntities(String(v)).trim();
  if (s === "" || s === "NULL") return null;
  return s;
}

export function toBool(v: unknown): boolean | null {
  if (v === null || v === undefined || v === "" || v === "NULL") return null;
  const s = String(v).trim().toLowerCase();
  if (s === "sim" || s === "true" || s === "1") return true;
  if (s === "não" || s === "nao" || s === "false" || s === "0") return false;
  return null;
}

/**
 * Identity of the human behind an EpT holder record.
 *
 * EpT issues a holderId per *titularidade*, not per person, so someone holding
 * two offices has two holder files carrying overlapping declaration IDs. Left
 * alone they emit duplicate leads, rank as two identical (politico × company)
 * pairs, and render as duplicate rows on the site. Consumers collapse them on
 * this key and keep the union of their declarations.
 *
 * NIF alone is not safe to collapse on: the register contains a NIF shared by
 * two unmistakably different people (a source-side error), and merging those
 * would attribute one politician's declared interests to another. Requiring the
 * name to match too costs nothing — every genuine duplicate carries an
 * identical name — and refuses the bad merge.
 */

import type { Politico as PoliticoT } from "@/core/types";

export function normalizeName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function personKeyOf(p: PoliticoT): string {
  return p.nif ? `nif:${p.nif}::${normalizeName(p.name)}` : `holder:${p.holderId}`;
}

/** Of several records for one person, prefer the fullest; tie-break for stability. */
export function canonicalRecord(records: PoliticoT[]): PoliticoT {
  return records.reduce((best, r) => {
    if (r.declarations.length !== best.declarations.length) {
      return r.declarations.length > best.declarations.length ? r : best;
    }
    return r.holderId < best.holderId ? r : best;
  });
}

/**
 * Shared decoding of politico↔company links out of EpT declaration lists.
 *
 * Two consumers, two shapes:
 *   - `collectNifEntries`   → join-base-politicos.ts: every NIF a politico is
 *     tied to (personal top-level NIF + declared company NIFs), with the raw
 *     declared context attached. Company NIFs are 9-digit validated.
 *   - `collectDeclaredLinks` → findings.ts / build-rollups.ts: the declared
 *     links for a specific company NIF, with numeric decoding of the
 *     shareholding percent (col5) and declared social value.
 *
 * Both rely on the template map in src/sources/ept/list-templates.ts.
 */

import type { Politico as PoliticoT } from "@/core/types";
import {
  COMPANY_NIF_TEMPLATES,
  LIST_TEMPLATES,
  type TemplateKind,
} from "@/sources/ept/list-templates";

export interface NifEntry {
  politico: PoliticoT;
  source: "top_level_nif" | "declared_activity" | "declared_shareholding" | "declared_support" | "declared_other_activity";
  declaredContext?: {
    kind: TemplateKind;
    templateLabel: string;
    declaredEntityName: string | null;
    declaredRole: string | null;
    declaredStartDate: string | null;
    declaredEndDate: string | null;
    declaredValue: string | null;
    declarationId: number;
  };
}

export const SOURCE_BY_KIND: Record<TemplateKind, NifEntry["source"]> = {
  activities: "declared_activity",
  shareholdings: "declared_shareholding",
  supports_benefits: "declared_support",
  other_activities: "declared_other_activity",
  real_estate: "top_level_nif",
  joint_property_co_owners: "top_level_nif",
  other_situations: "top_level_nif",
};

export function nineDigit(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return /^\d{9}$/.test(s) ? s : null;
}

export function collectNifEntries(politico: PoliticoT): Array<{ nif: string; entry: NifEntry }> {
  const out: Array<{ nif: string; entry: NifEntry }> = [];

  if (politico.nif) {
    out.push({ nif: politico.nif, entry: { politico, source: "top_level_nif" } });
  }

  for (const decl of politico.content) {
    for (const row of decl.lists) {
      const template = LIST_TEMPLATES[row.templateUuid];
      if (!template?.nifCol) continue;
      if (!COMPANY_NIF_TEMPLATES.includes(row.templateUuid as never)) continue;

      const nif = nineDigit(row.cells[template.nifCol]);
      if (!nif) continue;

      const nameVal = template.entityNameCol ? row.cells[template.entityNameCol] : null;
      const roleVal = template.roleCol ? row.cells[template.roleCol] : null;
      const startVal = template.startDateCol ? row.cells[template.startDateCol] : null;
      const endVal = template.endDateCol ? row.cells[template.endDateCol] : null;
      const valueVal = template.valueCol ? row.cells[template.valueCol] : null;

      out.push({
        nif,
        entry: {
          politico,
          source: SOURCE_BY_KIND[template.kind],
          declaredContext: {
            kind: template.kind,
            templateLabel: template.label,
            declaredEntityName: nameVal !== null && nameVal !== undefined ? String(nameVal).trim() : null,
            declaredRole: roleVal !== null && roleVal !== undefined ? String(roleVal).trim() : null,
            declaredStartDate: startVal !== null && startVal !== undefined ? String(startVal).trim() : null,
            declaredEndDate: endVal !== null && endVal !== undefined ? String(endVal).trim() : null,
            declaredValue: valueVal !== null && valueVal !== undefined ? String(valueVal).trim() : null,
            declarationId: decl.declarationId,
          },
        },
      });
    }
  }
  return out;
}

export interface DeclaredLink {
  kind: "activity" | "shareholding" | "support" | "other_activity";
  declarationId: number;
  declaredEntityName: string | null;
  declaredRole: string | null;
  declaredStartDate: string | null;
  declaredEndDate: string | null;
  declaredSocialValueEUR: number | null;
  declaredSharePercent: number | null;
}

export function parseNumeric(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
}

/**
 * Decode every declared company link of a politico, grouped by the (trimmed)
 * NIF string as it appears in the declaration cell. Same decoding rules as
 * `collectDeclaredLinks` — that function is a filtered view of this one.
 */
export function collectDeclaredLinksByNif(politico: PoliticoT): Map<string, DeclaredLink[]> {
  const out = new Map<string, DeclaredLink[]>();
  for (const decl of politico.content) {
    for (const row of decl.lists) {
      const tpl = LIST_TEMPLATES[row.templateUuid];
      if (!tpl?.nifCol) continue;
      if (!COMPANY_NIF_TEMPLATES.includes(row.templateUuid as never)) continue;
      const nif = String(row.cells[tpl.nifCol] ?? "").trim();
      if (!nif) continue;

      const nameVal = tpl.entityNameCol ? row.cells[tpl.entityNameCol] : null;
      const roleVal = tpl.roleCol ? row.cells[tpl.roleCol] : null;
      const startVal = tpl.startDateCol ? row.cells[tpl.startDateCol] : null;
      const endVal = tpl.endDateCol ? row.cells[tpl.endDateCol] : null;
      const valueVal = tpl.valueCol ? row.cells[tpl.valueCol] : null;
      // Shareholding list: col5 is share percent.
      const sharePct =
        tpl.kind === "shareholdings" ? parseNumeric(row.cells["col5"]) : null;

      const kindMap: Record<string, DeclaredLink["kind"]> = {
        activities: "activity",
        shareholdings: "shareholding",
        supports_benefits: "support",
        other_activities: "other_activity",
      };
      const kind = kindMap[tpl.kind];
      if (!kind) continue;

      const link: DeclaredLink = {
        kind,
        declarationId: decl.declarationId,
        declaredEntityName: nameVal ? String(nameVal).trim() : null,
        declaredRole: roleVal ? String(roleVal).trim() : null,
        declaredStartDate: startVal ? String(startVal).trim() : null,
        declaredEndDate: endVal ? String(endVal).trim() : null,
        declaredSocialValueEUR: parseNumeric(valueVal),
        declaredSharePercent: sharePct,
      };
      const arr = out.get(nif) ?? [];
      arr.push(link);
      out.set(nif, arr);
    }
  }
  return out;
}

export function collectDeclaredLinks(politico: PoliticoT, companyNif: string): DeclaredLink[] {
  return collectDeclaredLinksByNif(politico).get(companyNif) ?? [];
}

/**
 * Shared A/B/C tier classification for politico × company pairs.
 *
 * Tiers (as defined by rank-leads.ts):
 *   A — politico declared shareholding in the company (strongest signal)
 *   B — politico declared activity with director-level role keyword
 *   C — other activities / supports / employee-level activities
 *
 * The classifier works on the `NifEntry.source` strings emitted by
 * lib/declared-links.ts ("declared_shareholding", "declared_activity", …).
 */

export const DIRECTOR_ROLE_RE =
  /\b(admin|administrador|administradora|gerente|presid|presidente|diretor|diretora|s[óo]cio|s[óo]cia|CEO|vogal|fundador|cofundador|dono|propriet[aá]ri)/i;

export type Tier = "A" | "B" | "C";

export function hasDirectorRole(roles: Iterable<string>): boolean {
  for (const r of roles) {
    if (DIRECTOR_ROLE_RE.test(r)) return true;
  }
  return false;
}

/**
 * Classify one politico × company pair. `nifSources` are the declared-link
 * source tags for this pair; `declaredRoles` every role text declared for it.
 * The three tiers partition the space: filtering by tier reproduces the
 * original rank-leads tier buckets exactly.
 */
export function classifyTier(
  nifSources: ReadonlySet<string>,
  declaredRoles: ReadonlySet<string>,
): Tier {
  if (nifSources.has("declared_shareholding")) return "A";
  if (
    (nifSources.has("declared_activity") || nifSources.has("declared_other_activity")) &&
    hasDirectorRole(declaredRoles)
  ) {
    return "B";
  }
  return "C";
}

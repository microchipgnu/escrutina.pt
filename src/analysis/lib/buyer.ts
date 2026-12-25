/**
 * What the page of a buyer says of its tracked contracts: those with entities
 * declared by holders. Priced rows never name a holder, and the pairs of holder
 * and entity never carry an amount.
 */
import { byLargest, shareRows, type Amount, type Measure, type Part, type ShareRow } from "./explorer.ts";
import { amountOf, isPersonalNif, publicNif } from "./nif.ts";
import { field, LINK_LABELS, linkLabel, UNCLASSIFIED_LINK, type LinkLabel, type ProtectedRow } from "./person-guard.ts";
import type { BuyerRollup } from "./publication.ts";

type Tracked = BuyerRollup["tracked"];

/** Which local pages exist: a link is made only to one of these. */
export interface Pages {
  entity: ReadonlySet<string>;
  holder: ReadonlySet<number>;
}

/** The address of an entity carries its number, so a sole trader has no link. */
const entityHref = (nif: string, pages: Pages): string | undefined =>
  publicNif(nif) && pages.entity.has(nif) ? `/empresas/${nif}/` : undefined;

/* ──────────── Years ──────────── */

/** Years are of signature. What has no signing date is in the total and in no year. */
export function buyerYears({ contractCount, totalValueEUR, perYear }: Tracked) {
  const series = perYear.map(([year, count, valueEUR]) => ({ year, count, valueEUR }));
  const count = series.reduce((n, y) => n + y.count, 0);
  const cents = series.reduce((n, y) => n + Math.round(y.valueEUR * 100), 0);
  const undated: Amount = { count: contractCount - count, valueEUR: (Math.round(totalValueEUR * 100) - cents) / 100 };
  if (undated.count < 0 || (undated.count === 0 && undated.valueEUR !== 0)) throw new Error("adjudicante: os anos não cabem no total");
  return {
    series,
    dated: { count, valueEUR: cents / 100 } as Amount,
    undated,
    /** Years with contracts whose net value leaves no bar. */
    withoutBar: series.filter((y) => y.count > 0 && y.valueEUR <= 0).map((y) => y.year),
  };
}

/* ──────────── Entities ──────────── */

const parts = ({ companies }: Tracked, pages: Pages) =>
  companies.map((c) => ({ nif: c.nif, name: c.name, count: c.contractCount, valueEUR: c.totalValueEUR, href: entityHref(c.nif, pages), link: linkLabel(c.tier) }));

/** With a personal number among the entities they are only counted: the other parts would give its amount away. */
export const shareMeasures = ({ companies }: Tracked): Measure[] => (companies.some((c) => isPersonalNif(c.nif)) ? ["contratos"] : ["valor", "contratos"]);

/** The five with most contracts and all the others, against the whole of `tracked`. */
export function buyerShares(tracked: Tracked, measure: Measure, pages: Pages) {
  if (!shareMeasures(tracked).includes(measure)) throw new Error("adjudicante: valor junto de um número pessoal");
  const whole = { count: tracked.contractCount, valueEUR: tracked.totalValueEUR, distinct: tracked.companies.length };
  const noun = {
    key: "entidade",
    label: "Entidade declarada",
    rest: (n: number) => (n === 1 ? "Outra entidade declarada" : `Outras ${n} entidades declaradas`),
    last: "a restante",
  };
  const shares = shareRows(parts(tracked, pages) as Part[], whole, measure, noun, "contratos");
  const rows = shares.rows.map((row, i): ShareRow =>
    row.rest || publicNif(row.key) ? row : { ...row, key: `linha-${i + 1}`, cells: { ...row.cells, nif: null } });
  return { ...shares, rows };
}

/** Every entity, in the order of the chart. */
export function buyerEntities(tracked: Tracked, pages: Pages) {
  return parts(tracked, pages).sort(byLargest("contratos")).map(({ nif, name, count, valueEUR, href, link }) => ({
    cells: { entity: name, nif: publicNif(nif), link, contratos: count, valor_eur: amountOf(nif, valueEUR) },
    ...(href && { hrefs: { entity: href } }),
  }));
}

/* ──────────── Holders ──────────── */

export const PAIR_COLUMNS = [field("holder"), field("holderId"), field("entity"), field("nif"), field("link")];

export interface PairRow extends ProtectedRow {
  cells: { holder: string; holderId: string; entity: string; nif: string | null; link: LinkLabel };
}

/** One row per holder and entity, however many declarations say it. By name of the holder. */
export function buyerPairs({ companies, holders }: Tracked, pages: Pages): PairRow[] {
  const entities = new Map(companies.map((c) => [c.nif, c]));
  const pairs = holders.flatMap(({ nif, holders: named }) => {
    const entity = entities.get(nif);
    if (!entity) throw new Error("adjudicante: titular de uma entidade sem contratos");
    return [...new Map(named.map((h) => [h.holderId, h])).values()].map((holder) => ({ holder, entity }));
  });
  return pairs
    .sort((a, b) =>
      a.holder.name.localeCompare(b.holder.name, "pt") || a.holder.holderId - b.holder.holderId ||
      a.entity.name.localeCompare(b.entity.name, "pt") || (a.entity.nif < b.entity.nif ? -1 : 1))
    .map(({ holder, entity }) => {
      const href = entityHref(entity.nif, pages);
      return {
        cells: {
          holder: holder.name,
          holderId: String(holder.holderId),
          entity: entity.name,
          nif: publicNif(entity.nif),
          link: linkLabel(entity.tier),
        },
        hrefs: {
          ...(pages.holder.has(holder.holderId) && { holder: `/politicos/${holder.holderId}/` }),
          ...(href && { entity: href }),
        },
      };
    });
}

/** Link classes offered as filters: the three, and the unclassified when there are any. */
export function linkFilters(rows: readonly { cells: { link: string } }[]) {
  const count = (label: LinkLabel) => rows.filter((r) => r.cells.link === label).length;
  return [...Object.entries(LINK_LABELS), ["N", UNCLASSIFIED_LINK] as const]
    .map(([code, label]) => ({ code, label, count: count(label) }))
    .filter(({ code, count: n }) => code !== "N" || n > 0);
}

/**
 * Holders and pairs of each selection, counted apart: a holder with three of the
 * entities is one holder and three pairs. The empty link is every class.
 */
export function pairScopes(pairs: readonly PairRow[]): { link: LinkLabel | ""; holders: number; pairs: number }[] {
  const links = ["", ...Object.values(LINK_LABELS), UNCLASSIFIED_LINK] as const;
  return links.map((link) => {
    const own = pairs.filter((p) => !link || p.cells.link === link);
    return { link, holders: new Set(own.map((p) => p.cells.holderId)).size, pairs: own.length };
  });
}

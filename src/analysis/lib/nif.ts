/**
 * Which tax numbers may be shown. No imports: every part of the site that
 * writes a number, in the build or in the browser, asks here.
 */

/** Numbers of natural persons, of non-resident persons and of undivided estates, and the former sole traders. */
export const isPersonalNif = (nif: string): boolean => /^(?:[1-4]|7[045]|8)/.test(nif);

/** The number when it may be shown; null for a personal one and for what does not start with 5 to 9. */
export const publicNif = (nif: string | null | undefined): string | null =>
  nif && /^[5-9]\d{8}$/.test(nif) && !isPersonalNif(nif) ? nif : null;

/** Whoever has a personal number counts as a person: this goes in the place of an amount. */
export const AMOUNT_NOT_SHOWN = "valor não mostrado";

/** What a row of `nif` may say of an amount. One that is not known stays unknown. */
export const amountOf = (nif: string | null | undefined, amount: number | null): number | typeof AMOUNT_NOT_SHOWN | null =>
  amount !== null && nif && isPersonalNif(nif) ? AMOUNT_NOT_SHOWN : amount;

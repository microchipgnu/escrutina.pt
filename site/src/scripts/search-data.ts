/** The static files of the search: each is read when first asked for, once per page. */
import { checkSearchIndex } from "../../../src/analysis/lib/search-suggestions";

export interface Reader<T> {
  read(snapshotDate: string): Promise<T>;
  /** What was read is not usable: the next reading asks for it again. */
  forget(): void;
}

/** `check` throws on anything but a whole file of the day of the page. */
export function reader<T>(path: string, check: (raw: unknown, snapshotDate: string) => T): Reader<T> {
  let request: Promise<T> | null = null;
  const forget = () => (request = null);
  return {
    forget,
    read(snapshotDate) {
      // Revalidated, or a retry could be answered with the same outdated copy.
      request ??= fetch(path, { cache: "no-cache" })
        .then((response) => {
          if (!response.ok) throw new Error(`${path}: ${response.status}`);
          return response.json();
        })
        .then((raw) => check(raw, snapshotDate))
        .catch((error) => {
          forget();
          throw error;
        });
      return request;
    },
  };
}

export const searchIndex = reader("/search-index.json", checkSearchIndex);

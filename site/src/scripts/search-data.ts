/** The two files of the search, one reading of each for everyone in the page who asks. */
import { checkContracts, checkExplorer, type ExplorerIndex } from "../../../src/analysis/lib/search-files";
import { checkSearchIndex, suggestionIndex, type SuggestionIndex } from "../../../src/analysis/lib/search-suggestions";
import { reader } from "./reader";

export const searchIndex = reader("/search-index.json", (raw, snapshotDate) => {
  const index = checkSearchIndex(raw, snapshotDate);
  // Without the explorer it still answers in the search box, but not on the results page.
  const whole: ExplorerIndex | null = "explorer" in index ? checkExplorer(index) : null;
  let made: SuggestionIndex | null = null;
  return { whole, suggestions: () => (made ??= suggestionIndex(index)) };
});

export const contractsFile = reader("/search-contracts.json", checkContracts);

/**
 * The index with all that the explorer needs, for the years of the page. What
 * is not is kept by nobody; if it was a reading of someone else, such as the
 * search box, the file is asked for once more before giving up.
 */
export async function readExplorer(day: string, [from, to]: readonly [number, number]): Promise<ExplorerIndex> {
  const held = searchIndex.held();
  const { whole } = await searchIndex.read(day);
  if (whole && whole.explorer.entities.every((e) => e.byYear.every(([year]) => year >= from && year <= to))) return whole;
  searchIndex.forget();
  if (held) return readExplorer(day, [from, to]);
  throw new Error("índice sem os dados desta página");
}

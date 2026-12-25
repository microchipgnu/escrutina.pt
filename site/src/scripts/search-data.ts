/** The search index, one reading for the search box and the results page. */
import { checkExplorer, type ExplorerIndex } from "../../../src/analysis/lib/search-files";
import { checkSearchIndex, suggestionIndex, type SuggestionIndex } from "../../../src/analysis/lib/search-suggestions";
import { reader } from "./reader";

export const searchIndex = reader("/search-index.json", (raw, snapshotDate) => {
  const index = checkSearchIndex(raw, snapshotDate);
  // Without the explorer it still answers in the search box, but not on the results page.
  const whole: ExplorerIndex | null = "explorer" in index ? checkExplorer(index) : null;
  let made: SuggestionIndex | null = null;
  return { whole, suggestions: () => (made ??= suggestionIndex(index)) };
});

/**
 * Search box: WAI-ARIA 1.2 combobox with a listbox. Focus never leaves the
 * input. `active` alone decides the highlight, aria-activedescendant, the
 * announcement and what Enter opens, so they cannot disagree.
 */
import { suggest, type Suggestion, type SuggestionIndex } from "../../../src/analysis/lib/search-suggestions";
import { formatDataDate } from "../lib/ui";
import { searchIndex } from "./search-data";

const LOADING_DELAY_MS = 150;
const MAX_HEIGHT = 420;

const FAILED = "Não foi possível ler o índice de pesquisa.";

const loadIndex = async (snapshotDate: string): Promise<SuggestionIndex> => (await searchIndex.read(snapshotDate)).suggestions();

/** Asked on the search box; the search page answers it in place. */
export const SEARCH_EVENT = "pesquisar";

function resultsAddress(query: string): string {
  const q = query.trim();
  return q ? `/pesquisa/?q=${encodeURIComponent(q)}` : "/pesquisa/";
}

function optionId(suggestion: Suggestion): string {
  return `pesquisa-${suggestion.key}`;
}

function optionElement(suggestion: Suggestion): HTMLAnchorElement {
  const option = document.createElement("a");
  option.className = "pesquisa-opcao";
  option.id = optionId(suggestion);
  option.href = suggestion.href;
  option.tabIndex = -1;
  option.setAttribute("role", "option");
  if (suggestion.kind === "externa") {
    option.target = "_blank";
    option.rel = "external noopener";
  }
  const name = document.createElement("span");
  name.className = "pesquisa-nome";
  name.textContent = suggestion.name;
  const detail = document.createElement("span");
  detail.className = "pesquisa-detalhe";
  detail.textContent = suggestion.detail;
  option.append(name, " ", detail);
  return option;
}

export function mountOmnibox(root: HTMLElement): void {
  const find = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const input = find<HTMLInputElement>("input");
  const button = find(".pesquisa-botao");
  const panel = find(".pesquisa-painel");
  const list = find(".pesquisa-lista");
  const notice = find(".pesquisa-aviso");
  const retry = find(".pesquisa-aviso button");
  const all = find<HTMLAnchorElement>(".pesquisa-todos");
  const stamp = find(".ds-fonte");
  const status = find("[role=status]");
  // Absent when the page has no data; then no index matches it.
  const snapshotDate = root.dataset.snapshot ?? "";

  let options: Suggestion[] = [];
  let active: string | null = null;
  /** Bumped by every edit and dismissal; a read holding an older one is stale. */
  let ticket = 0;
  /** The ticket of the last query asked: while it is the current one, an answer is on its way or on screen. */
  let asked = -1;

  function setActive(key: string | null): void {
    active = key;
    options.forEach((option, i) => {
      const selected = option.key === key;
      list.children[i]!.setAttribute("aria-selected", String(selected));
      if (selected) {
        input.setAttribute("aria-activedescendant", optionId(option));
        status.textContent = `${option.name}, ${option.detail}, ${i + 1} de ${options.length}`;
      }
    });
    if (key === null) {
      input.removeAttribute("aria-activedescendant");
      status.textContent = "";
    }
  }

  function activeElement(): HTMLElement | null {
    return active === null
      ? null
      : (list.children[options.findIndex((o) => o.key === active)] as HTMLElement);
  }

  /** At least half of it shows, inside both the list box and the window. */
  function isVisible(option: HTMLElement): boolean {
    const box = panel.getBoundingClientRect();
    const { top, height } = option.getBoundingClientRect();
    const middle = top + height / 2;
    return height > 0 && middle > Math.max(box.top, 0) && middle < Math.min(box.bottom, innerHeight);
  }

  function fit(): void {
    const room = (visualViewport?.height ?? innerHeight) - input.getBoundingClientRect().bottom - 14;
    panel.style.maxHeight = `${Math.max(120, Math.min(MAX_HEIGHT, room))}px`;
  }

  function clear(): void {
    setActive(null);
    options = [];
    list.replaceChildren();
    input.setAttribute("aria-expanded", "false");
    notice.hidden = true;
    all.hidden = true;
    stamp.hidden = true;
    panel.hidden = true;
  }

  function close(): void {
    ticket++;
    clear();
  }

  function showNotice(text: string, canRetry = false): void {
    clear();
    notice.querySelector("p")!.textContent = text;
    retry.hidden = !canRetry;
    notice.hidden = false;
    panel.hidden = false;
    status.textContent = text;
    fit();
  }

  function showOptions(found: Suggestion[], from: SuggestionIndex): void {
    clear();
    options = found;
    list.replaceChildren(...found.map(optionElement));
    setActive(null);
    input.setAttribute("aria-expanded", "true");
    stamp.textContent = `EpT · BASE · índice de ${formatDataDate(from.generatedAt.slice(0, 10))}`;
    stamp.hidden = false;
    panel.hidden = false;
    panel.scrollTop = 0;
    status.textContent = found.length === 1 ? "1 resultado" : `${found.length} resultados`;
    fit();
  }

  function show(from: SuggestionIndex, query: string): void {
    const found = suggest(from, query);
    if (found.length) showOptions(found, from);
    else showNotice(`Sem resultados para «${query}».`);
    // The list has the closest names; the search page looks in every record.
    all.href = resultsAddress(query);
    all.hidden = false;
  }

  async function refresh(): Promise<void> {
    const mine = ++ticket;
    const query = input.value.trim();
    if (!query) return clear();
    asked = mine;
    // Whatever is on screen answers an older query.
    clear();
    const slow = setTimeout(() => {
      if (mine === ticket) showNotice("A carregar o índice de pesquisa…");
    }, LOADING_DELAY_MS);
    try {
      const loaded = await loadIndex(snapshotDate);
      if (mine === ticket) show(loaded, query);
    } catch {
      if (mine === ticket) showNotice(FAILED, true);
    } finally {
      clearTimeout(slow);
    }
  }

  function move(key: string): boolean {
    if (!options.length) return false;
    const at = options.findIndex((o) => o.key === active);
    const last = options.length - 1;
    const next = {
      ArrowDown: at === last ? 0 : at + 1,
      ArrowUp: at <= 0 ? last : at - 1,
      Home: 0,
      End: last,
    }[key];
    if (next === undefined) return false;
    list.children[next]!.scrollIntoView({ block: "nearest" });
    setActive(options[next]!.key);
    return true;
  }

  function enter(): void {
    const target = activeElement();
    const open = target && isVisible(target) ? target : null;
    // Before close(), which empties the list.
    open?.click();
    close();
  }

  // What is on screen, or about to be, came from an index that was refused.
  searchIndex.onForget(() => {
    if (asked !== ticket) return;
    asked = ++ticket;
    showNotice(FAILED, true);
  });

  input.addEventListener("input", () => void refresh());
  input.addEventListener("keydown", (event) => {
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.key === "Enter") {
      event.preventDefault();
      enter();
    } else if (event.key === "Escape") {
      if (!panel.hidden) event.preventDefault();
      // Even with nothing on screen yet: a read may be about to open the list.
      close();
    } else if (move(event.key)) {
      event.preventDefault();
    } else if (event.key === "ArrowDown" && panel.hidden) {
      event.preventDefault();
      void refresh();
    }
  });
  input.addEventListener("focus", () => {
    loadIndex(snapshotDate).catch(() => {
      // Reported when there is a query to answer.
    });
    void refresh();
  });
  input.addEventListener("click", () => {
    if (panel.hidden) void refresh();
  });
  retry.addEventListener("click", () => {
    if (document.activeElement === input) void refresh();
    else input.focus();
  });
  button.addEventListener("click", () => {
    close();
    if (root.dispatchEvent(new CustomEvent(SEARCH_EVENT, { cancelable: true }))) location.assign(resultsAddress(input.value));
  });
  // Pressing anywhere in the panel keeps focus in the input.
  panel.addEventListener("mousedown", (event) => event.preventDefault());
  root.addEventListener("focusout", (event) => {
    if (!root.contains(event.relatedTarget as Node | null)) close();
  });
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && event.target !== input) {
      if (!panel.hidden) input.focus();
      close();
    }
  });

  const dropHidden = () => {
    const element = activeElement();
    if (element && !isVisible(element)) setActive(null);
  };
  document.addEventListener("scroll", dropHidden, { capture: true, passive: true });
  window.addEventListener("resize", () => {
    if (panel.hidden) return;
    fit();
    dropHidden();
  });
  window.addEventListener("pagehide", close);

  document.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select") || target.isContentEditable) return;
    event.preventDefault();
    input.focus();
  });
}

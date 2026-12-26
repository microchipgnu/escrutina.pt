/** Home page: the examples of the search, the moving identifiers and the recent contracts. */

function mountExamples(): void {
  const input = document.querySelector<HTMLInputElement>("[data-pesquisa] input")!;
  for (const button of document.querySelectorAll<HTMLElement>("[data-exemplo]")) {
    button.addEventListener("click", () => {
      input.value = button.dataset.exemplo!;
      input.focus();
      // The search box answers as if it had been typed: nothing is chosen.
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
}

function mountField(): void {
  for (const button of document.querySelectorAll<HTMLElement>("[data-pausar]")) {
    const field = button.closest("p")!.previousElementSibling!;
    button.addEventListener("click", () => {
      const paused = field.toggleAttribute("data-pausado");
      button.textContent = paused ? "Retomar movimento" : "Pausar movimento";
    });
  }
}

/** Rows of a preview; ds/home.css hides the same ones until this runs. */
const PREVIEW = 5;
const ALL = "todos";

function mountPreview(root: HTMLElement): void {
  const param = root.dataset.previa!;
  // Published order, from before any sorting.
  const rows = [...root.querySelectorAll<HTMLTableRowElement>("tbody tr")];
  const [more, less] = root.querySelectorAll<HTMLElement>("[data-mostra]");
  const state = root.querySelector<HTMLElement>("[data-estado]")!;
  const total = state.textContent!;

  function restore(): void {
    const all = rows.length <= PREVIEW || new URL(location.href).searchParams.get(param) === ALL;
    rows.forEach((row, i) => (row.hidden = !all && i >= PREVIEW));
    state.textContent = all ? total : `${PREVIEW} de ${total}`;
    more!.hidden = all;
    less!.hidden = !all || rows.length <= PREVIEW;
    root.dataset.pronta = "";
  }

  for (const button of [more!, less!]) {
    button.addEventListener("click", () => {
      const url = new URL(location.href);
      if (button.dataset.mostra) url.searchParams.set(param, ALL);
      else url.searchParams.delete(param);
      history.pushState(null, "", url);
      restore();
      // The button that was pressed is gone; its place goes to the other one.
      (button === more ? less : more)!.focus();
    });
  }
  window.addEventListener("popstate", restore);
  restore();
}

mountExamples();
mountField();
document.querySelectorAll<HTMLElement>("[data-previa]").forEach(mountPreview);

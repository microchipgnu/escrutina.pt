/** Pairs of holder and entity: the counts and the file follow the filter of the table. */
import { save } from "./charts";
import { FILTERED } from "./controls";

function mount(root: HTMLElement): void {
  const table = root.querySelector("[data-tabela]")!.id;
  const { header, rows } = JSON.parse(root.querySelector("[data-linhas]")!.textContent!) as { header: string; rows: [link: string, line: string][] };
  const dialog = root.querySelector("dialog")!;
  const chosen = () =>
    document.querySelector<HTMLElement>(`[data-filtro][aria-controls~="${table}"][aria-pressed=true]`)?.dataset.filtro ?? "";
  const show = () => {
    const link = chosen();
    for (const part of root.querySelectorAll<HTMLElement>("[data-ambito]")) part.hidden = part.dataset.ambito !== link;
  };

  root.addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLElement>("button");
    if (button?.matches("[data-exportar]")) dialog.showModal();
    else if (button?.matches("[data-voltar]")) dialog.close();
    else if (button?.dataset.descarregar) {
      const link = chosen();
      const lines = rows.filter(([own]) => !link || own === link).map(([, line]) => line);
      if (lines.length) save(new Blob([header, ...lines], { type: "text/csv;charset=utf-8" }), button.dataset.descarregar);
    }
  });
  document.addEventListener(FILTERED, show);
  show();
}

export function mountPairs(): void {
  document.querySelectorAll<HTMLElement>("[data-pares]").forEach(mount);
}

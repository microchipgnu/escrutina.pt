/** Pairs of holder and entity: the two counts follow the filter of the table. */
import { FILTERED, tableView } from "./controls";

function mount(root: HTMLElement): void {
  const table = root.querySelector<HTMLElement>("[data-tabela]")!;
  const show = () => {
    const link = tableView(table).filters[0]?.dataset.filtro ?? "";
    for (const part of root.querySelectorAll<HTMLElement>("[data-ambito]")) part.hidden = part.dataset.ambito !== link;
  };
  document.addEventListener(FILTERED, show);
  show();
}

export function mountPairs(): void {
  document.querySelectorAll<HTMLElement>("[data-pares]").forEach(mount);
}

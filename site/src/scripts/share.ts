/** What leaves the page: files, copied texts and the address of a view. */
import { announce, answer } from "./announce";

export function save(blob: Blob, name: string): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  announce(`Descarregado: ${name}`);
}

/** `select` leaves the text selected for the reader when the clipboard refuses. */
export async function copy(button: HTMLElement, text: string, said: { done: string; selected: string }, select: () => void): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    answer(button, said.done);
  } catch {
    select();
    announce(`Não foi possível copiar. ${said.selected}`);
  }
}

/** `manual` is the .g-ligacao beside the button: it shows the address only when it cannot be copied. */
export function copyLink(button: HTMLElement, url: string, manual: HTMLElement): Promise<void> {
  manual.hidden = true;
  return copy(button, url, { done: "Ligação copiada", selected: "A ligação ficou selecionada." }, () => {
    const input = manual.querySelector("input")!;
    manual.hidden = false;
    input.value = url;
    input.select();
  });
}

/** What a copied link may carry; each name may end in "-<group>". */
const SHARED = /^(tab|med|gt|sob|grp|rec|q|tipo|lig|com|ord|page)(-|$)/;

/** The address that shows this part of the page as it is now, also when its tab is closed. */
export function viewUrl(target: HTMLElement): URL {
  const url = new URL(location.href);
  for (const name of [...url.searchParams.keys()]) if (!SHARED.test(name)) url.searchParams.delete(name);
  // The tab of the target takes the place of one named by the fragment.
  const named = document.getElementById(url.hash.slice(1));
  const panel = target.closest<HTMLElement>("[role=tabpanel]") ?? (named?.matches("[role=tabpanel]") ? named : null);
  if (panel) url.searchParams.set(panel.closest<HTMLElement>("[data-tabs]")!.dataset.tabs!, panel.id);
  url.hash = "";
  return url;
}

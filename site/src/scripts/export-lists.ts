/**
 * What the lists and /exportar/ offer: whole lists, from the files of the
 * search, asked for only when the reader opens the panel or chooses one.
 */
import type { Dataset } from "../../../src/analysis/lib/export";
import type { ContractsFile, ExplorerIndex } from "../../../src/analysis/lib/search-files";
import { LISTS, listDataset, listedContracts, type List } from "../../../src/analysis/lib/search-export";
import { TYPE_NAMES } from "../../../src/analysis/lib/search-results";
import { OtherDayError } from "../../../src/analysis/lib/search-suggestions";
import { dateInWords } from "../../../src/analysis/lib/words";
import { tableChoice, type Choice, type Offer } from "./export-data";
import { choose, offerInstead, refresh, show } from "./export-panel";
import { contractsFile, readExplorer } from "./search-data";
import { viewUrl } from "./share";

const root = document.querySelector<HTMLElement>("[data-ficheiros-da-pesquisa]")!;
const { snapshot: day, ate: until } = root.dataset as { snapshot: string; ate: string };
const axis = root.dataset.anos!.split("-").map(Number) as [number, number];

/** A file read when a dataset asks for it, and what to say until then. */
function source<T>(name: string, read: () => Promise<T>) {
  let value: T | null = null;
  let fault: string | null = null;
  let reading = false;
  async function ask(): Promise<void> {
    if (reading) return;
    reading = true;
    fault = null;
    try {
      value = await read();
    } catch (error) {
      fault = error instanceof OtherDayError ? `O ${name} não é de ${dateInWords(day)}, a data desta página.` : `Não foi possível ler o ${name}.`;
    }
    reading = false;
    refresh();
  }
  return (use: (value: T) => { dataset: Dataset; address: string }): Offer => {
    if (value) return use(value);
    if (fault) return { waiting: `${fault} Sem ele não há linhas para exportar.`, retry: () => { void ask(); refresh(); } };
    void ask();
    return { waiting: `A ler o ${name}…` };
  };
}
const index = source<ExplorerIndex>("índice de pesquisa", () => readExplorer(day, axis));
const contracts = source<ContractsFile>("ficheiro dos contratos", () => contractsFile.read(day));

const listChoice = (list: List, address: () => string): Choice => ({
  key: list,
  group: "Listas",
  name: TYPE_NAMES[LISTS[list]],
  offer: () => index((file) => ({ dataset: listDataset(list, file, axis, { sources: ["EpT", "BASE"], date: day, until }), address: address() })),
});

const own = root.dataset.lista as List | undefined;
if (own) offerInstead(() => ({ choices: [listChoice(own, () => viewUrl(root).href)], chosen: own }));
else mountPage();

/** /exportar/: the address says what is chosen; what it does not know is no choice. */
function mountPage(): void {
  const NAME = "conjunto";
  const addressOf = (key: string) => `${location.origin}${location.pathname}?${NAME}=${key}`;
  const inPage = (key: string): Choice => {
    const table = document.querySelector<HTMLTemplateElement>(`template[data-conjunto-da-pagina=${key}]`)!.content.querySelector<HTMLElement>("[data-tabela]")!;
    return { ...tableChoice(table, { subject: null }, () => addressOf(key)), key, group: "Listas" };
  };
  const all: Choice[] = [
    ...(Object.keys(LISTS) as List[]).map((list) => listChoice(list, () => addressOf(list))),
    {
      key: "contratos", group: "Listas", name: "Contratos listados",
      offer: () => contracts((file) => ({ dataset: listedContracts(file, axis, { sources: ["BASE"], date: day, until }), address: addressOf("contratos") })),
    },
    inPage("casos"),
    inPage("recentes"),
  ];
  const asked = () => {
    const code = new URL(location.href).searchParams.get(NAME);
    return all.find((c) => c.key === code)?.key ?? null;
  };
  show(all, asked());
  window.addEventListener("popstate", () => choose(asked()));
  document.querySelector("[data-painel-exportar]")!.addEventListener("change", (event) => {
    const input = event.target as HTMLInputElement;
    if (input.name === NAME) history.pushState(null, "", addressOf(input.value));
  });
}

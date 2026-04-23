/**
 * Core EpT ingestion: given a holderId, fetch all declarations, decode them,
 * and write one unified record to datasets/politicos/entries/<holderId>.json.
 *
 * Raw API payloads are cached in raw/ept/<holderId>/ for reproducibility.
 */

import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  EPT_BASE_URL,
  getDeclaration,
  getHolder,
  searchDeclarations,
  type SearchItem,
} from "@/sources/ept/api";
import { decode } from "@/sources/ept/decoder";
import { Politico, type DeclarationSummary } from "@/core/types";

export const SOURCE_ID = "entidade_transparencia";
export const EXTRACTOR_VERSION = "ept-declarations@0.2.0";

const NATURE_LABEL: Record<number, string> = {
  1: "Inicial",
  2: "Substituição",
  3: "Alteração",
  4: "Cessação",
};

function parseEptDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const withZ = raw.endsWith("Z") ? raw : `${raw}Z`;
  const d = new Date(withZ);
  if (Number.isNaN(d.valueOf())) return null;
  return d.toISOString();
}

function toSummary(item: SearchItem): DeclarationSummary {
  return {
    declarationId: item.id,
    natureType: item.natureTypeId ?? 0,
    natureTypeLabel:
      NATURE_LABEL[item.natureTypeId ?? 0] ?? item.natureType ?? "Desconhecido",
    year: item.year ?? 0,
    startDate: parseEptDate(item.startDate),
    endDate: parseEptDate(item.endDate),
    entity: item.entity ?? "",
    board: item.board ?? null,
    role: item.role ?? "",
    deliveryDate: parseEptDate(item.deliveryDate),
  };
}

async function writeJson(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2) + "\n", "utf8");
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export interface IngestResult {
  holderId: number;
  name: string;
  path: string;
  sizeBytes: number;
  declarations: number;
  contentEntries: number;
  nifPresent: boolean;
  oppositionCount: number;
  skipped: boolean;
}

export interface IngestOptions {
  /** If a dataset file already exists for this holder, skip the fetch. */
  skipIfExists?: boolean;
  /** Sleep between individual declaration fetches (ms). Default 150. */
  delayMs?: number;
  /** Logger to attach progress messages. Default: console.log prefixed. */
  log?: (msg: string) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function ingestHolder(
  holderId: number,
  opts: IngestOptions = {},
): Promise<IngestResult> {
  const log = opts.log ?? ((m: string) => console.log(m));
  const outPath = `datasets/politicos/entries/${holderId}.json`;
  if (opts.skipIfExists && (await exists(outPath))) {
    return {
      holderId,
      name: "",
      path: outPath,
      sizeBytes: 0,
      declarations: 0,
      contentEntries: 0,
      nifPresent: false,
      oppositionCount: 0,
      skipped: true,
    };
  }

  const fetchedAt = new Date().toISOString();
  const holder = await getHolder(holderId);
  log(`→ ${holder.name} (holder ${holder.id})`);

  const items = await searchDeclarations({
    holderId,
    userFOId: holder.userFOId ?? 0,
    requiredUser: false,
  });
  if (items.length === 0) {
    throw new Error(`no declarations for holder ${holderId}`);
  }
  log(`  ${items.length} declarações`);

  const rawDir = `raw/ept/${holderId}`;
  await mkdir(rawDir, { recursive: true });
  await writeJson(`${rawDir}/search-${fetchedAt}.json`, items);

  const summaries = items
    .map(toSummary)
    .sort((a, b) =>
      (b.deliveryDate ?? "").localeCompare(a.deliveryDate ?? ""),
    );
  const mostRecent = summaries[0] ?? null;

  const content: Politico["content"] = [];
  let titularNif: string | null = null;
  const oppositionUnion = new Set<string>();

  for (const s of summaries) {
    const d = await getDeclaration(s.declarationId);
    for (const k of d.oppositionKeys ?? []) oppositionUnion.add(k);
    if (!titularNif && d.nif) titularNif = d.nif;
    await writeJson(
      `${rawDir}/declaration-${s.declarationId}-${fetchedAt}.json`,
      d,
    );

    const decoded = decode((d as { data?: unknown }).data);
    content.push({
      declarationId: s.declarationId,
      fields: decoded.fields,
      lists: decoded.lists,
      hiddenByReason: decoded.hiddenByReason,
    });
    if (opts.delayMs !== 0) await sleep(opts.delayMs ?? 150);
  }

  const record = Politico.parse({
    schemaVersion: 1,
    holderId: holder.id,
    name: holder.name,
    nif: titularNif,
    oppositionKeys: Array.from(oppositionUnion).sort(),
    declarations: summaries,
    mostRecentDeclarationId: mostRecent?.declarationId ?? null,
    content,
    provenance: {
      sourceId: SOURCE_ID,
      sourceUrl: `${EPT_BASE_URL}/titularidades/holder-${holderId}/declaracoes`,
      fetchedAt,
      extractorVersion: EXTRACTOR_VERSION,
    },
  });

  const serialized = JSON.stringify(record, null, 2) + "\n";
  await writeJson(outPath, record);

  return {
    holderId: holder.id,
    name: holder.name,
    path: outPath,
    sizeBytes: serialized.length,
    declarations: summaries.length,
    contentEntries: content.length,
    nifPresent: !!titularNif,
    oppositionCount: oppositionUnion.size,
    skipped: false,
  };
}

/**
 * Ingest one or more legislatures of deputy activity from parlamento.pt.
 *
 * Usage: bun run src/scrapers/parlamento-atividade.ts <leg> [<leg> ...] [--force]
 *   leg = number 1..17 OR a range like 14-17
 *   --force re-downloads even when a raw dump is cached (the current
 *   legislature's dump grows; a cached copy never would)
 *
 * Writes:
 *   raw/parlamento/atividade-deputado-<leg>.json     — cached source dump
 *   datasets/parlamento/atividade-<leg>.ndjson       — one normalized deputy per line
 */

import { createWriteStream } from "node:fs";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { docUrl, legislatureRoman, UA } from "@/sources/parlamento/api";
import {
  ParlamentoDeputyActivity,
  type ParlamentoDeputyActivity as ParlamentoDeputyActivityT,
  type ParlamentoInitiative,
  type ParlamentoIntervention,
  type ParlamentoPartySpan,
} from "@/core/types";

const INGESTOR_VERSION = "parlamento-atividade@0.1.0";

async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function downloadRaw(
  legNumber: number,
  force: boolean,
): Promise<{ path: string; url: string }> {
  await mkdir("raw/parlamento", { recursive: true });
  const path = `raw/parlamento/atividade-deputado-${legNumber}.json`;
  const url = docUrl("atividadeDeputado", legNumber);
  if (!force && (await fileExists(path))) {
    console.log(`  raw cached: ${path}`);
    return { path, url };
  }
  console.log(`  downloading ${url}`);
  const res = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow" });
  if (!res.ok || !res.body) {
    throw new Error(`download failed: ${res.status} ${res.statusText}`);
  }
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(path));
  const sz = (await stat(path)).size;
  console.log(`  wrote ${path} (${(sz / 1024 / 1024).toFixed(1)} MB)`);
  return { path, url };
}

function asArray<T>(v: unknown): T[] {
  if (Array.isArray(v)) return v as T[];
  if (v && typeof v === "object") return [v as T];
  return [];
}

function nullable(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

function toInt(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? n : null;
}

interface RawEntry {
  Deputado: {
    DepCadId?: number;
    DepId?: number;
    DepCargo?: string | null;
    DepCPDes?: string | null;
    DepCPId?: number | null;
    DepGP?: Array<{
      GpDtFim?: string | null;
      GpDtInicio?: string | null;
      GpId?: number | null;
      GpSigla?: string | null;
    }>;
    DepNomeCompleto?: string | null;
    DepNomeParlamentar?: string | null;
    DepSituacao?: string | null;
    LegDes?: string | null;
  };
  AtividadeDeputadoList?: Array<{
    Ini?: unknown;
    Intev?: unknown;
    Audicoes?: unknown;
    Audiencias?: unknown;
    Cms?: unknown;
    Deslocacoes?: unknown;
    Eventos?: unknown;
    Req?: unknown;
  }>;
}

function normalizeOne(
  entry: RawEntry,
  legislature: string,
  sourceUrl: string,
  fetchedAt: string,
): ParlamentoDeputyActivityT | null {
  const dep = entry.Deputado;
  const bid = toInt(dep.DepId);
  const cadId = toInt(dep.DepCadId);
  if (bid === null || cadId === null) return null;

  const partyHistory: ParlamentoPartySpan[] = (dep.DepGP ?? []).map((g) => ({
    party: g.GpSigla ?? "",
    partyId: toInt(g.GpId),
    startDate: nullable(g.GpDtInicio),
    endDate: nullable(g.GpDtFim),
  }));

  const act = entry.AtividadeDeputadoList?.[0] ?? {};
  const iniRaw = asArray<{
    IniId?: string | number;
    IniNr?: string | number;
    IniSelLg?: string;
    IniSelNr?: string | number;
    IniTi?: string;
    IniTp?: string;
    IniTpdesc?: string;
  }>(act.Ini);
  const intevRaw = asArray<{
    IntId?: string | number;
    IntSu?: string;
    IntTe?: string;
    PubDar?: string | null;
    PubDtreu?: string | null;
    PubLg?: string;
    PubNr?: string | null;
    PubSl?: string | null;
    PubTp?: string | null;
    TinDs?: string | null;
  }>(act.Intev);

  const initiatives: ParlamentoInitiative[] = iniRaw
    .filter((i) => i.IniId !== undefined && i.IniId !== null)
    .map((i) => ({
      iniId: String(i.IniId),
      iniNr: nullable(i.IniNr),
      legislature: i.IniSelLg ?? legislature,
      session: nullable(i.IniSelNr),
      title: i.IniTi ?? "",
      type: nullable(i.IniTp),
      typeDescription: nullable(i.IniTpdesc),
    }));

  const interventions: ParlamentoIntervention[] = intevRaw
    .filter((i) => i.IntId !== undefined && i.IntId !== null)
    .map((i) => ({
      intId: String(i.IntId),
      subject: nullable(i.IntSu),
      topic: nullable(i.IntTe),
      date: nullable(i.PubDtreu),
      legislature: i.PubLg ?? legislature,
      session: nullable(i.PubSl),
      publicationNr: nullable(i.PubNr),
      publicationPages: nullable(i.PubDar),
      type: nullable(i.PubTp),
      typeDescription: nullable(i.TinDs),
    }));

  return {
    schemaVersion: 1 as const,
    legislature,
    deputyBid: bid,
    deputyCadId: cadId,
    parliamentaryName: dep.DepNomeParlamentar ?? "",
    fullName: nullable(dep.DepNomeCompleto),
    electoralDistrict: nullable(dep.DepCPDes),
    partyHistory,
    cargo: nullable(dep.DepCargo),
    situation: nullable(dep.DepSituacao),

    initiativeCount: initiatives.length,
    interventionCount: interventions.length,
    hearingCount: asArray(act.Audicoes).length,
    audienceCount: asArray(act.Audiencias).length,
    travelCount: asArray(act.Deslocacoes).length,
    eventCount: asArray(act.Eventos).length,
    requirementCount: asArray(act.Req).length,
    committeeCount: asArray(act.Cms).length,

    initiatives,
    interventions,

    sourceId: "parlamento_atividade_deputado" as const,
    sourceUrl,
    fetchedAt,
    ingestorVersion: INGESTOR_VERSION,
  };
}

async function ingestOne(legNumber: number, force: boolean) {
  const fetchedAt = new Date().toISOString();
  const legislature = legislatureRoman(legNumber);
  console.log(`→ Atividade dos Deputados — ${legislature} (${legNumber})`);

  const { path, url } = await downloadRaw(legNumber, force);
  const raw = await Bun.file(path).json();
  if (!Array.isArray(raw)) throw new Error("expected top-level array");
  console.log(`  ${raw.length} entries to normalize`);

  const outDir = "datasets/parlamento";
  const outPath = `${outDir}/atividade-${legNumber}.ndjson`;
  await mkdir(dirname(outPath), { recursive: true });
  // Bun's FileSink writes over an existing file without truncating it, so a
  // shorter re-ingest would keep the old file's tail as corrupt extra lines.
  await writeFile(outPath, "");
  const out = Bun.file(outPath).writer();

  let kept = 0;
  let dropped = 0;
  let totalInitiatives = 0;
  let totalInterventions = 0;

  for (const entry of raw as RawEntry[]) {
    const normalized = normalizeOne(entry, legislature, url, fetchedAt);
    if (!normalized) {
      dropped++;
      continue;
    }
    const validated = ParlamentoDeputyActivity.safeParse(normalized);
    if (!validated.success) {
      dropped++;
      continue;
    }
    out.write(JSON.stringify(validated.data) + "\n");
    kept++;
    totalInitiatives += validated.data.initiativeCount;
    totalInterventions += validated.data.interventionCount;
  }
  await out.end();

  const sz = (await stat(outPath)).size;
  console.log(`✓ ${outPath}`);
  console.log(`  deputies kept:    ${kept}`);
  console.log(`  dropped:          ${dropped}`);
  console.log(`  initiatives:      ${totalInitiatives}`);
  console.log(`  interventions:    ${totalInterventions}`);
  console.log(`  size:             ${(sz / 1024 / 1024).toFixed(1)} MB`);

  // Update index
  const indexPath = `${outDir}/index.json`;
  let index: Record<string, unknown> = { schemaVersion: 1, legislatures: {} };
  if (await fileExists(indexPath)) {
    index = JSON.parse(await Bun.file(indexPath).text());
  }
  const legs = (index.legislatures ?? {}) as Record<string, unknown>;
  legs[String(legNumber)] = {
    legislatureRoman: legislature,
    deputyCount: kept,
    droppedCount: dropped,
    initiativeCount: totalInitiatives,
    interventionCount: totalInterventions,
    sizeBytes: sz,
    sourceUrl: url,
    fetchedAt,
    ingestorVersion: INGESTOR_VERSION,
  };
  index.legislatures = legs;
  await writeFile(indexPath, JSON.stringify(index, null, 2) + "\n", "utf8");
}

function expandLegs(args: string[]): number[] {
  const out = new Set<number>();
  for (const a of args) {
    const range = a.match(/^(\d+)-(\d+)$/);
    if (range) {
      const lo = parseInt(range[1]!, 10);
      const hi = parseInt(range[2]!, 10);
      for (let n = Math.min(lo, hi); n <= Math.max(lo, hi); n++) out.add(n);
      continue;
    }
    const n = parseInt(a, 10);
    if (!Number.isFinite(n)) {
      console.error(`Invalid leg: ${a}`);
      process.exit(2);
    }
    out.add(n);
  }
  return Array.from(out).sort((a, b) => a - b);
}

async function main() {
  const argv = process.argv.slice(2);
  const force = argv.includes("--force");
  const args = argv.filter((a) => a !== "--force");
  if (args.length === 0) {
    console.error("Usage: bun run src/scrapers/parlamento-atividade.ts <leg | range> [--force]");
    console.error("  e.g.: 17");
    console.error("        14-17");
    process.exit(2);
  }
  const legs = expandLegs(args);
  console.log(`→ ingesting legislatures: ${legs.join(", ")}\n`);
  for (const n of legs) {
    try {
      await ingestOne(n, force);
    } catch (e) {
      console.error(`✗ leg ${n} failed: ${(e as Error).message}`);
    }
    console.log("");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

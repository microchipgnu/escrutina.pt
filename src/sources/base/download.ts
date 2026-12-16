/**
 * Freshness-aware download of BASE (IMPIC) XLSX resources from dados.gov.pt.
 *
 * IMPIC re-publishes every yearly file in place — same resource ID, new
 * contents, roughly monthly — and backfills corrections into historical years,
 * not just the current one. Caching on file existence alone therefore freezes
 * the corpus at whatever was published the day of the first download, silently
 * and forever. So we record the API's `last_modified` alongside each raw file
 * and re-download whenever upstream has moved past it.
 *
 * For raw files downloaded before sidecars existed, we fall back to comparing
 * upstream `last_modified` against the local file's mtime.
 */

import { createWriteStream } from "node:fs";
import { mkdir, readFile, rename, stat, utimes, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";

export const UA =
  "corrupto-pt-bot/0.1 (civic-tech research; contact: contact@corrupto.pt)";

export interface DatasetResource {
  title: string;
  format: string;
  url: string;
  id: string;
  filesize?: number | null;
  last_modified?: string | null;
}

const resourceCache = new Map<string, DatasetResource[]>();

/**
 * `dataset` is a dados.gov.pt dataset ID or slug. Pass the ID: IMPIC renames
 * the yearly datasets every January ("…-de-2012-a-2026" → "…-2027"), the ID
 * stays put.
 */
export async function listResources(dataset: string): Promise<DatasetResource[]> {
  const cached = resourceCache.get(dataset);
  if (cached) return cached;
  const res = await fetch(`https://dados.gov.pt/api/1/datasets/${dataset}/`, {
    headers: { "User-Agent": UA },
  });
  if (!res.ok) throw new Error(`dados.gov.pt API -> ${res.status}`);
  const json = (await res.json()) as { resources?: DatasetResource[] };
  if (!Array.isArray(json.resources)) {
    throw new Error(`dados.gov.pt API returned no resources for ${dataset}`);
  }
  resourceCache.set(dataset, json.resources);
  return json.resources;
}

export interface ResolvedResource {
  url: string;
  upstreamModified: string | null;
  filesize: number | null;
  /** False when the API lookup failed and we fell back to a hardcoded ID. */
  resolvedFromApi: boolean;
}

/**
 * Resolve a resource by its XLSX title, e.g. `contratos2026.xlsx`.
 * Falls back to a known resource ID so ingestion still works if the API is
 * down — at the cost of not knowing whether the file changed.
 */
export async function resolveResource(
  dataset: string,
  title: string,
  fallbackResourceId: string | undefined,
): Promise<ResolvedResource> {
  try {
    const resources = await listResources(dataset);
    const hit = resources.find(
      (r) => r.format?.toLowerCase() === "xlsx" && r.title === title,
    );
    if (hit?.url) {
      return {
        url: hit.url,
        upstreamModified: hit.last_modified ?? null,
        filesize: hit.filesize ?? null,
        resolvedFromApi: true,
      };
    }
    throw new Error(`no XLSX resource titled ${title}`);
  } catch (e) {
    if (!fallbackResourceId) throw e;
    console.warn(
      `  API resolution failed (${(e as Error).message}); falling back to known ID`,
    );
    return {
      url: `https://dados.gov.pt/pt/datasets/r/${fallbackResourceId}`,
      upstreamModified: null,
      filesize: null,
      resolvedFromApi: false,
    };
  }
}

interface RawMeta {
  url: string;
  upstreamModified: string | null;
  filesize: number | null;
  downloadedAt: string;
}

function metaPath(path: string): string {
  return `${path}.meta.json`;
}

async function readMeta(path: string): Promise<RawMeta | null> {
  try {
    return JSON.parse(await readFile(metaPath(path), "utf8")) as RawMeta;
  } catch {
    return null;
  }
}

async function fileMtime(path: string): Promise<Date | null> {
  try {
    return (await stat(path)).mtime;
  } catch {
    return null;
  }
}

export interface StalenessVerdict {
  stale: boolean;
  reason: string;
  localModified: string | null;
  upstreamModified: string | null;
}

/**
 * Decide whether the cached raw file is behind upstream.
 *
 * When the API gave us no `last_modified` (fallback path) we cannot tell, so we
 * report fresh rather than re-downloading gigabytes on every run.
 */
export async function checkStaleness(
  path: string,
  resource: ResolvedResource,
): Promise<StalenessVerdict> {
  const mtime = await fileMtime(path);
  if (!mtime) {
    return {
      stale: true,
      reason: "not downloaded yet",
      localModified: null,
      upstreamModified: resource.upstreamModified,
    };
  }

  const meta = await readMeta(path);
  // Sidecars record what upstream said when we fetched; without one, the file's
  // own mtime is the best proxy for "when we last pulled".
  const localRef = meta?.upstreamModified ?? mtime.toISOString();

  if (!resource.upstreamModified) {
    return {
      stale: false,
      reason: "upstream timestamp unknown (API fallback) — assuming current",
      localModified: localRef,
      upstreamModified: null,
    };
  }

  if (resource.upstreamModified > localRef) {
    return {
      stale: true,
      reason: meta
        ? `upstream republished ${resource.upstreamModified.slice(0, 10)} (have ${localRef.slice(0, 10)})`
        : `upstream republished ${resource.upstreamModified.slice(0, 10)}, local file dates from ${localRef.slice(0, 10)}`,
      localModified: localRef,
      upstreamModified: resource.upstreamModified,
    };
  }

  return {
    stale: false,
    reason: `up to date (upstream ${resource.upstreamModified.slice(0, 10)})`,
    localModified: localRef,
    upstreamModified: resource.upstreamModified,
  };
}

export interface DownloadResult {
  path: string;
  url: string;
  downloaded: boolean;
  reason: string;
  upstreamModified: string | null;
}

/**
 * Download `title` from `dataset` into `path`, skipping the transfer when the
 * cached copy already matches what upstream last published.
 */
export async function downloadResource(opts: {
  dataset: string;
  title: string;
  fallbackResourceId?: string;
  path: string;
  force?: boolean;
}): Promise<DownloadResult> {
  const { dataset, title, fallbackResourceId, path, force = false } = opts;
  await mkdir(dirname(path), { recursive: true });

  const resource = await resolveResource(dataset, title, fallbackResourceId);
  const verdict = await checkStaleness(path, resource);

  if (!force && !verdict.stale) {
    console.log(`  cached: ${path} — ${verdict.reason}`);
    return {
      path,
      url: resource.url,
      downloaded: false,
      reason: verdict.reason,
      upstreamModified: resource.upstreamModified,
    };
  }

  const why = force ? "forced re-download" : verdict.reason;
  console.log(`  downloading (${why})`);
  console.log(`  ${resource.url}`);
  const res = await fetch(resource.url, {
    headers: { "User-Agent": UA },
    redirect: "follow",
  });
  if (!res.ok || !res.body) {
    throw new Error(`download failed: ${res.status} ${res.statusText}`);
  }
  // Stage then rename, so an interrupted transfer can't leave a truncated
  // XLSX that later looks like a valid cache hit.
  const tmp = `${path}.part`;
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(tmp));
  await rename(tmp, path);

  const sz = (await stat(path)).size;
  const meta: RawMeta = {
    url: resource.url,
    upstreamModified: resource.upstreamModified,
    filesize: resource.filesize,
    downloadedAt: new Date().toISOString(),
  };
  await writeFile(metaPath(path), JSON.stringify(meta, null, 2) + "\n", "utf8");

  console.log(`  wrote ${path} (${(sz / 1024 / 1024).toFixed(1)} MB)`);
  return {
    path,
    url: resource.url,
    downloaded: true,
    reason: why,
    upstreamModified: resource.upstreamModified,
  };
}

/**
 * Backfill a sidecar for a raw file we already have, so later runs compare
 * timestamps instead of guessing from mtime. Used by the freshness report.
 */
export async function writeMetaForExisting(
  path: string,
  resource: ResolvedResource,
): Promise<void> {
  const mtime = await fileMtime(path);
  if (!mtime) return;
  const meta: RawMeta = {
    url: resource.url,
    upstreamModified: resource.upstreamModified,
    filesize: resource.filesize,
    downloadedAt: mtime.toISOString(),
  };
  await writeFile(metaPath(path), JSON.stringify(meta, null, 2) + "\n", "utf8");
  await utimes(path, mtime, mtime);
}

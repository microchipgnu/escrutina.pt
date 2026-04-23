/**
 * Scrape current deputies (Deputados em funções) from parlamento.pt.
 * Output: datasets/politicos/seed/parlamento-deputados.json
 *
 * This is a SEED file for driving EpT (Entidade para a Transparência) lookups.
 * Each seed is a candidate to look up — not a claim about the person.
 *
 * Source page uses ASP.NET __doPostBack pagination, so we use Playwright
 * rather than reimplementing the VIEWSTATE dance.
 */

import { chromium, type Page } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  TitularSeed,
  TitularSeedList,
  type TitularSeed as TitularSeedT,
} from "@/core/types";

const SOURCE_URL = "https://www.parlamento.pt/DeputadoGP/Paginas/Deputados_ef.aspx";
const SOURCE_ID = "parlamento_ef";
const EXTRACTOR_VERSION = "parlamento-deputados@0.1.0";
const OUTPUT_PATH = "datasets/politicos/seed/parlamento-deputados.json";
const USER_AGENT =
  "corrupto-pt-bot/0.1 (civic-tech research; contact: contact@corrupto.pt)";

async function extractCurrentPage(page: Page): Promise<TitularSeedT[]> {
  // Each deputy row is a <div> containing labelled fields. Stable hooks:
  //   - anchor with href containing "Biografia.aspx?BID=" → identity + name
  //   - nearby spans for Grupo Parlamentar (GP) and Círculo Eleitoral (CE)
  // We key on the BID link, then walk its container for the adjacent fields.
  const rows = await page.$$eval(
    'a[href*="Biografia.aspx?BID="]',
    (anchors) => {
      const out: Array<{
        bid: string;
        name: string;
        party: string | null;
        district: string | null;
        href: string;
      }> = [];

      for (const a of anchors as HTMLAnchorElement[]) {
        const href = a.getAttribute("href") ?? "";
        const bidMatch = href.match(/BID=(\d+)/i);
        if (!bidMatch || !bidMatch[1]) continue;

        // Walk up to the row container. The list-view wraps each deputy in
        // a block that also contains lblGP / lblCE spans.
        let container: HTMLElement | null = a;
        for (let i = 0; i < 8 && container; i++) {
          if (container.querySelector('[id$="lblGP"], [id$="lblCE"]')) break;
          container = container.parentElement;
        }
        if (!container) continue;

        const name = a.textContent?.trim() ?? "";
        if (!name) continue;

        const gp = container.querySelector('[id$="lblGP"]')?.textContent?.trim() ?? null;
        const ce = container.querySelector('[id$="lblCE"]')?.textContent?.trim() ?? null;

        out.push({
          bid: bidMatch[1],
          name,
          party: gp,
          district: ce,
          href,
        });
      }
      return out;
    },
  );

  const fetchedAt = new Date().toISOString();
  const seeds: TitularSeedT[] = [];
  for (const r of rows) {
    const fullUrl = new URL(r.href, SOURCE_URL).toString();
    const parsed = TitularSeed.safeParse({
      seedId: `parlamento:${r.bid}`,
      role: "deputado",
      name: r.name,
      party: r.party ?? undefined,
      district: r.district ?? undefined,
      organ: "Assembleia da República",
      provenance: {
        sourceId: SOURCE_ID,
        sourceUrl: fullUrl,
        fetchedAt,
        extractorVersion: EXTRACTOR_VERSION,
      },
    });
    if (parsed.success) seeds.push(parsed.data);
  }
  return seeds;
}

/**
 * The pager renders numbered pages as `<a href="javascript:__doPostBack(…)">`.
 * Playwright's click on such anchors does not reliably trigger the postback, so
 * we extract the target/argument and invoke `__doPostBack` directly, then wait
 * for the pager's own XHR to complete by watching the BID set change.
 */
async function gotoNextPage(
  page: Page,
  currentBids: Set<string>,
): Promise<boolean> {
  const target = await page.evaluate(() => {
    const pagerRoot = document.querySelector('[id*="dpgResultsByDate"]');
    if (!pagerRoot) return null;

    // Current page label is a <span> inside the pager (no href) with numeric text.
    const spans = Array.from(pagerRoot.querySelectorAll("span"));
    const currentSpan = spans.find((s) => /^\d+$/.test(s.textContent?.trim() ?? ""));
    const current = currentSpan ? parseInt(currentSpan.textContent!.trim(), 10) : NaN;

    const links = Array.from(
      pagerRoot.querySelectorAll<HTMLAnchorElement>("a[href*='__doPostBack']"),
    );
    const parse = (a: HTMLAnchorElement) => {
      const m = a.getAttribute("href")?.match(
        /__doPostBack\(\s*'([^']+)'\s*,\s*'([^']*)'\s*\)/,
      );
      return m ? { target: m[1]!, arg: m[2]!, text: a.textContent?.trim() ?? "" } : null;
    };

    // 1) Prefer the anchor whose label is (current + 1).
    if (!Number.isNaN(current)) {
      const wanted = String(current + 1);
      const byNumber = links.map(parse).find((p) => p && p.text === wanted);
      if (byNumber) return byNumber;
    }
    // 2) Fallback: the ">" arrow.
    const byArrow = links.map(parse).find((p) => p && p.text === ">");
    return byArrow ?? null;
  });

  if (!target) return false;

  // ASP.NET WebForms postback: set hidden __EVENTTARGET / __EVENTARGUMENT and
  // submit the form. This triggers a full navigation, so we wait for it.
  await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 20_000 }),
    page.evaluate(
      ({ t, a }) => {
        const form = document.querySelector("form") as HTMLFormElement | null;
        if (!form) throw new Error("no form found for postback");
        const set = (name: string, value: string) => {
          let el = form.querySelector<HTMLInputElement>(`input[name="${name}"]`);
          if (!el) {
            el = document.createElement("input");
            el.type = "hidden";
            el.name = name;
            form.appendChild(el);
          }
          el.value = value;
        };
        set("__EVENTTARGET", t);
        set("__EVENTARGUMENT", a);
        form.submit();
      },
      { t: target.target, a: target.arg },
    ),
  ]);

  // Confirm the BID set actually changed (defensive against no-op postbacks).
  const bids = await page.$$eval(
    'a[href*="Biografia.aspx?BID="]',
    (as) =>
      as
        .map((a) => a.getAttribute("href")?.match(/BID=(\d+)/i)?.[1] ?? "")
        .filter(Boolean),
  );
  return bids.some((b) => !currentBids.has(b));
}

async function main() {
  const startedAt = Date.now();
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ userAgent: USER_AGENT });
  const page = await ctx.newPage();

  console.log(`→ ${SOURCE_URL}`);
  await page.goto(SOURCE_URL, { waitUntil: "networkidle" });

  const byBid = new Map<string, TitularSeedT>();
  let pagesVisited = 0;
  const MAX_PAGES = 30; // safety fuse for the ~12-page paginator

  while (pagesVisited < MAX_PAGES) {
    pagesVisited++;
    const pageSeeds = await extractCurrentPage(page);
    for (const s of pageSeeds) byBid.set(s.seedId, s);
    console.log(`  page ${pagesVisited}: +${pageSeeds.length} (total ${byBid.size})`);

    const currentBidsOnPage = new Set(
      pageSeeds.map((s) => s.seedId.split(":")[1]!).filter(Boolean),
    );
    const advanced = await gotoNextPage(page, currentBidsOnPage);
    if (!advanced) break;
  }

  await browser.close();

  const seeds = Array.from(byBid.values()).sort((a, b) =>
    a.name.localeCompare(b.name, "pt"),
  );

  const payload = TitularSeedList.parse({
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    seeds,
  });

  await mkdir(dirname(OUTPUT_PATH), { recursive: true });
  await writeFile(OUTPUT_PATH, JSON.stringify(payload, null, 2) + "\n", "utf8");

  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(`✓ ${seeds.length} deputies → ${OUTPUT_PATH} (${elapsed}s)`);

  if (seeds.length < 200) {
    console.warn(
      `⚠ Expected ~230 deputies, got ${seeds.length}. Pagination may have stalled; inspect output.`,
    );
    process.exitCode = 2;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

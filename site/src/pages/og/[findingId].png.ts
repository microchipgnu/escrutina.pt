import type { APIRoute } from "astro";
import { listFindings, getFinding, formatEUR } from "../../lib/data";
import { renderFindingOg } from "../../lib/og";

export const prerender = true;

export async function getStaticPaths() {
  return listFindings().map((f) => ({
    params: { findingId: f.findingId },
  }));
}

// Normalize trailing company suffixes like ",lda" / ",LDA" into ", Lda."
function cleanCompanyName(raw: string): string {
  return raw
    .replace(/\s*,\s*(lda|l\.da|ltda|sa|s\.a)\.?\s*$/i, ", $1")
    .replace(/, lda\.?$/i, ", Lda.")
    .replace(/, sa\.?$/i, ", S.A.")
    .trim();
}

export const GET: APIRoute = async ({ params }) => {
  const id = params.findingId!;
  const f = getFinding(id);
  if (!f) return new Response("Not found", { status: 404 });

  // Prefer the short editorial title for OG (designed for display);
  // fall back to the long headline, then to generated title.
  const headline =
    f.editorial?.title ?? f.editorial?.headline ?? f.title ?? f.politico.name;

  const companyName = cleanCompanyName(
    f.company.declaredNames?.[0] ?? f.company.nif,
  );

  const png = await renderFindingOg({
    politicoName: f.politico.name,
    companyName,
    headline,
    valueFormatted: formatEUR(f.totals.supplierValueEUR),
    contractCount: f.totals.supplierCount,
    yearRange: f.totals.yearRange ?? null,
    hasParliamentary: !!f.parliamentary?.matched,
    parliamentaryParties: f.parliamentary?.parties ?? [],
    politicoRole:
      (f.politico?.officeHistory ?? []).find((o: any) => !o.endDate)?.role ??
      null,
  });

  return new Response(png, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
};

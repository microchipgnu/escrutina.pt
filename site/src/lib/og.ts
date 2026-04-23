/**
 * Shared OG image renderer — Satori (JSX-like tree → SVG) + @resvg/resvg-js
 * (SVG → PNG). Runs at build time via Astro's static endpoints.
 */

import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const FONTS_DIR = join(process.cwd(), "src", "assets", "fonts");

let _fonts:
  | Array<{
      name: string;
      data: Buffer;
      style: "normal" | "italic";
      weight: number;
    }>
  | null = null;

function loadFonts() {
  if (_fonts) return _fonts;
  _fonts = [
    {
      name: "Instrument Serif",
      data: readFileSync(join(FONTS_DIR, "InstrumentSerif-Regular.ttf")),
      style: "normal",
      weight: 400,
    },
    {
      name: "Instrument Serif",
      data: readFileSync(join(FONTS_DIR, "InstrumentSerif-Italic.ttf")),
      style: "italic",
      weight: 400,
    },
    {
      name: "Geist Mono",
      data: readFileSync(join(FONTS_DIR, "GeistMono-Medium.ttf")),
      style: "normal",
      weight: 500,
    },
  ];
  return _fonts;
}

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

// Palette — intentionally darker than site to stand out in social feeds.
const BG = "#0E0F0D";
const FG = "#F4F3EE";
const FG_MUTED = "#8A8880";
const ACCENT = "#FF3D3D";
const BORDER = "rgba(255,255,255,0.12)";

type Node = {
  type: string;
  props: {
    style?: Record<string, string | number>;
    children?: any;
  };
};

function div(
  style: Record<string, string | number>,
  children?: any,
): Node {
  return { type: "div", props: { style, children } };
}

function text(
  style: Record<string, string | number>,
  content: string,
): Node {
  return { type: "div", props: { style, children: content } };
}

async function svgToPng(svg: string): Promise<Uint8Array> {
  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: OG_WIDTH },
  });
  return resvg.render().asPng();
}

// ──────────────────────────────────────────────────────────
// Default OG — used for home, findings list, about
// ──────────────────────────────────────────────────────────

export async function renderDefaultOg(): Promise<Uint8Array> {
  const svg = await satori(
    div(
      {
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        padding: "72px",
        background: BG,
        color: FG,
        fontFamily: "Geist Mono",
      },
      [
        // Header
        div(
          {
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontFamily: "Geist Mono",
            fontSize: 20,
            letterSpacing: 2,
            textTransform: "uppercase",
            color: FG_MUTED,
          },
          [
            div({ display: "flex", alignItems: "center", gap: 14 }, [
              div({
                width: 10,
                height: 10,
                borderRadius: 999,
                background: ACCENT,
              }),
              "escrutina.pt",
            ]),
            text({}, "escrutínio público"),
          ],
        ),
        // Spacer
        div({ flex: 1 }),
        // Headline
        text(
          {
            fontFamily: "Instrument Serif",
            fontSize: 92,
            lineHeight: 1.02,
            letterSpacing: -3,
            color: FG,
            display: "block",
            maxWidth: 1000,
          },
          "Quem declara um interesse, e que contratos recebe do Estado.",
        ),
        // Spacer
        div({ flex: 1 }),
        // Footer
        div(
          {
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "space-between",
            paddingTop: 28,
            borderTop: `1px solid ${BORDER}`,
            fontFamily: "Geist Mono",
            fontSize: 20,
            color: FG_MUTED,
            letterSpacing: 1.4,
            textTransform: "uppercase",
          },
          [
            text(
              { color: FG_MUTED, display: "block", maxWidth: 700 },
              "Cruzamento entre declarações de titulares · Portal BASE · Parlamento",
            ),
            text(
              { color: FG, display: "flex", alignItems: "center", gap: 8 },
              "conhecer o projeto →",
            ),
          ],
        ),
      ],
    ),
    {
      width: OG_WIDTH,
      height: OG_HEIGHT,
      fonts: loadFonts(),
    },
  );
  return svgToPng(svg);
}

// ──────────────────────────────────────────────────────────
// Finding OG — per-case preview
// ──────────────────────────────────────────────────────────

export interface FindingOgInput {
  politicoName: string;
  companyName: string;
  headline: string; // the editorial headline
  valueFormatted: string; // e.g. "€30 116 863"
  contractCount: number;
  yearRange: [number, number] | null;
  hasParliamentary: boolean;
  parliamentaryParties: string[];
  politicoRole: string | null;
}

export async function renderFindingOg(f: FindingOgInput): Promise<Uint8Array> {
  // Pick headline text: prefer editorial headline, truncate if very long.
  const headlineRaw = f.headline;
  const headline =
    headlineRaw.length > 180 ? headlineRaw.slice(0, 177) + "…" : headlineRaw;

  // Scale headline font size down as text grows so long headlines still fit.
  const fontSize =
    headline.length > 150
      ? 50
      : headline.length > 110
        ? 58
        : headline.length > 80
          ? 66
          : 74;

  const pills: string[] = [];
  if (f.hasParliamentary && f.parliamentaryParties.length > 0) {
    pills.push(`deputado · ${f.parliamentaryParties.join("/")}`);
  } else if (f.politicoRole) {
    pills.push(f.politicoRole.toLowerCase());
  }
  pills.push(`${f.contractCount} contratos`);
  if (f.yearRange) pills.push(`${f.yearRange[0]}–${f.yearRange[1]}`);

  const svg = await satori(
    div(
      {
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        padding: "64px 72px",
        background: BG,
        color: FG,
        fontFamily: "Geist Mono",
      },
      [
        // Top strip: brand + case label
        div(
          {
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: 20,
            letterSpacing: 2,
            textTransform: "uppercase",
            color: FG_MUTED,
          },
          [
            div({ display: "flex", alignItems: "center", gap: 14 }, [
              div({
                width: 10,
                height: 10,
                borderRadius: 999,
                background: ACCENT,
              }),
              "escrutina.pt",
            ]),
            text({}, "caso documentado"),
          ],
        ),
        // Entity strip
        div(
          {
            display: "flex",
            gap: 48,
            marginTop: 38,
            fontFamily: "Geist Mono",
            fontSize: 18,
            color: FG_MUTED,
            letterSpacing: 1.4,
            textTransform: "uppercase",
          },
          [
            div(
              {
                display: "flex",
                flexDirection: "column",
                gap: 6,
                maxWidth: 480,
              },
              [
                text({ color: FG_MUTED }, "Titular"),
                text(
                  {
                    fontFamily: "Instrument Serif",
                    fontSize: 28,
                    letterSpacing: -0.3,
                    textTransform: "none",
                    color: FG,
                  },
                  f.politicoName,
                ),
              ],
            ),
            div(
              {
                display: "flex",
                flexDirection: "column",
                gap: 6,
                maxWidth: 480,
              },
              [
                text({ color: FG_MUTED }, "Empresa"),
                text(
                  {
                    fontFamily: "Instrument Serif",
                    fontSize: 28,
                    letterSpacing: -0.3,
                    textTransform: "none",
                    color: FG,
                  },
                  f.companyName,
                ),
              ],
            ),
          ],
        ),
        // Headline
        div({ flex: 1, display: "flex", alignItems: "center" }, [
          text(
            {
              fontFamily: "Instrument Serif",
              fontSize,
              lineHeight: 1.06,
              letterSpacing: -2,
              color: FG,
              display: "block",
              maxWidth: 1060,
            },
            headline,
          ),
        ]),
        // Footer
        div(
          {
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "space-between",
            paddingTop: 28,
            borderTop: `1px solid ${BORDER}`,
          },
          [
            div(
              {
                display: "flex",
                flexDirection: "column",
                gap: 6,
              },
              [
                text(
                  {
                    fontFamily: "Geist Mono",
                    fontSize: 16,
                    letterSpacing: 1.4,
                    textTransform: "uppercase",
                    color: FG_MUTED,
                  },
                  pills.join("  ·  "),
                ),
                text(
                  {
                    fontFamily: "Instrument Serif",
                    fontSize: 68,
                    letterSpacing: -2,
                    color: FG,
                    marginTop: 4,
                  },
                  f.valueFormatted,
                ),
              ],
            ),
            text(
              {
                fontFamily: "Geist Mono",
                fontSize: 20,
                letterSpacing: 1.4,
                textTransform: "uppercase",
                color: FG,
              },
              "ler caso →",
            ),
          ],
        ),
      ],
    ),
    {
      width: OG_WIDTH,
      height: OG_HEIGHT,
      fonts: loadFonts(),
    },
  );
  return svgToPng(svg);
}

/**
 * URL builder for parlamento.pt's open-data feeds.
 *
 * The CMS exposes per-legislature JSON dumps via a generic doc.txt endpoint.
 * URL pattern (derived empirically + verified against centraldedados/parlamento):
 *
 *   http://app.parlamento.pt/webutils/docs/doc.txt
 *     ?path=<hex(base64(internalPath))>
 *     &fich=<filename>.txt
 *     &Inline=true
 *
 * The internalPath template (URL-encoded):
 *   http://arnet/opendata/DadosAbertos/<sectionDir>/<LegRoman>%20Legislatura/<filename>
 *
 * Stable across legislatures II → XVII (we tested XIV, XV, XVI, XVII).
 */

export const UA =
  "corrupto-pt-bot/0.1 (civic-tech research; contact: contact@corrupto.pt)";

/** Roman numeral for a legislature ordinal (1..17). */
const ROMAN: Record<number, string> = {
  1: "I",
  2: "II",
  3: "III",
  4: "IV",
  5: "V",
  6: "VI",
  7: "VII",
  8: "VIII",
  9: "IX",
  10: "X",
  11: "XI",
  12: "XII",
  13: "XIII",
  14: "XIV",
  15: "XV",
  16: "XVI",
  17: "XVII",
};

export function legislatureRoman(legNumber: number): string {
  const r = ROMAN[legNumber];
  if (!r) throw new Error(`No roman numeral for legislature ${legNumber}`);
  return r;
}

export type DocSection = "atividadeDeputado" | "atividades";

interface DocSpec {
  sectionDir: string;
  filename: (leg: string) => string;
}

const SECTIONS: Record<DocSection, DocSpec> = {
  // Per-deputy activity bundle (interventions, initiatives sponsored, hearings,
  // committee memberships, etc.)
  atividadeDeputado: {
    sectionDir: "Atividade%20dos%20Deputados",
    filename: (leg) => `AtividadeDeputado${leg}_json.txt`,
  },
  // Legislative activities — bills, debates, votes (higher-level)
  atividades: {
    sectionDir: "Atividades",
    filename: (leg) => `Atividades${leg}_json.txt`,
  },
};

export function docUrl(section: DocSection, legNumber: number): string {
  const leg = legislatureRoman(legNumber);
  const spec = SECTIONS[section];
  const filename = spec.filename(leg);
  const internalPath = `http://arnet/opendata/DadosAbertos/${spec.sectionDir}/${leg}%20Legislatura/${filename}`;
  const b64 = Buffer.from(internalPath).toString("base64");
  const hex = Buffer.from(b64).toString("hex");
  return `http://app.parlamento.pt/webutils/docs/doc.txt?path=${hex}&fich=${filename}&Inline=true`;
}

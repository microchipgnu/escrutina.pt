/**
 * Extract the EpT form schema from a downloaded SPA JS bundle.
 *
 * Usage: bun run src/sources/ept/extract-schema.ts <path/to/app.js>
 * Writes: src/sources/ept/form-schema.json
 *
 * The SPA bundle contains field definitions of the form:
 *   "<UUID>",...type:"<FieldType>",label:e.selectedLang.<i18nKey>,...
 * and an i18n dictionary of the form:
 *   <i18nKey>:"<Portuguese label>"
 * We regex both, join on i18nKey, commit the resulting map.
 */

import { readFile, writeFile } from "node:fs/promises";

const FIELD_TYPE_SENSITIVITY: Record<string, "public" | "sensitive"> = {
  // Field types we consider sensitive by default (money, personal IDs).
  // These get routed to the private dataset; public dataset will carry only
  // an acknowledgment that a field exists, not its value.
  Monetery: "sensitive",
  currency: "sensitive",
  Percentage: "sensitive",
  percent: "sensitive",
  Number: "public", // overridden per-field for NIF/NIC below
  Text: "public",
  Multiselect: "public",
  DatePicker: "public",
  date: "public",
  RadioBtn: "public",
  Textarea: "public",
  PhoneNumber: "sensitive",
  Zip: "sensitive",
  checkbox: "public",
  boolean: "public",
  bool: "public",
  enum: "public",
  File: "public",
  file: "public",
  button: "public",
  password: "sensitive",
  text: "public",
  timeout: "public",
  Tipo: "public",
};

/** Field i18n keys that are always sensitive regardless of their type. */
const SENSITIVE_I18N_KEYS = new Set<string>([
  "NIF",
  "NIC",
  "birthdate",
  "naturalness",
  "household",
  "postalCode",
  "location",
  "parish",
  "county",
  "mobilePhone",
  "cellPhone",
  "contacts",
  "confirmPassword",
]);

interface FieldDef {
  uuid: string;
  type: string;
  i18nKey: string;
  label: string | null;
  sensitivity: "public" | "sensitive";
}

interface ListColumnCandidate {
  type: string;
  i18nKey: string;
  label: string | null;
  sensitivity: "public" | "sensitive";
}

interface SchemaBundle {
  schemaVersion: 1;
  extractedAt: string;
  extractorVersion: string;
  fields: Record<string, FieldDef>;
  /**
   * Candidates for list-row columns, keyed by column number (as string).
   * Ambiguous by construction: the same colN has different meanings in
   * different list templates (e.g. col9 is `companyName` in the shareholdings
   * list but `indicationOfTheFact` in the activities list).
   * The decoder should pick a candidate based on the column-set signature of
   * the enclosing row; if no signature matches, emit all candidates.
   */
  listColumns: Record<string, ListColumnCandidate[]>;
  i18n: Record<string, string>;
}

const EXTRACTOR_VERSION = "ept-extract-schema@0.1.0";

/** Extract UUID ↔ field definition triples from minified JS. */
function extractFields(js: string): Array<{ uuid: string; type: string; i18nKey: string }> {
  const out: Array<{ uuid: string; type: string; i18nKey: string }> = [];
  // Two common orderings:
  //   "<UUID>",type:"<T>",label:e.selectedLang.<KEY>
  //   "<UUID>",validateForm:...,type:"<T>",label:e.selectedLang.<KEY>
  const re =
    /"([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})"[^{}]{0,250}?type:"([A-Za-z]+)"[^{}]{0,250}?label:e\.selectedLang\.([A-Za-z][A-Za-z0-9_]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(js)) !== null) {
    out.push({ uuid: m[1]!, type: m[2]!, i18nKey: m[3]! });
  }
  return out;
}

/**
 * Extract list-column definitions: columns whose key is `${rowGuid}-col<N>`
 * rather than a fixed UUID. These are the per-column renderings inside list
 * components (e.g. shareholdings rows, property rows).
 */
function extractListColumns(
  js: string,
): Array<{ col: number; type: string; i18nKey: string }> {
  const out: Array<{ col: number; type: string; i18nKey: string }> = [];
  const re =
    /inputKey:\s*(?:`[^`]*|[^,;})]+?)-col(\d+)`?,\s*type:"([A-Za-z]+)",\s*label:e\.selectedLang\.([A-Za-z][A-Za-z0-9_]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(js)) !== null) {
    out.push({ col: parseInt(m[1]!, 10), type: m[2]!, i18nKey: m[3]! });
  }
  return out;
}

/** Extract `<key>:"<string>"` pairs that resemble i18n entries. */
function extractI18n(js: string): Record<string, string> {
  const out: Record<string, string> = {};
  // key: camelCase or PascalCase (allow digits after first char), value: plain string literal
  const re = /([a-zA-Z][a-zA-Z0-9_]{1,60}):"((?:[^"\\]|\\.){1,200})"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(js)) !== null) {
    const key = m[1]!;
    const raw = m[2]!;
    // Heuristic filter: i18n labels are almost always strings containing at least
    // one letter with an accent or space, or are short human phrases.
    // Avoid capturing JS property values that are not labels (URLs, selectors).
    const looksHuman =
      /[ áàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]/.test(raw) || /^[A-ZÁÉÍÓÚ][a-záéíóú]/.test(raw);
    if (!looksHuman) continue;
    if (raw.startsWith("/") || raw.startsWith("http") || raw.includes("{{")) continue;
    // First occurrence wins (later duplicates may be unrelated values).
    if (!(key in out)) out[key] = raw;
  }
  return out;
}

function classify(type: string, i18nKey: string): "public" | "sensitive" {
  if (SENSITIVE_I18N_KEYS.has(i18nKey)) return "sensitive";
  return FIELD_TYPE_SENSITIVITY[type] ?? "public";
}

async function main() {
  const jsPath = process.argv[2];
  if (!jsPath) {
    console.error("Usage: bun run src/sources/ept/extract-schema.ts <path/to/app.js>");
    process.exit(2);
  }
  const js = await readFile(jsPath, "utf8");
  console.log(`read ${(js.length / 1024).toFixed(0)} KB from ${jsPath}`);

  const fields = extractFields(js);
  console.log(`extracted ${fields.length} field definitions`);

  const i18n = extractI18n(js);
  console.log(`extracted ${Object.keys(i18n).length} i18n entries`);

  const merged: Record<string, FieldDef> = {};
  for (const f of fields) {
    const label = i18n[f.i18nKey] ?? null;
    const sensitivity = classify(f.type, f.i18nKey);
    // A UUID may appear with the same type/key multiple times — dedupe.
    merged[f.uuid] = {
      uuid: f.uuid,
      type: f.type,
      i18nKey: f.i18nKey,
      label,
      sensitivity,
    };
  }

  const unresolved = Object.values(merged).filter((f) => !f.label);
  console.log(`merged: ${Object.keys(merged).length} unique UUIDs`);
  console.log(`  with label: ${Object.keys(merged).length - unresolved.length}`);
  console.log(`  unresolved: ${unresolved.length}`);
  if (unresolved.length > 0) {
    console.log(`  sample:`, unresolved.slice(0, 5));
  }

  const sens = Object.values(merged).filter((f) => f.sensitivity === "sensitive");
  console.log(`classified sensitive: ${sens.length}`);

  const rawListCols = extractListColumns(js);
  const byCol: Record<string, ListColumnCandidate[]> = {};
  const seen = new Set<string>();
  for (const c of rawListCols) {
    const dedupeKey = `${c.col}|${c.type}|${c.i18nKey}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const sens = classify(c.type, c.i18nKey);
    (byCol[String(c.col)] ||= []).push({
      type: c.type,
      i18nKey: c.i18nKey,
      label: i18n[c.i18nKey] ?? null,
      sensitivity: sens,
    });
  }
  console.log(
    `list columns: ${Object.keys(byCol).length} distinct colN, ${rawListCols.length} raw defs`,
  );

  const bundle: SchemaBundle = {
    schemaVersion: 1,
    extractedAt: new Date().toISOString(),
    extractorVersion: EXTRACTOR_VERSION,
    fields: merged,
    listColumns: byCol,
    i18n,
  };

  const outPath = "src/sources/ept/form-schema.json";
  await writeFile(outPath, JSON.stringify(bundle, null, 2) + "\n", "utf8");
  console.log(`\n✓ wrote ${outPath}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

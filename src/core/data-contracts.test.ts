import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Politico } from "@/core/types";

// Resolve from this file, not the cwd, so `bun test <abs path>` works anywhere.
const ROOT = join(import.meta.dir, "../..");
const ENTRIES_DIR = join(ROOT, "datasets/politicos/entries");
const FINDINGS_DIR = join(ROOT, "findings");

const FINDING_KEYS = [
  "schemaVersion",
  "findingId",
  "status",
  "title",
  "politico",
  "company",
  "sources",
  "disclaimer",
] as const;

function jsonFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort();
}

function readJson(path: string, file: string, failures: string[]): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    failures.push(`${file}: invalid JSON ${(err as Error).message}`);
    return undefined;
  }
}

describe("data contract: datasets/politicos/entries", () => {
  test("every entry parses with the Politico schema", () => {
    const files = jsonFiles(ENTRIES_DIR);
    expect(files.length).toBeGreaterThan(0);

    const failures: string[] = [];
    for (const file of files) {
      const data = readJson(join(ENTRIES_DIR, file), file, failures);
      if (data === undefined) continue;
      const result = Politico.safeParse(data);
      if (!result.success) {
        const issue = result.error.issues[0];
        failures.push(`${file}: ${issue?.path.join(".") || "<root>"} ${issue?.message}`);
      }
    }
    expect(failures).toEqual([]);
  });
});

describe("data contract: findings", () => {
  test("every finding has a sibling .md, the required keys and a disclaimer", () => {
    const files = jsonFiles(FINDINGS_DIR);
    expect(files.length).toBeGreaterThan(0);

    const failures: string[] = [];
    for (const file of files) {
      if (!existsSync(join(FINDINGS_DIR, file.replace(/\.json$/, ".md")))) {
        failures.push(`${file}: missing sibling .md`);
      }
      const data = readJson(join(FINDINGS_DIR, file), file, failures);
      if (data === undefined) continue;
      if (typeof data !== "object" || data === null || Array.isArray(data)) {
        failures.push(`${file}: <root> expected a JSON object`);
        continue;
      }
      const record = data as Record<string, unknown>;
      for (const key of FINDING_KEYS) {
        if (!(key in record)) failures.push(`${file}: ${key} missing required key`);
      }
      const { disclaimer } = record;
      if ("disclaimer" in record && (typeof disclaimer !== "string" || disclaimer.trim() === "")) {
        failures.push(`${file}: disclaimer must be a non-empty string`);
      }
    }
    expect(failures).toEqual([]);
  });
});

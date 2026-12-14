import { describe, expect, test } from "bun:test";
import type { Politico } from "@/core/types";
import { canonicalRecord, normalizeName, personKeyOf } from "@/analysis/lib/person-identity";

function declaration(declarationId: number): Politico["declarations"][number] {
  return {
    declarationId,
    natureType: 1,
    natureTypeLabel: "Inicial",
    year: 2024,
    startDate: null,
    endDate: null,
    entity: "Entidade Teste",
    board: null,
    role: "Cargo Teste",
    deliveryDate: null,
  };
}

function politico(overrides: Partial<Politico> & { declarationCount?: number } = {}): Politico {
  const { declarationCount = 0, ...rest } = overrides;
  return {
    schemaVersion: 1,
    holderId: 1,
    name: "Pessoa Teste",
    nif: "123456789",
    oppositionKeys: [],
    declarations: Array.from({ length: declarationCount }, (_, i) => declaration(i + 1)),
    mostRecentDeclarationId: null,
    content: [],
    provenance: {
      sourceId: "test",
      sourceUrl: "https://example.test/",
      fetchedAt: "2024-01-15T00:00:00.000Z",
      extractorVersion: "test",
    },
    ...rest,
  };
}

describe("normalizeName", () => {
  test("strips diacritics, lowercases and collapses whitespace", () => {
    expect(normalizeName("  José   ÁLVARO\tSoares  ")).toBe("jose alvaro soares");
    expect(normalizeName("Conceição")).toBe("conceicao");
  });
});

describe("personKeyOf", () => {
  test("the same NIF with different names gives different keys", () => {
    expect(personKeyOf(politico({ name: "Pessoa Teste" }))).not.toBe(
      personKeyOf(politico({ name: "Outra Pessoa" })),
    );
  });

  test("the same NIF with names differing only in case, diacritics or whitespace gives one key", () => {
    const a = personKeyOf(politico({ holderId: 1, name: "Pessoa Teste" }));
    const b = personKeyOf(politico({ holderId: 2, name: "  PÉSSOA   teste " }));
    expect(a).toBe(b);
  });

  test("falls back to the holderId when the NIF is null or empty", () => {
    expect(personKeyOf(politico({ holderId: 42, nif: null }))).toBe("holder:42");
    expect(personKeyOf(politico({ holderId: 42, nif: "" }))).toBe("holder:42");
  });

  test("same name without NIF and different holderIds give different keys", () => {
    expect(personKeyOf(politico({ holderId: 1, nif: null }))).not.toBe(
      personKeyOf(politico({ holderId: 2, nif: null })),
    );
  });
});

describe("canonicalRecord", () => {
  test("prefers the record with the most declarations regardless of order or holderId", () => {
    const fuller = politico({ holderId: 9, declarationCount: 3 });
    const thinner = politico({ holderId: 1, declarationCount: 1 });
    expect(canonicalRecord([fuller, thinner])).toBe(fuller);
    expect(canonicalRecord([thinner, fuller])).toBe(fuller);
  });

  test("on a tie the lowest holderId wins in either order", () => {
    const low = politico({ holderId: 1, declarationCount: 2 });
    const high = politico({ holderId: 2, declarationCount: 2 });
    expect(canonicalRecord([low, high])).toBe(low);
    expect(canonicalRecord([high, low])).toBe(low);
  });

  test("a single record returns itself", () => {
    const only = politico();
    expect(canonicalRecord([only])).toBe(only);
  });

  test("an empty array throws", () => {
    expect(() => canonicalRecord([])).toThrow();
  });
});

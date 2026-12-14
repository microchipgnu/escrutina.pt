import { describe, expect, test } from "bun:test";
import { classifyTier, hasDirectorRole } from "@/analysis/lib/tiers";

describe("classifyTier", () => {
  test("declared_shareholding is tier A even with no roles and other sources", () => {
    expect(classifyTier(new Set(["declared_shareholding"]), new Set())).toBe("A");
    expect(
      classifyTier(new Set(["declared_shareholding", "declared_activity", "top_level_nif"]), new Set()),
    ).toBe("A");
  });

  test.each(["declared_activity", "declared_other_activity"])(
    "%s with a director role is tier B",
    (source) => {
      expect(classifyTier(new Set([source]), new Set(["Gerente"]))).toBe("B");
    },
  );

  test.each(["declared_activity", "declared_other_activity"])(
    "%s with only non-director roles is tier C",
    (source) => {
      expect(classifyTier(new Set([source]), new Set(["Consultor"]))).toBe("C");
    },
  );

  test.each(["declared_support", "top_level_nif"])("%s with a director role is tier C", (source) => {
    expect(classifyTier(new Set([source]), new Set(["Gerente"]))).toBe("C");
  });

  test("empty sets are tier C", () => {
    expect(classifyTier(new Set(), new Set())).toBe("C");
  });
});

describe("hasDirectorRole", () => {
  test.each([
    "Administrador",
    "admin",
    "Gerente",
    "Presidente",
    "Vice-Presidente",
    "Diretora",
    "Diretor-Geral",
    "Sócio",
    "socio",
    "Sócia",
    "CEO",
    "ceo",
    "Vogal",
    "Fundador",
    "Cofundador",
    "Dono",
    "Proprietária",
    "proprietario",
  ])("matches %p", (role) => {
    expect(hasDirectorRole([role])).toBe(true);
  });

  test.each(["Consultor", "Assessor", "Membro", "Subgerente", "Socióloga"])("does not match %p", (role) => {
    expect(hasDirectorRole([role])).toBe(false);
  });

  test("an empty iterable does not match", () => {
    expect(hasDirectorRole([])).toBe(false);
  });

  test("any matching role among several matches", () => {
    expect(hasDirectorRole(["Consultor", "Membro", "Gerente"])).toBe(true);
  });

  test.todo(
    "BUG: hasDirectorRole misses the pre-1990 spelling director/directora, so such roles fall to tier C",
    () => {
      expect(hasDirectorRole(["Director"])).toBe(true);
      expect(hasDirectorRole(["Directora-Executiva"])).toBe(true);
    },
  );

  test.todo(
    "BUG: hasDirectorRole matches clerical administrativo/administrativa via the admin prefix, inflating tier B",
    () => {
      expect(hasDirectorRole(["Técnica Administrativa"])).toBe(false);
      expect(hasDirectorRole(["Assistente Administrativo"])).toBe(false);
    },
  );
});

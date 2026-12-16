import { describe, expect, test } from "bun:test";
import {
  decodeEntities,
  parseNifName,
  parseNifNameList,
  toBool,
  toIsoDate,
  toNumber,
  toString,
} from "@/sources/base/normalize";

describe("decodeEntities", () => {
  test("decodes the named entities", () => {
    expect(decodeEntities("&amp; &lt; &gt; &quot; &apos; &nbsp;")).toBe(`& < > " ' ` + " ");
  });

  test("decodes decimal and hex numeric entities", () => {
    expect(decodeEntities("&#233;")).toBe("é");
    expect(decodeEntities("&#xE9;")).toBe("é");
  });

  test("keeps unknown entities", () => {
    expect(decodeEntities("a &foo; b")).toBe("a &foo; b");
  });

  test("decodes one level only", () => {
    expect(decodeEntities("&amp;amp;")).toBe("&amp;");
  });
});

describe("parseNifName", () => {
  test("anchors on the leading NIF so names may contain ' - '", () => {
    expect(parseNifName("123456789 - Alfa - Importação e Exportação, Lda")).toEqual({
      nif: "123456789",
      name: "Alfa - Importação e Exportação, Lda",
    });
  });

  test("tolerates missing spaces around the hyphen", () => {
    expect(parseNifName("123456789-Alfa")).toEqual({ nif: "123456789", name: "Alfa" });
  });

  test("decodes entities in the name", () => {
    expect(parseNifName("123456789 - Alfa &amp; Beta")?.name).toBe("Alfa & Beta");
  });

  test("trims surrounding whitespace", () => {
    expect(parseNifName("  123456789 - Alfa  ")).toEqual({ nif: "123456789", name: "Alfa" });
  });

  test.each([
    ["8 digits", "12345678 - Alfa"],
    ["10 digits", "1234567890 - Alfa"],
    ["empty string", ""],
    ["null", null],
    ["undefined", undefined],
    ["empty name", "123456789 - "],
  ])("returns null for %s", (_label, raw) => {
    expect(parseNifName(raw)).toBeNull();
  });
});

describe("parseNifNameList", () => {
  test.each([
    ["\\n", "\n"],
    ["\\r\\n", "\r\n"],
    [";", ";"],
  ])("splits on %s", (_label, sep) => {
    expect(parseNifNameList(`123456789 - Alfa${sep}987654321 - Beta`)).toEqual([
      { nif: "123456789", name: "Alfa" },
      { nif: "987654321", name: "Beta" },
    ]);
  });

  test("de-duplicates a repeated NIF, keeping the first occurrence", () => {
    expect(parseNifNameList("123456789 - Alfa\n123456789 - Outra")).toEqual([
      { nif: "123456789", name: "Alfa" },
    ]);
  });

  test("returns [] for empty input", () => {
    expect(parseNifNameList("")).toEqual([]);
    expect(parseNifNameList(null)).toEqual([]);
  });

  test("keeps a digit run shorter than a NIF inside the name", () => {
    expect(parseNifNameList("123456789 - Alfa 2020 Lda")).toEqual([
      { nif: "123456789", name: "Alfa 2020 Lda" },
    ]);
  });

  test("back-to-back entities on one line: finds both NIFs and the second name", () => {
    const out = parseNifNameList("123456789 - Alfa 987654321 - Beta");
    expect(out.map((e) => e.nif)).toEqual(["123456789", "987654321"]);
    expect(out[1]?.name).toBe("Beta");
  });

  test.todo(
    "BUG: parseNifNameList back-to-back entities on one line put the next entity into the first name " +
      "(the line parse claims NIF 1 with a greedy name and the fallback skips it as already seen)",
    () => {
      expect(parseNifNameList("123456789 - Alfa 987654321 - Beta").map((e) => e.name)).toEqual([
        "Alfa",
        "Beta",
      ]);
    },
  );
});

describe("key=value records (IMPIC format since Dec 2026)", () => {
  const ip =
    "nifEntContrato=503933813|descEntContrato=Infraestruturas de Portugal|codPaisEntContrato=PRT|NUTsCod=PT170|NUTsDesc=Área Metropolitana de Lisboa|tipoEntidade=Empresa pública";

  test("parseNifName reads nifEntContrato and descEntContrato", () => {
    expect(parseNifName(ip)).toEqual({ nif: "503933813", name: "Infraestruturas de Portugal" });
  });

  test("foreign entities (nifEntContrato=-) yield no PT entity", () => {
    expect(
      parseNifName("nifEntContrato=-|descEntContrato=EBSCO Information Services S.L.U.|codPaisEntContrato=ESP"),
    ).toBeNull();
  });

  test("names keep ' - ', '|' and decoded entities", () => {
    expect(parseNifName("nifEntContrato=501334610|descEntContrato=MMAS - Dragagens &amp; Obras|S.A.|codPaisEntContrato=PRT")).toEqual({
      nif: "501334610",
      name: "MMAS - Dragagens & Obras|S.A.",
    });
  });

  test("parseNifNameList splits one record per line and skips foreign ones", () => {
    const raw = [
      "nifEntContrato=501334610|descEntContrato=MMAS - Dragagens, S.A.|codPaisEntContrato=PRT|adjudicatarioPME=Sim",
      "nifEntContrato=-|descEntContrato=Acme GmbH|codPaisEntContrato=DEU",
      "nifEntContrato=500101531|descEntContrato=ETERMAR - ENGENHARIA, S.A.|codPaisEntContrato=PRT",
    ].join("\n");
    expect(parseNifNameList(raw)).toEqual([
      { nif: "501334610", name: "MMAS - Dragagens, S.A." },
      { nif: "500101531", name: "ETERMAR - ENGENHARIA, S.A." },
    ]);
  });

  test("parseNifNameList keeps a ';' inside a name", () => {
    expect(parseNifNameList("nifEntContrato=123456789|descEntContrato=Alfa; Beta Lda|codPaisEntContrato=PRT")).toEqual([
      { nif: "123456789", name: "Alfa; Beta Lda" },
    ]);
  });
});

// TZ safety: only date-only ISO strings (parsed as UTC) and Date objects are pinned;
// local date-time strings like "2024-01-15 10:00" depend on the machine timezone.
describe("toIsoDate", () => {
  test("parses a date-only ISO string as UTC midnight", () => {
    expect(toIsoDate("2024-01-15")).toBe("2024-01-15T00:00:00.000Z");
  });

  test("returns the ISO string of a valid Date", () => {
    expect(toIsoDate(new Date(Date.UTC(2024, 0, 15, 10, 30)))).toBe("2024-01-15T10:30:00.000Z");
  });

  test.each([
    ["null", null],
    ["undefined", undefined],
    ["empty string", ""],
    ["NULL", "NULL"],
    ["garbage", "garbage"],
    ["dd/mm/yyyy", "15/01/2024"],
    ["invalid Date", new Date(Number.NaN)],
  ])("returns null for %s", (_label, v) => {
    expect(toIsoDate(v)).toBeNull();
  });
});

describe("toNumber", () => {
  test("accepts a decimal comma", () => {
    expect(toNumber("1234,56")).toBe(1234.56);
  });

  test("passes numbers through and trims strings", () => {
    expect(toNumber(42)).toBe(42);
    expect(toNumber(" 12 ")).toBe(12);
  });

  test("current behavior: a dot thousands separator is read as a decimal point", () => {
    expect(toNumber("1.234,56")).toBe(1.234);
  });

  test.each([
    ["NULL", "NULL"],
    ["empty string", ""],
    ["null", null],
    ["abc", "abc"],
    ["NaN", Number.NaN],
  ])("returns null for %s", (_label, v) => {
    expect(toNumber(v)).toBeNull();
  });
});

describe("toString", () => {
  test("trims and decodes entities", () => {
    expect(toString("  a &amp; b ")).toBe("a & b");
  });

  test("stringifies 0", () => {
    expect(toString(0)).toBe("0");
  });

  test.each([
    ["null", null],
    ["undefined", undefined],
    ["empty string", ""],
    ["whitespace only", "   "],
    ["NULL", "NULL"],
    ["padded NULL", " NULL "],
  ])("returns null for %s", (_label, v) => {
    expect(toString(v)).toBeNull();
  });
});

describe("toBool", () => {
  test.each(["sim", " SIM ", "true", "1", 1, true])("%p → true", (v) => {
    expect(toBool(v)).toBe(true);
  });

  test.each(["não", "NÃO", "nao", "false", "0", 0])("%p → false", (v) => {
    expect(toBool(v)).toBe(false);
  });

  test.each(["talvez", "", "NULL", null])("%p → null", (v) => {
    expect(toBool(v)).toBeNull();
  });
});

import { describe, expect, test } from "bun:test";
import { nineDigit, parseNumeric } from "@/analysis/lib/declared-links";

describe("nineDigit", () => {
  test.each([
    ["a 9-digit string", "123456789"],
    ["a padded 9-digit string", " 123456789 "],
    ["a 9-digit number", 123456789],
  ])("accepts %s", (_label, v) => {
    expect(nineDigit(v)).toBe("123456789");
  });

  test.each([
    ["8 digits", "12345678"],
    ["10 digits", "1234567890"],
    ["a non-digit", "12345678a"],
    ["null", null],
    ["undefined", undefined],
    ["empty string", ""],
    ["a fractional number", 12345678.9],
  ])("returns null for %s", (_label, v) => {
    expect(nineDigit(v)).toBeNull();
  });
});

describe("parseNumeric", () => {
  test("parses dotted decimals, numbers, padded strings and a trailing %", () => {
    expect(parseNumeric("12.5")).toBe(12.5);
    expect(parseNumeric(12.5)).toBe(12.5);
    expect(parseNumeric(" 7 ")).toBe(7);
    expect(parseNumeric("50%")).toBe(50);
  });

  // Unlike toNumber (src/sources/base/normalize.ts), parseNumeric does not accept a
  // decimal comma: parseFloat stops at the comma. Latent only — committed share
  // values carry no comma today.
  test("current behavior: a decimal comma truncates", () => {
    expect(parseNumeric("12,5")).toBe(12);
  });

  test.each([
    ["empty string", ""],
    ["null", null],
    ["undefined", undefined],
    ["abc", "abc"],
    ["NULL", "NULL"],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
  ])("returns null for %s", (_label, v) => {
    expect(parseNumeric(v)).toBeNull();
  });
});

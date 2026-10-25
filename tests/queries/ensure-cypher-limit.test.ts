import { describe, expect, test } from "vitest";

import { ensureCypherDefaultLimit } from "~/features/visualizer/queries/ensure-cypher-limit";

describe("ensureCypherDefaultLimit", () => {
  test("appends LIMIT when the last statement has none", () => {
    const prepared = ensureCypherDefaultLimit("MATCH (n) RETURN n");
    expect(prepared.appended).toBe(true);
    expect(prepared.query).toBe("MATCH (n) RETURN n LIMIT 1000");
  });

  test("leaves an existing LIMIT in any case", () => {
    const prepared = ensureCypherDefaultLimit("MATCH (n) RETURN n limit 25");
    expect(prepared.appended).toBe(false);
    expect(prepared.query).toBe("MATCH (n) RETURN n limit 25");
  });

  test("leaves a top-level SKIP", () => {
    const prepared = ensureCypherDefaultLimit("MATCH (n) RETURN n SKIP 5");
    expect(prepared.appended).toBe(false);
  });

  test("only rewrites the last statement", () => {
    const prepared = ensureCypherDefaultLimit(
      "MATCH (n) RETURN n LIMIT 10; MATCH (m) RETURN m"
    );
    expect(prepared.appended).toBe(true);
    expect(prepared.query).toBe(
      "MATCH (n) RETURN n LIMIT 10; MATCH (m) RETURN m LIMIT 1000"
    );
  });

  test("ignores LIMIT inside a string or a nested call", () => {
    const inString = ensureCypherDefaultLimit(
      "MATCH (n) WHERE n.name = 'LIMIT 1' RETURN n"
    );
    expect(inString.appended).toBe(true);
    expect(inString.query).toContain("LIMIT 1000");

    const nested = ensureCypherDefaultLimit(
      "MATCH (n) WHERE n.x = size(split('LIMIT', ',')) RETURN n"
    );
    expect(nested.appended).toBe(true);
  });

  test("keeps a trailing semicolon", () => {
    const prepared = ensureCypherDefaultLimit("MATCH (n) RETURN n;");
    expect(prepared.query).toBe("MATCH (n) RETURN n LIMIT 1000;");
  });
});

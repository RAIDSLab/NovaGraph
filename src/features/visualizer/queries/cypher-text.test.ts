import { describe, expect, it } from "vitest";

import { isReadOnlyCypher } from "./cypher-text";

describe("isReadOnlyCypher", () => {
  it("accepts plain reads", () => {
    expect(isReadOnlyCypher("MATCH (n) RETURN n")).toBe(true);
    expect(
      isReadOnlyCypher(
        "MATCH (a:Airport {id: 'ANC'})-[:Route]-(n) OPTIONAL MATCH (n)-[:Route]-(m) RETURN n.id, COUNT(DISTINCT m.id);"
      )
    ).toBe(true);
    expect(isReadOnlyCypher("UNWIND [1, 2] AS x RETURN x; RETURN 1")).toBe(
      true
    );
  });

  it("ignores keywords inside strings, comments, names and properties", () => {
    expect(isReadOnlyCypher("MATCH (n {name: 'DELETE me'}) RETURN n")).toBe(
      true
    );
    expect(isReadOnlyCypher("// SET\nMATCH (n) RETURN n.set")).toBe(true);
    expect(isReadOnlyCypher("MATCH (n:`CREATE`) RETURN n")).toBe(true);
  });

  it("rejects anything that may change the graph", () => {
    expect(isReadOnlyCypher("MATCH (n {id: 'ANC'}) DETACH DELETE n")).toBe(
      false
    );
    expect(isReadOnlyCypher("MATCH (n) SET n.x = 1")).toBe(false);
    expect(isReadOnlyCypher("CREATE (:Airport {id: 'X'})")).toBe(false);
    expect(isReadOnlyCypher("MATCH (n) RETURN n; CREATE (:A {id: 1})")).toBe(
      false
    );
    expect(isReadOnlyCypher("CALL show_tables() RETURN *")).toBe(false);
    expect(isReadOnlyCypher("")).toBe(false);
  });
});

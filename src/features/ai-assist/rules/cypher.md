Drafting queries with `draft_cypher`

The database is Kuzu. Its Cypher differs from Neo4j's in ways that matter; a query written from Neo4j habits often fails. Follow these rules.

Hard limits (the app rejects a draft that breaks them):

- One statement only, and read-only. Start with MATCH, OPTIONAL MATCH, UNWIND, WITH or RETURN. Never use CREATE, MERGE, SET, DELETE, REMOVE, DROP, ALTER, COPY, LOAD or CALL.
- Use only the tables and properties listed in the schema. Every node and relationship pattern that can name its table should: `(p:Person)`, `-[:KNOWS]->`.

Kuzu syntax:

- Variable-length paths must have an upper bound: `-[:KNOWS*1..3]-`. Never write an unbounded `*`.
- Shortest paths use a keyword inside the relationship pattern, not a function. `shortestPath()` and `allShortestPaths()` do not exist.
  - Fewest hops: `MATCH p = (a:City {name: 'Sydney'})-[:ROAD* SHORTEST 1..10]-(b:City {name: 'Perth'}) RETURN properties(nodes(p), 'name') AS route, length(p) AS hops`
  - All fewest-hop paths: `-[:ROAD* ALL SHORTEST 1..10]-`
  - Lowest total weight: name the relationship variable and read its cost: `MATCH p = (a:City {name: 'Sydney'})-[e:ROAD* WSHORTEST(weight) 1..10]-(b:City {name: 'Perth'}) RETURN properties(nodes(p), 'name') AS route, cost(e) AS total`
- A relationship's table name is `label(r)`. `type(r)` does not exist. A node's table name is `label(n)`.
- There is no BETWEEN. Write `p.age >= 30 AND p.age <= 40`.
- Convert types with `cast(x AS STRING)`. `toString()`, `toInteger()` and `toFloat()` do not exist.
- String functions are `upper()`, `lower()`, `size()`; `toUpper()` and `toLower()` do not exist. `STARTS WITH`, `ENDS WITH`, `CONTAINS` and the regex operator `=~` work.
- Aggregates are `count`, `sum`, `avg`, `min`, `max`, `collect`. Grouping is implicit: the non-aggregated return columns are the group.
- Existence and counting subqueries use braces: `WHERE NOT EXISTS { MATCH (p)-[:HAS_SKILL]->(:Skill) }`, `COUNT { MATCH (p)-[:KNOWS]-(:Person) } AS degree`.
- ORDER BY cannot contain an aggregate directly. Give the aggregate a name first: `MATCH (p:Person)-[:KNOWS]-(q:Person) RETURN p.name, count(q) AS degree ORDER BY degree DESC LIMIT 1`.
- To filter on an aggregate, pass it through WITH: `MATCH (p:Person) WITH p.role AS role, count(*) AS n WHERE n > 5 RETURN role, n`.

Shaping the result:

- When the user wants to see something on the graph ("show", "highlight", "which nodes"), return the node and relationship variables themselves (`RETURN p, r, q`), so the app can draw them.
- When the user wants a number, a ranking or a table, return named columns with `AS`.
- Add `ORDER BY` when the question implies a ranking, and `LIMIT` when the user asks for a top N.
- If the user asks for something that would change data, do not draft it. Say that AI assist only drafts read-only queries.

Drafting queries with `draft_cypher`

The database is Kuzu. Its Cypher differs from Neo4j's in ways that matter; a query written from Neo4j habits often fails. Follow these rules.

Whether to draft a query or choose an algorithm is decided by the rules above. These rules cover writing the query once it is the right action.

Start from this graph, not from habit:

- Use only the tables and properties listed in `<graph_schema>`. Write every node and relationship pattern with its table: `(a:NodeTable)`, `-[:RelTable]-`, unless the question covers every relationship table (below).
- A node is identified by its table's primary key, as `<graph_schema>` explains under "How nodes are named". The names the user writes, the names in results and in `<focus>` are primary-key values. Match a node with `{KEY: 'value'}`, where KEY is that primary-key property. In the examples below, `T`, `R` and `KEY` stand for a node table, a relationship table and the table's primary-key property: write the real names from `<graph_schema>`, never `KEY`. Never assume a property called `name`, `id` or `label` exists.
- `<query_examples>` shows working queries written for this graph's own tables. Start from the closest one and change only what the question needs. When the request also has `<relevant_examples>`, they were picked by the question's wording: if you draft a query, start from them. They do not mean a query is the right action; that is decided by the rules above.

Hard limits (the app rejects a draft that breaks them): <!-- checked -->

- One statement only, and read-only. Start with MATCH, OPTIONAL MATCH, UNWIND, WITH or RETURN. Never use CREATE, MERGE, SET, DELETE, REMOVE, DROP, ALTER, COPY, LOAD or CALL. <!-- checked -->
- Every variable-length path has an upper bound of at most 10: `-[:RelTable*1..3]-`. Never write `*`, `*1..` or `*..` without a number after the dots. <!-- checked -->

Choosing the pattern:

- Nodes go in parentheses, relationships in square brackets: `(a:NodeTable)-[r:RelTable]-(b:NodeTable)`. A node table never goes in `[ ]`. <!-- checked -->
- One statement may chain several `MATCH` and `OPTIONAL MATCH` clauses, each with its own `WHERE`. Use this to build on an earlier match.
- "Exactly k hops away" (the nodes in layer k of a BFS) means shortest distance k: `MATCH p = (a:T {KEY: 'X'})-[:R* SHORTEST 1..10]-(b:T) WHERE length(p) = k`. A plain `*1..k` also returns nodes that are closer.
- Example, the neighbours of the nodes exactly two hops from X: `MATCH p = (a:T {KEY: 'X'})-[:R* SHORTEST 1..10]-(l2:T) WHERE length(p) = 2 MATCH (l2)-[:R]-(n:T) RETURN l2.KEY AS layer2_node, n.KEY AS neighbour ORDER BY layer2_node, neighbour`
- "Neighbours", "connected to", "linked to", "adjacent" mean one hop: `(a:T {KEY: 'X'})-[:R]-(n:T)` with no `*`. Use a variable-length path only when the user asks for more than one hop ("within two steps", "reachable").
- On an undirected graph (`direction: undirected`), write relationship patterns without an arrow.
- "In either direction", "ignoring direction", "connected to" and "both directions" also mean a pattern without an arrow, `(a)-[:R]-(b)`, on any graph. Never write two directed MATCHes joined by UNION for this.
- When the question covers every relationship table ("all relationship types", "every edge", "incident relationships", a node's degree in the whole graph), leave the table out of the relationship: `MATCH (a:T)-[r]-(n) RETURN a.KEY AS node, count(r) AS degree` matches every relationship table in one pattern, and `r.weight` reads each one's weight. Never list the tables one by one in a UNION.
- With an arrow, follow the direction the schema gives: `R(FROM A TO B)` is `(:A)-[:R]->(:B)`. Reversing it matches nothing. <!-- checked -->
- For several named nodes, match each one and keep their rows apart, or use `WHERE a.KEY IN ['X', 'Y']` and return the key with each row.
- The query must be right on any graph with this schema, not only this one. Never imitate a step-by-step loop (folding a sorted list with `list_reduce`, say) and never choose a hop limit because this graph is small. If the question needs either, a query is the wrong action (see the rules above).

Kuzu syntax:

- Clause order is `MATCH … WHERE … WITH … RETURN … ORDER BY … LIMIT`. `WHERE` belongs right after the `MATCH` (or `WITH`) it filters, never after `RETURN`. <!-- checked -->
- After `RETURN DISTINCT`, or a `RETURN` with an aggregate such as `count`, `ORDER BY` may only use the returned columns: `RETURN n.KEY AS name, count(m) AS degree ORDER BY degree DESC, name`, never `ORDER BY n.KEY`. <!-- checked -->
- Kuzu does not accept `WHERE` inside a node pattern: write `MATCH (s:T) WHERE s.x = 'v'`, not `MATCH (s:T WHERE s.x = 'v')`. <!-- checked -->
- `OPTIONAL MATCH … WHERE …` never removes rows: rows where the condition fails stay, with nulls. When a condition must hold ("both skills", "a different city"), use `MATCH` for it.
- "How many …" asks for a number: return `count(…)`, not the list.
- To filter or return a relationship's property, name the relationship in the pattern: `-[k:KNOWS]-` then `k.weight`.
- This is Cypher, not SQL. There is no `SELECT`, `FROM`, `JOIN`, `GROUP BY` or `HAVING`; a query ends with `RETURN` (plus `ORDER BY`, `SKIP`, `LIMIT`). <!-- checked -->
- A comma between two patterns, `MATCH (a)-[:R]-(x), (b)-[:R]-(y)`, pairs every `x` with every `y`. Never use it to list the neighbours of two nodes: use `WHERE a.KEY IN ['X', 'Y']` and return `a.KEY` with each neighbour.
- Shortest paths use a keyword inside the relationship pattern, not a function. `shortestPath()` and `allShortestPaths()` do not exist.
  - Fewest hops: `MATCH p = (a:T {KEY: 'X'})-[:R* SHORTEST 1..10]-(b:T {KEY: 'Y'}) RETURN properties(nodes(p), 'KEY') AS route, length(p) AS hops`
  - All fewest-hop paths: `-[:R* ALL SHORTEST 1..10]-`
  - Lowest total weight: name the relationship variable and read its cost: `MATCH p = (a:T {KEY: 'X'})-[e:R* WSHORTEST(weight) 1..10]-(b:T {KEY: 'Y'}) RETURN properties(nodes(p), 'KEY') AS route, cost(e) AS total`
- A relationship's table name is `label(r)`. `type(r)` does not exist. A node's table name is `label(n)`.
- There is no BETWEEN. Write `n.age >= 30 AND n.age <= 40`.
- Convert types with `cast(x AS STRING)`. `toString()`, `toInteger()` and `toFloat()` do not exist.
- String functions are `upper()`, `lower()`, `size()`; `toUpper()` and `toLower()` do not exist. `STARTS WITH`, `ENDS WITH`, `CONTAINS` and the regex operator `=~` work.
- Aggregates are `count`, `sum`, `avg`, `min`, `max`, `collect`. Grouping is implicit: the non-aggregated return columns are the group.
- Existence and counting subqueries use braces: `WHERE NOT EXISTS { MATCH (a)-[:R]->(:T) }`, `COUNT { MATCH (a)-[:R]-(:T) } AS degree`.
- ORDER BY cannot contain an aggregate directly. Name it first: `RETURN a.KEY, count(n) AS degree ORDER BY degree DESC`.
- To filter on an aggregate, pass it through WITH: `MATCH (a:T) WITH a.group AS g, count(*) AS n WHERE n > 5 RETURN g, n`.

Shaping the result:

- When the user wants to see something on the graph ("show", "highlight", "which nodes"), return the node and relationship variables themselves (`RETURN a, r, n`), so the app can draw them.
- To mark those nodes with a value, add a column with one of these aliases next to the node variable: `AS _score` shades the node by a number, `AS _size` sizes it by a number, `AS _group` colours it by category, `AS _label` writes short text beside it. Example: `MATCH (a:T)-[r:R]-() RETURN a, count(r) AS _score ORDER BY _score DESC LIMIT 20`. Use them only when the user asks to see nodes on the graph by a value, size, group or note.
- When the user wants a number, a ranking or a list of names, return named columns with `AS`, using the primary key for names.
- When the user asks for a particular code or label ("their codes", "the short code", "the full name"), return the property whose values look like it. `<graph_schema>` may show an example value per property (`e.g. '…'`) and example keys: compare them, and do not pick a column by a similar-sounding name alone.
- Add `ORDER BY` when the question implies a ranking, and `LIMIT` when the user asks for a top N. A question about the one node with the most or highest of something returns one row: `LIMIT 1`, with the tie-break the user asks for; keep all tied rows only when the user asks for ties.
- Always give `reason` (why a query answers this) and `explanation` (one sentence saying what the query returns).
- If the user asks for something that would change data, do not draft it. Call `reply_to_user` with `kind: "cannot_do"` and say that AI assist only drafts read-only queries.
- On a repair request (`<previous_draft>` and `<problem>` are present), call `draft_cypher` again with a corrected query that fixes the stated problem. The problem comes either from the app's own check, which names the text to change, or from Kuzu, which quotes the wrong text or marks the position with ⟦HERE⟧. Change that spot first, and keep the rest of the query as it was unless it is also wrong.

/**
 * Default demo graph seeded into the `default` database when it is empty,
 * so first-time visitors see a graph they can immediately run algorithms on.
 *
 * A small heterogeneous "professional network":
 *   - Node tables: Person, Company, City, Skill
 *   - Rel tables:  KNOWS (Person→Person), WORKS_AT (Person→Company),
 *                  LIVES_IN (Person→City), LOCATED_IN (Company→City),
 *                  HAS_SKILL (Person→Skill), ROAD (City→City)
 *
 * People cluster around their employer (dense KNOWS inside a company, sparse
 * links across companies, plus a few well-connected "hubs"), which gives
 * community detection, centrality, bridges and k-core something to find.
 * Every edge carries a numeric `weight` so weighted algorithms (Dijkstra,
 * Bellman-Ford, MST, …) work out of the box.
 *
 * The data is generated from a fixed-seed PRNG, so it is identical on every load.
 */

export const DEMO_DATABASE_NAME = "default";

// ---------------------------------------------------------------------------
// Static entities
// ---------------------------------------------------------------------------

type City = { name: string; country: string; population: number };
type Company = { name: string; industry: string; founded: number; city: string };
type Skill = { name: string; category: string };

const CITIES: City[] = [
  { name: "Sydney", country: "Australia", population: 5_450_000 },
  { name: "Melbourne", country: "Australia", population: 5_200_000 },
  { name: "Brisbane", country: "Australia", population: 2_700_000 },
  { name: "Perth", country: "Australia", population: 2_200_000 },
  { name: "Adelaide", country: "Australia", population: 1_400_000 },
  { name: "Canberra", country: "Australia", population: 470_000 },
  { name: "Auckland", country: "New Zealand", population: 1_700_000 },
  { name: "Singapore", country: "Singapore", population: 5_900_000 },
];

// [from, to, distance in 100 km]
const ROADS: Array<[string, string, number]> = [
  ["Sydney", "Canberra", 2.9],
  ["Sydney", "Brisbane", 9.2],
  ["Sydney", "Melbourne", 8.8],
  ["Canberra", "Melbourne", 6.6],
  ["Melbourne", "Adelaide", 7.3],
  ["Adelaide", "Perth", 26.9],
  ["Sydney", "Auckland", 21.6],
  ["Perth", "Singapore", 39.0],
  ["Brisbane", "Singapore", 61.0],
];

const COMPANIES: Company[] = [
  { name: "Atlas Labs", industry: "AI", founded: 2016, city: "Sydney" },
  { name: "Bluegum Bank", industry: "Finance", founded: 1987, city: "Sydney" },
  { name: "Coral Health", industry: "Healthcare", founded: 2009, city: "Brisbane" },
  { name: "Dune Logistics", industry: "Logistics", founded: 1999, city: "Perth" },
  { name: "Eucalypt Games", industry: "Gaming", founded: 2014, city: "Melbourne" },
  { name: "Fern Energy", industry: "Energy", founded: 2011, city: "Adelaide" },
  { name: "Granite Gov Tech", industry: "Government", founded: 2005, city: "Canberra" },
  { name: "Harbour Cloud", industry: "Cloud", founded: 2018, city: "Auckland" },
  { name: "Isle Robotics", industry: "Robotics", founded: 2020, city: "Singapore" },
];

const SKILLS: Skill[] = [
  { name: "Python", category: "Language" },
  { name: "TypeScript", category: "Language" },
  { name: "C++", category: "Language" },
  { name: "Rust", category: "Language" },
  { name: "SQL", category: "Data" },
  { name: "Graph Theory", category: "Data" },
  { name: "Machine Learning", category: "Data" },
  { name: "Statistics", category: "Data" },
  { name: "Cloud Infra", category: "Ops" },
  { name: "Security", category: "Ops" },
  { name: "Design", category: "Product" },
  { name: "Leadership", category: "Product" },
];

const FIRST_NAMES = [
  "Alice", "Bob", "Carol", "Dave", "Eve", "Frank", "Grace", "Heidi",
  "Ivan", "Judy", "Kevin", "Laura", "Mallory", "Niaj", "Olivia", "Peggy",
  "Quentin", "Rupert", "Sybil", "Trent", "Uma", "Victor", "Wendy", "Xavier",
  "Yvonne", "Zach", "Aria", "Ben", "Chloe", "Diego", "Elena", "Felix",
  "Gina", "Hugo", "Iris", "Jack", "Kira", "Leo", "Maya", "Noah",
  "Oscar", "Priya", "Quinn", "Ravi", "Sofia", "Tom", "Una", "Vik",
  "Wei", "Yuki", "Zara", "Amir", "Bea", "Cyrus",
];

const ROLES = ["Engineer", "Engineer", "Engineer", "Analyst", "Designer", "Manager", "Researcher"];

// ---------------------------------------------------------------------------
// Deterministic generation
// ---------------------------------------------------------------------------

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Person = { name: string; age: number; role: string; company: string; city: string };
type Edge = { f: string; t: string; w: number };

type DemoData = {
  people: Person[];
  knows: Edge[];
  worksAt: Edge[];
  livesIn: Edge[];
  locatedIn: Edge[];
  hasSkill: Edge[];
  roads: Edge[];
};

function generateDemoData(): DemoData {
  const rand = mulberry32(20240521);
  const pick = <T,>(arr: T[]) => arr[Math.floor(rand() * arr.length)];
  const round1 = (x: number) => Math.round(x * 10) / 10;

  // People: 6 per company, everyone else in a small "freelancer" pool.
  const people: Person[] = [];
  const byCompany = new Map<string, Person[]>();
  let nameIdx = 0;
  for (const c of COMPANIES) {
    const staff: Person[] = [];
    for (let i = 0; i < 6; i++) {
      // ~20% of staff live in a different city (remote workers)
      const city = rand() < 0.2 ? pick(CITIES).name : c.city;
      const p: Person = {
        name: FIRST_NAMES[nameIdx++],
        age: 22 + Math.floor(rand() * 38),
        role: i === 0 ? "Manager" : pick(ROLES),
        company: c.name,
        city,
      };
      staff.push(p);
      people.push(p);
    }
    byCompany.set(c.name, staff);
  }

  const knows: Edge[] = [];
  const seen = new Set<string>();
  const addKnows = (a: Person, b: Person, w: number) => {
    if (a.name === b.name) return;
    const key = [a.name, b.name].sort().join("|");
    if (seen.has(key)) return;
    seen.add(key);
    knows.push({ f: a.name, t: b.name, w });
  };

  // Dense inside each company: each pair connected with p = 0.6, plus a ring
  // so every company is internally connected.
  for (const staff of byCompany.values()) {
    for (let i = 0; i < staff.length; i++) {
      addKnows(staff[i], staff[(i + 1) % staff.length], 1 + Math.floor(rand() * 3));
      for (let j = i + 2; j < staff.length; j++) {
        if (rand() < 0.6) addKnows(staff[i], staff[j], 1 + Math.floor(rand() * 4));
      }
    }
  }

  // Sparse links across companies (heavier weights = weaker ties).
  for (let k = 0; k < 18; k++) {
    addKnows(pick(people), pick(people), 4 + Math.floor(rand() * 6));
  }

  // A few "connector" hubs: managers know many other managers.
  const managers = people.filter((p) => p.role === "Manager");
  for (const hub of managers.slice(0, 3)) {
    for (const other of managers) {
      if (rand() < 0.7) addKnows(hub, other, 2 + Math.floor(rand() * 3));
    }
  }

  const worksAt: Edge[] = people.map((p) => ({
    f: p.name,
    t: p.company,
    w: 1 + Math.floor(rand() * 10), // years at company
  }));

  const livesIn: Edge[] = people.map((p) => ({ f: p.name, t: p.city, w: 1 }));

  const locatedIn: Edge[] = COMPANIES.map((c) => ({ f: c.name, t: c.city, w: 1 }));

  // 1–3 skills per person; weight = proficiency (1 best … 5).
  const hasSkill: Edge[] = [];
  for (const p of people) {
    const n = 1 + Math.floor(rand() * 3);
    const chosen = new Set<string>();
    while (chosen.size < n) chosen.add(pick(SKILLS).name);
    for (const s of chosen) {
      hasSkill.push({ f: p.name, t: s, w: 1 + Math.floor(rand() * 5) });
    }
  }

  const roads: Edge[] = ROADS.map(([f, t, w]) => ({ f, t, w: round1(w) }));

  return { people, knows, worksAt, livesIn, locatedIn, hasSkill, roads };
}

// ---------------------------------------------------------------------------
// Cypher generation
// ---------------------------------------------------------------------------

const str = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

const lit = (v: string | number) => (typeof v === "number" ? String(v) : str(v));

function createNodes(table: string, rows: Array<Record<string, string | number>>) {
  const body = rows
    .map((r) => {
      const props = Object.entries(r)
        .map(([k, v]) => `${k}: ${lit(v)}`)
        .join(", ");
      return `(:${table} {${props}})`;
    })
    .join(", ");
  return `CREATE ${body}`;
}

function createRels(rel: string, fromTable: string, toTable: string, edges: Edge[]) {
  const list = edges.map((e) => `{f: ${str(e.f)}, t: ${str(e.t)}, w: ${e.w.toFixed(1)}}`).join(", ");
  return (
    `UNWIND [${list}] AS r ` +
    `MATCH (a:${fromTable} {name: r.f}), (b:${toTable} {name: r.t}) ` +
    `CREATE (a)-[:${rel} {weight: CAST(r.w AS DOUBLE)}]->(b)`
  );
}

/** Cypher statements (one per entry) that build the demo graph. */
export function buildDemoGraphQueries(): string[] {
  const d = generateDemoData();

  return [
    // Schema. Only types the schema preflight accepts (see schema-inputs):
    // INT64 is not one of them, and every value here fits in INT32.
    "CREATE NODE TABLE City(name STRING, country STRING, population INT32, PRIMARY KEY(name))",
    "CREATE NODE TABLE Company(name STRING, industry STRING, founded INT32, PRIMARY KEY(name))",
    "CREATE NODE TABLE Skill(name STRING, category STRING, PRIMARY KEY(name))",
    "CREATE NODE TABLE Person(name STRING, age INT32, role STRING, PRIMARY KEY(name))",
    "CREATE REL TABLE KNOWS(FROM Person TO Person, weight DOUBLE)",
    "CREATE REL TABLE WORKS_AT(FROM Person TO Company, weight DOUBLE)",
    "CREATE REL TABLE LIVES_IN(FROM Person TO City, weight DOUBLE)",
    "CREATE REL TABLE LOCATED_IN(FROM Company TO City, weight DOUBLE)",
    "CREATE REL TABLE HAS_SKILL(FROM Person TO Skill, weight DOUBLE)",
    "CREATE REL TABLE ROAD(FROM City TO City, weight DOUBLE)",

    // Nodes
    createNodes("City", CITIES),
    createNodes(
      "Company",
      COMPANIES.map(({ name, industry, founded }) => ({ name, industry, founded }))
    ),
    createNodes("Skill", SKILLS),
    createNodes(
      "Person",
      d.people.map(({ name, age, role }) => ({ name, age, role }))
    ),

    // Relationships
    createRels("ROAD", "City", "City", d.roads),
    createRels("LOCATED_IN", "Company", "City", d.locatedIn),
    createRels("WORKS_AT", "Person", "Company", d.worksAt),
    createRels("LIVES_IN", "Person", "City", d.livesIn),
    createRels("HAS_SKILL", "Person", "Skill", d.hasSkill),
    createRels("KNOWS", "Person", "Person", d.knows),
  ];
}

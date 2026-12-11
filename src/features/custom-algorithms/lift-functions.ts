/**
 * Lift named helpers out of run when their captured variables have known
 * types. Names are resolved by scope (block, loop head, function), so a
 * helper's own local that shares a name with one of run's does not count as
 * a capture, and helpers declared inside a loop or `if` block are lifted
 * too. Nested helpers can share state owned by run. State owned by a helper
 * stays in its own invocation, since recursion can have several live copies.
 */
import { parse } from "@babel/parser";
import {
  isBinding,
  isReferenced,
  isTSType,
  VISITOR_KEYS,
  type Expression,
  type FunctionDeclaration,
  type Identifier,
  type Node,
  type TSType,
  type VariableDeclaration,
} from "@babel/types";

type Edit = { start: number; end: number; text: string };
type Occurrence = {
  node: Identifier;
  parent: Node;
  write: boolean;
};
type Binding = {
  id: Identifier;
  /** The node whose extent the name is visible in. */
  scope: Node;
  kind: "param" | "let" | "const" | "var" | "function";
  /** The variable statement, or the function for a param or a helper. */
  declaration: Node;
  init: Expression | null;
  refs: Occurrence[];
};

const isFunction = (node: Node) =>
  node.type === "FunctionDeclaration" ||
  node.type === "FunctionExpression" ||
  node.type === "ArrowFunctionExpression";
const opensScope = (node: Node) =>
  isFunction(node) ||
  node.type === "BlockStatement" ||
  node.type === "ForStatement" ||
  node.type === "ForInStatement" ||
  node.type === "ForOfStatement" ||
  node.type === "CatchClause";
const UNSUPPORTED = [
  "ClassDeclaration",
  "ClassExpression",
  "ObjectMethod",
  "ArrayPattern",
  "ObjectPattern",
  "AssignmentPattern",
  "RestElement",
  "ThisExpression",
  "Super",
  "MetaProperty",
  "WithStatement",
];

const scalars =
  /^(?:bool|i8|i16|i32|i64|isize|u8|u16|u32|u64|usize|f32|f64|string)$/;
const containers = /^(?:Array|StaticArray|Map|Set)$/;

function storageType(node: TSType | undefined): string | null {
  if (!node) return null;
  if (node.type === "TSBooleanKeyword") return "bool";
  if (node.type === "TSStringKeyword") return "string";
  if (node.type === "TSArrayType") {
    const element = storageType(node.elementType);
    return element && `Array<${element}>`;
  }
  if (node.type !== "TSTypeReference" || node.typeName.type !== "Identifier")
    return null;
  const name = node.typeName.name;
  const params = node.typeParameters?.params ?? [];
  if (scalars.test(name) && params.length === 0) return name;
  if (!containers.test(name) || params.length !== (name === "Map" ? 2 : 1))
    return null;
  const args = params.map(storageType);
  return args.every(Boolean) ? `${name}<${args.join(", ")}>` : null;
}

function inferredType(
  node: Expression,
  body: string,
  lookup: (name: string) => string | null = () => null
): string | null {
  if (node.type === "BooleanLiteral") return "bool";
  if (node.type === "Identifier") {
    const type = lookup(node.name);
    return type && scalars.test(type) ? type : null;
  }
  if (node.type === "ParenthesizedExpression")
    return inferredType(node.expression, body, lookup);
  // xs.length, set.size: an i32 in AssemblyScript.
  if (
    node.type === "MemberExpression" &&
    !node.computed &&
    node.property.type === "Identifier" &&
    (node.property.name === "length" || node.property.name === "size")
  )
    return "i32";
  // Arithmetic keeps its operands' type: i32 with i32 stays i32, any f64
  // makes f64 (a draft's `idCounter - 1`, 2026-11-24).
  if (
    node.type === "BinaryExpression" &&
    ["+", "-", "*", "%", "&", "|", "^", "<<", ">>"].includes(node.operator) &&
    node.left.type !== "PrivateName"
  ) {
    const left = inferredType(node.left, body, lookup);
    const right = inferredType(node.right, body, lookup);
    if (left === "i32" && right === "i32") return "i32";
    if (
      (left === "f64" || left === "i32") &&
      (right === "f64" || right === "i32")
    )
      return "f64";
    return null;
  }
  if (node.type === "StringLiteral") return "string";
  if (node.type === "TSTypeAssertion") return storageType(node.typeAnnotation);
  if (node.type === "UnaryExpression" && ["-", "+"].includes(node.operator))
    return inferredType(node.argument, body, lookup);
  if (node.type === "NumericLiteral") {
    const literal = body.slice(node.start!, node.end!);
    if (/^\d+$/.test(literal) && node.value <= 0x7fffffff) return "i32";
    return /^(?:\d+\.\d*|\.\d+)$/.test(literal) ? "f64" : null;
  }
  if (node.type === "CallExpression" && node.callee.type === "Identifier") {
    if (
      /^(?:nodeCount|edgeCount|outDegree|inDegree|degree)$/.test(
        node.callee.name
      )
    )
      return "i32";
  }
  if (node.type === "NewExpression" && node.callee.type === "Identifier") {
    const params = node.typeParameters?.params ?? [];
    const name = node.callee.name;
    if (!containers.test(name) || params.length !== (name === "Map" ? 2 : 1))
      return null;
    const args = params.map(storageType);
    return args.every(Boolean) ? `${name}<${args.join(", ")}>` : null;
  }
  return null;
}

function visit(
  node: Node,
  enter: (node: Node, parent?: Node, grandparent?: Node) => void,
  parent?: Node,
  grandparent?: Node
) {
  if (isTSType(node) || node.type === "TSTypeAnnotation") return;
  enter(node, parent, grandparent);
  const properties = node as unknown as Record<string, Node | Node[] | null>;
  for (const key of VISITOR_KEYS[node.type] ?? []) {
    const children = properties[key];
    if (Array.isArray(children)) {
      for (const child of children)
        if (child) visit(child, enter, node, parent);
    } else if (children) visit(children, enter, node, parent);
  }
}

function apply(body: string, edits: Edit[], start = 0, end = body.length) {
  let result = "";
  let cursor = start;
  for (const edit of edits.sort((a, b) => a.start - b.start || a.end - b.end)) {
    result += body.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  return result + body.slice(cursor, end);
}

export function liftNestedFunctions(
  body: string
): { code: string; fixes: string[] } | null {
  let program;
  try {
    program = parse(body, {
      sourceType: "script",
      plugins: ["typescript"],
      attachComment: false,
    }).program;
  } catch {
    return null;
  }
  const entries = program.body.filter(
    (node): node is FunctionDeclaration =>
      node.type === "FunctionDeclaration" && node.id?.name === "run"
  );
  if (entries.length !== 1) return null;
  const run = entries[0];
  if (run.async || run.generator) return null;

  const within = (node: Node, outer: Node) =>
    node.start! >= outer.start! && node.end! <= outer.end!;
  const parents = new Map<Node, Node>();
  const usedNames = new Set<string>();
  let unsafe = false;
  visit(program, (node, parent, grandparent) => {
    if (parent) parents.set(node, parent);
    if (node.type !== "Identifier") return;
    usedNames.add(node.name);
    // Globals hold one invocation's state. The original entry must not be re-entered.
    if (
      node.name === "run" &&
      parent &&
      isReferenced(node, parent, grandparent)
    )
      unsafe = true;
  });
  const ancestors = (node: Node) => {
    const list: Node[] = [];
    for (let p = parents.get(node); p && within(p, run); p = parents.get(p))
      list.push(p);
    return list;
  };

  // Every name declared inside run, in the scope it is visible in.
  const scopes = new Map<Node, Map<string, Binding>>();
  const declare = (binding: Omit<Binding, "refs">) => {
    const names = scopes.get(binding.scope) ?? new Map<string, Binding>();
    if (names.has(binding.id.name)) unsafe = true;
    names.set(binding.id.name, { ...binding, refs: [] });
    scopes.set(binding.scope, names);
  };
  const inline: Node[] = [];
  visit(run, (node, parent) => {
    if (UNSUPPORTED.includes(node.type)) unsafe = true;
    if (node.type === "Identifier" && node.name === "arguments") unsafe = true;
    if (
      node.type === "ArrowFunctionExpression" ||
      node.type === "FunctionExpression"
    )
      inline.push(node);
    if (isFunction(node)) {
      const fn = node as FunctionDeclaration;
      if (fn.async || fn.generator) unsafe = true;
      for (const param of fn.params) {
        if (param.type !== "Identifier") {
          unsafe = true;
          continue;
        }
        declare({
          id: param,
          scope: node,
          kind: "param",
          declaration: node,
          init: null,
        });
      }
    }
    if (node.type === "FunctionDeclaration" && node !== run) {
      if (!node.id || parent?.type !== "BlockStatement") {
        unsafe = true;
        return;
      }
      declare({
        id: node.id,
        scope: parent,
        kind: "function",
        declaration: node,
        init: null,
      });
    }
    if (node.type === "VariableDeclaration") {
      const up = ancestors(node);
      const scope =
        node.kind === "var" ? up.find(isFunction) : up.find(opensScope);
      if (!scope || !["var", "let", "const"].includes(node.kind)) {
        unsafe = true;
        return;
      }
      for (const item of node.declarations) {
        if (item.id.type !== "Identifier") {
          unsafe = true;
          continue;
        }
        declare({
          id: item.id,
          scope,
          kind: node.kind as "var" | "let" | "const",
          declaration: node,
          init: item.init ?? null,
        });
      }
    }
  });
  if (unsafe) return null;

  // Each use resolved to the nearest enclosing declaration of its name.
  visit(run, (node, parent, grandparent) => {
    if (node.type !== "Identifier" || !parent) return;
    if (!body.startsWith(node.name, node.start!)) unsafe = true;
    const write =
      (parent.type === "AssignmentExpression" && parent.left === node) ||
      parent.type === "UpdateExpression" ||
      ((parent.type === "ForInStatement" || parent.type === "ForOfStatement") &&
        parent.left === node);
    if (!write && isBinding(node, parent, grandparent)) return;
    if (!write && !isReferenced(node, parent, grandparent)) return;
    for (const scope of ancestors(node)) {
      const binding = scopes.get(scope)?.get(node.name);
      if (binding) {
        binding.refs.push({ node, parent, write });
        return;
      }
    }
  });
  if (unsafe) return null;

  const bindings = [...scopes.values()].flatMap((names) => [...names.values()]);
  const helpers = bindings.filter((b) => b.kind === "function");
  if (!helpers.length) return null;
  const helperByDeclaration = new Map(helpers.map((h) => [h.declaration, h]));
  const helperAt = (node: Node) =>
    ancestors(node)
      .map((ancestor) => helperByDeclaration.get(ancestor))
      .find((helper) => helper !== undefined);
  for (const helper of helpers)
    if (inline.some((fn) => within(helper.declaration, fn))) return null;

  // An inline function may not use anything of run's but the helpers.
  for (const fn of inline)
    for (const binding of bindings)
      if (
        binding.kind !== "function" &&
        !within(binding.declaration, fn) &&
        binding.declaration !== fn &&
        binding.refs.some(({ node }) => within(node, fn))
      )
        return null;

  const fresh = (name: string) => {
    let alias = `lifted_${name}`;
    while (usedNames.has(alias)) alias += "_";
    usedNames.add(alias);
    return alias;
  };
  const rename = (node: Identifier, text: string): Edit => ({
    start: node.start!,
    end: node.start! + node.name.length,
    text,
  });
  const edits: Edit[] = [];

  // Helpers: only ever called. Who calls whom, and from where in run.
  const callees = new Map<Binding, Set<Binding>>();
  const callsInRun = new Map<Binding, Node[]>();
  for (const helper of helpers) {
    if (
      helper.refs.some(
        ({ node, parent }) =>
          parent.type !== "CallExpression" || parent.callee !== node
      )
    )
      return null;
    for (const { node } of helper.refs) {
      const caller = helperAt(node);
      if (caller) {
        const set = callees.get(caller) ?? new Set<Binding>();
        set.add(helper);
        callees.set(caller, set);
      } else {
        callsInRun.set(helper, [...(callsInRun.get(helper) ?? []), node]);
      }
    }
    const alias = fresh(helper.id.name);
    edits.push(rename(helper.id, alias));
    edits.push(...helper.refs.map(({ node }) => rename(node, alias)));
  }
  const reachable = (helper: Binding) => {
    const seen = new Set<Binding>([helper]);
    const queue = [helper];
    while (queue.length) {
      for (const next of callees.get(queue.pop()!) ?? [])
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
    }
    return seen;
  };

  // A binding's type from its annotation or its initial value; names in
  // the value are looked up among run's bindings declared only once.
  const typing = new Set<Binding>();
  const typeOf = (binding: Binding): string | null => {
    const annotation = binding.id.typeAnnotation;
    if (annotation?.type === "TSTypeAnnotation")
      return storageType(annotation.typeAnnotation);
    if (!binding.init || typing.has(binding)) return null;
    typing.add(binding);
    const type = inferredType(binding.init, body, (name) => {
      const named = bindings.filter(
        (b) => b.id.name === name && b.kind !== "function"
      );
      return named.length === 1 ? typeOf(named[0]) : null;
    });
    typing.delete(binding);
    return type;
  };

  // Captured variables become globals, set where run declared them.
  const declarations: string[] = [];
  const assignments: string[] = [];
  for (const binding of bindings) {
    if (binding.kind === "function") continue;
    const isParam = binding.kind === "param";
    const owner = isParam
      ? helperByDeclaration.get(binding.scope)
      : helperAt(binding.declaration);
    if (owner) {
      if (binding.refs.some(({ node }) => helperAt(node) !== owner))
        return null;
      continue;
    }
    if (inline.some((fn) => within(binding.declaration, fn))) continue;
    const readers = new Set(binding.refs.map(({ node }) => helperAt(node)));
    readers.delete(undefined);
    if (!readers.size) continue;
    if (isParam && binding.scope !== run) return null;
    const type = typeOf(binding);
    if (
      !type ||
      (binding.kind === "var" && binding.scope !== run) ||
      binding.refs.some(
        ({ parent, write }) =>
          (binding.kind === "const" && write) ||
          (parent.type === "ObjectProperty" && parent.shorthand)
      )
    )
      return null;
    if (!isParam) {
      const statement = binding.declaration as VariableDeclaration;
      if (!binding.init || statement.declarations.length !== 1) return null;
      // Set before any call that reaches a helper using it, and in scope there.
      const users = helpers.filter((h) =>
        [...reachable(h)].some((r) => readers.has(r))
      );
      const calls = users.flatMap((h) => callsInRun.get(h) ?? []);
      if (
        calls.some(
          (call) => call.start! < statement.end! || !within(call, binding.scope)
        )
      )
        return null;
      if (
        binding.refs.some(
          ({ node }) => !helperAt(node) && node.start! < statement.end!
        )
      )
        return null;
    }
    const alias = fresh(binding.id.name);
    const initial = type.includes("<")
      ? `new ${type}(${type.startsWith("StaticArray<") ? "0" : ""})`
      : type === "bool"
        ? "false"
        : type === "string"
          ? '""'
          : "0";
    declarations.push(`let ${alias}: ${type} = ${initial};`);
    edits.push(...binding.refs.map(({ node }) => rename(node, alias)));
    if (isParam) {
      assignments.push(`  ${alias} = ${binding.id.name};\n`);
    } else {
      edits.push({
        start: binding.declaration.start!,
        end: binding.init!.start!,
        text: `${alias} = `,
      });
    }
  }

  const covers = (outer: Node, edit: Edit) =>
    edit.start >= outer.start! && edit.end <= outer.end!;
  const helperNodes = helpers
    .map((h) => h.declaration)
    .sort((a, b) => a.start! - b.start!);
  const innerFirst = [...helperNodes].reverse();
  const changes = new Map<Node | undefined, Edit[]>();
  const addChange = (owner: Node | undefined, edit: Edit) => {
    const owned = changes.get(owner) ?? [];
    owned.push(edit);
    changes.set(owner, owned);
  };
  for (const edit of edits)
    addChange(
      innerFirst.find((h) => covers(h, edit)),
      edit
    );
  for (const helper of helperNodes)
    addChange(helperAt(helper)?.declaration, {
      start: helper.start!,
      end: helper.end!,
      text: "",
    });
  const lifted = helperNodes.map((helper) =>
    apply(body, changes.get(helper) ?? [], helper.start!, helper.end!)
  );
  if (assignments.length)
    addChange(undefined, {
      start: run.body.start! + 1,
      end: run.body.start! + 1,
      text: "\n" + assignments.join(""),
    });
  return {
    code: [
      ...declarations,
      apply(body, changes.get(undefined) ?? []).trimEnd(),
      ...lifted,
    ].join("\n"),
    fixes: [
      `Moved ${helperNodes.map((h) => (h as FunctionDeclaration).id!.name).join(", ")} out of run and kept captured state initialized inside run.`,
    ],
  };
}

/**
 * The first syntax error in a body, in the words of the other problems, or
 * null when it parses. Shown instead of "declared inside another function"
 * when that check cannot be trusted: an unclosed brace makes every later
 * top-level function look nested (8 of 36 such drafts, 2026-11-24).
 */
export function syntaxProblem(body: string): string | null {
  try {
    parse(body, {
      sourceType: "script",
      plugins: ["typescript"],
      attachComment: false,
    });
    return null;
  } catch (error) {
    const loc = (error as { loc?: { line: number; column: number } }).loc;
    if (!loc) return null;
    const message = String((error as Error).message).replace(
      /\s*\(\d+:\d+\)\s*$/,
      ""
    );
    const source = body.split("\n")[loc.line - 1]?.trim() ?? "";
    return `line ${loc.line}, col ${loc.column + 1}: syntax error: ${message}. Line ${loc.line} is: "${source}". Fix this first: check that every (, [ and { is closed once, and that no name is declared twice in one block. Until the code parses, functions after this point may look as if they were declared inside another function.`;
  }
}

/**
 * Top-level helpers that use variables declared in run, as if they could
 * see them (`function dfs(v) { visited[v] = true; }` next to run's
 * `const visited = …`): the compiler says "Cannot find name", and repairs
 * rarely fixed it (93 such errors, 2026-11-24). The helpers are put into
 * run and lifted out again by liftNestedFunctions, which turns the shared
 * variables into module-level ones set where run declares them. Null when
 * no helper uses such a name, or when the lift is not safe.
 */
export function liftTopLevelCaptures(
  body: string
): { code: string; fixes: string[] } | null {
  let program;
  try {
    program = parse(body, {
      sourceType: "script",
      plugins: ["typescript"],
      attachComment: false,
    }).program;
  } catch {
    return null;
  }
  const run = program.body.find(
    (node): node is FunctionDeclaration =>
      node.type === "FunctionDeclaration" && node.id?.name === "run"
  );
  if (!run) return null;
  const helpers = program.body.filter(
    (node): node is FunctionDeclaration =>
      node.type === "FunctionDeclaration" && node !== run && !!node.id
  );
  if (!helpers.length) return null;

  const declaredIn = (root: Node) => {
    const names = new Set<string>();
    visit(root, (node, parent, grandparent) => {
      if (
        node.type === "Identifier" &&
        parent &&
        isBinding(node, parent, grandparent)
      )
        names.add(node.name);
    });
    return names;
  };
  const topLevel = new Set<string>();
  for (const node of program.body) {
    if (node.type === "FunctionDeclaration" && node.id)
      topLevel.add(node.id.name);
    if (node.type === "VariableDeclaration")
      for (const item of node.declarations)
        if (item.id.type === "Identifier") topLevel.add(item.id.name);
  }
  const inRun = declaredIn(run);
  const captured = new Set<string>();
  for (const helper of helpers) {
    const own = declaredIn(helper);
    visit(helper, (node, parent, grandparent) => {
      if (
        node.type === "Identifier" &&
        parent &&
        isReferenced(node, parent, grandparent) &&
        !own.has(node.name) &&
        !topLevel.has(node.name) &&
        inRun.has(node.name)
      )
        captured.add(node.name);
    });
  }
  if (!captured.size) return null;
  // Top-level code other than functions must not call the helpers: it
  // would not see them once they are inside run.
  const names = new Set(helpers.map((h) => h.id!.name));
  for (const node of program.body) {
    if (node.type === "FunctionDeclaration") continue;
    let calls = false;
    visit(node, (inner) => {
      if (inner.type === "Identifier" && names.has(inner.name)) calls = true;
    });
    if (calls) return null;
  }

  const close = run.body.end! - 1;
  const moved = helpers.map((h) => body.slice(h.start!, h.end!)).join("\n");
  const edits: Edit[] = [
    ...helpers.map((h) => ({ start: h.start!, end: h.end!, text: "" })),
    { start: close, end: close, text: `\n${moved}\n` },
  ];
  const lifted = liftNestedFunctions(apply(body, edits));
  if (!lifted) return null;
  return {
    code: lifted.code,
    fixes: [
      `Made run's ${[...captured].join(", ")} visible to the helpers that use ${captured.size === 1 ? "it" : "them"} (module-level variables set in run).`,
    ],
  };
}

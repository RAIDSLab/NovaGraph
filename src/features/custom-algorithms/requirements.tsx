/**
 * Code requirements shown beside the AssemblyScript editor. Content is built
 * from the same contract and scaffold the compiler uses.
 */
import { OUTPUT_KINDS, MAX_PARAMS, type OutputKind } from "./contract";
import { SCAFFOLD_API } from "./scaffold";

const OUTPUT_HELP: Record<OutputKind, string> = {
  "node-scores": "setScore(v, x) — one number per node (starts at 0)",
  "node-labels":
    "setLabel(v, l) — one integer per node (starts at -1; unlabelled stays -1)",
  "node-list": "addNode(v) — ordered list of nodes (a path or selection)",
  value: "setValue(x) — one number for the whole graph",
};

export function CodeRequirements({ output }: { output: OutputKind }) {
  return (
    <div className="grid h-full min-h-0 content-start gap-3 overflow-auto text-xs text-typography-secondary 2xl:grid-cols-2 2xl:gap-x-5">
      <p className="text-sm font-medium text-typography-primary 2xl:col-span-2">
        Code requirements
      </p>
      <div>
        <p className="mb-1 font-medium text-typography-primary">Entry point</p>
        <ul className="list-disc space-y-1 pl-4">
          <li>
            Define <code className="font-mono">function run(...): void</code>.
          </li>
          <li>
            Do not write <code className="font-mono">export</code>,{" "}
            <code className="font-mono">import</code>, or{" "}
            <code className="font-mono">declare</code> — the app adds them.
          </li>
          <li>Top-level helper functions are allowed; nested ones are not.</li>
        </ul>
      </div>

      <div>
        <p className="mb-1 font-medium text-typography-primary">Parameters</p>
        <ul className="list-disc space-y-1 pl-4">
          <li>
            <code className="font-mono">f64</code> → number,{" "}
            <code className="font-mono">i32</code> → integer,{" "}
            <code className="font-mono">bool</code> → boolean.
          </li>
          <li>
            An <code className="font-mono">i32</code> named{" "}
            <code className="font-mono">source</code>,{" "}
            <code className="font-mono">target</code>,{" "}
            <code className="font-mono">start</code>,{" "}
            <code className="font-mono">end</code>, or ending in{" "}
            <code className="font-mono">node</code>/
            <code className="font-mono">Node</code> is a node parameter (chosen
            by name in the dialog).
          </li>
          <li>At most {MAX_PARAMS} parameters.</li>
        </ul>
      </div>

      <div>
        <p className="mb-1 font-medium text-typography-primary">
          Output ({output})
        </p>
        <p>{OUTPUT_HELP[output]}</p>
        <p className="mt-1 text-typography-tertiary">
          Kinds: {OUTPUT_KINDS.join(", ")}.
        </p>
      </div>

      <div>
        <p className="mb-1 font-medium text-typography-primary">
          AssemblyScript notes
        </p>
        <ul className="list-disc space-y-1 pl-4">
          <li>
            Numbers are fixed-width: write{" "}
            <code className="font-mono">0.0</code> or{" "}
            <code className="font-mono">: f64</code> for floats; cast with{" "}
            <code className="font-mono">&lt;f64&gt;</code> /{" "}
            <code className="font-mono">&lt;i32&gt;</code>.
          </li>
          <li>
            Prefer <code className="font-mono">StaticArray</code> for per-node
            data; no closures; no <code className="font-mono">for…of</code>.
          </li>
          <li>Stopped after 30 seconds on the loaded graph.</li>
        </ul>
      </div>

      <details className="rounded-md border border-border bg-neutral-low/40 2xl:col-span-2">
        <summary className="cursor-pointer px-2 py-1.5 font-medium text-typography-primary">
          Graph API
        </summary>
        <pre className="max-h-64 overflow-auto border-t border-border p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">
          {SCAFFOLD_API}
        </pre>
      </details>
    </div>
  );
}

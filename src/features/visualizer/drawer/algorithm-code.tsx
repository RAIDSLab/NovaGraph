import { useCallback, useMemo, useState } from "react";
import { BookOpen, FileCode2, Loader2, Sparkles } from "lucide-react";
import { observer } from "mobx-react-lite";
import { toast } from "sonner";

import { DrawerActions } from "./actions-slot";

import CodeEditor from "~/components/ui/code-editor";
import CopyButton from "~/components/ui/code-editor/copy-button";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/form/input";
import { Label } from "~/components/form/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/form/select";
import {
  SAMPLE_RUN_NOTE,
  tableList,
  toGraphAlgorithm,
} from "~/features/custom-algorithms/as-algorithm";
import { formatDiagnostics } from "~/features/custom-algorithms/compile";
import {
  OUTPUT_KINDS,
  type OutputKind,
} from "~/features/custom-algorithms/contract";
import { ALGORITHM_EXAMPLES } from "~/features/custom-algorithms/examples";
import { manualManifest } from "~/features/custom-algorithms/manual";
import { customAlgorithmPrefill } from "~/features/custom-algorithms/prefill";
import { CodeRequirements } from "~/features/custom-algorithms/requirements";
import { sharedCustomRunner } from "~/features/custom-algorithms/runner";
import { conversation } from "~/features/ai-assist";
import InputDialog, {
  type InputDialogPrefill,
} from "~/features/visualizer/algorithms/input-dialog";
import type { BaseGraphAlgorithm } from "~/features/visualizer/algorithms/implementations";
import { useStore } from "~/features/visualizer/hooks/use-store";
import { cn } from "~/lib/utils";

const OUTPUT_LABEL: Record<OutputKind, string> = {
  "node-scores": "Node scores",
  "node-labels": "Node labels",
  "node-list": "Node list",
  value: "Single value",
};

/** Remembers whether the requirements panel is open (per browser). */
const REQUIREMENTS_KEY = "novagraph:code-requirements-open";

function readRequirementsOpen(): boolean {
  try {
    return localStorage.getItem(REQUIREMENTS_KEY) !== "false";
  } catch {
    return true;
  }
}

export default observer(function AlgorithmCodeTabContent() {
  const store = useStore();
  const { database, setAlgorithmCode, setAlgorithmMeta } = store;
  const editor = store.databaseDrawerStateMap[database.name].algorithm;
  const { code, name, output, ai } = editor;

  const [problems, setProblems] = useState<string[]>([]);
  const [compiling, setCompiling] = useState(false);
  const [showRequirements, setShowRequirements] =
    useState(readRequirementsOpen);
  const toggleRequirements = useCallback(() => {
    setShowRequirements((open) => {
      try {
        localStorage.setItem(REQUIREMENTS_KEY, String(!open));
      } catch {
        // Storage unavailable: the choice lasts for this session only.
      }
      return !open;
    });
  }, []);
  const [dialog, setDialog] = useState<{
    algorithm: BaseGraphAlgorithm;
    prefill: InputDialogPrefill;
  } | null>(null);

  const ready = useMemo(() => code.trim().length > 0, [code]);

  const insertExample = () => {
    const example = ALGORITHM_EXAMPLES[output];
    setAlgorithmCode(example.code.trim() + "\n");
    if (!name.trim()) {
      setAlgorithmMeta({ name: `Example (${output})` });
    }
    setProblems([]);
  };

  const handleRun = async () => {
    setProblems([]);
    setDialog(null);
    const built = manualManifest({
      code,
      name,
      output,
      ...(ai ? { ai: { draft: ai.draft } } : {}),
    });
    if (!built.ok) {
      setProblems(built.problems);
      return;
    }

    setCompiling(true);
    try {
      const compiled = await sharedCustomRunner().compile(
        built.manifest,
        built.draft.code
      );
      if (!compiled.ok) {
        setProblems(
          formatDiagnostics(compiled.diagnostics).split("\n").filter(Boolean)
        );
        return;
      }

      const source = ai ? "ai" : "manual";
      const algorithm = toGraphAlgorithm(
        built.draft,
        compiled.wasm,
        sharedCustomRunner(),
        source
      );
      const { values, notes } = customAlgorithmPrefill(
        built.manifest,
        database.graph.nodes,
        database.graph.edgeTables
      );
      const warnings = ai
        ? [
            `Written by AI assist. ${SAMPLE_RUN_NOTE} Read the code before you rely on the result.`,
          ]
        : [];
      const turnId = ai?.turnId;
      setDialog({
        algorithm,
        prefill: {
          values,
          notes,
          warnings,
          reason: ai?.reason || built.draft.explanation,
          onClose: () => setDialog(null),
          onFinished: (error) => {
            if (turnId) {
              conversation.noteCustomRun(database.name, turnId, error);
            }
          },
        },
      });
    } catch (error) {
      setProblems([String(error)]);
      toast.error("Could not compile the algorithm.");
    } finally {
      setCompiling(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      {/* One row of settings: name, output kind, example, reference toggle. */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <div className="flex min-w-[12rem] max-w-sm flex-1 items-center gap-2">
          <Label
            htmlFor="algorithm-name"
            className="shrink-0 text-typography-secondary"
          >
            Name
          </Label>
          <Input
            id="algorithm-name"
            value={name}
            placeholder="Custom algorithm"
            className="h-8"
            onChange={(event) => setAlgorithmMeta({ name: event.target.value })}
          />
        </div>
        <div className="flex items-center gap-2">
          <Label
            htmlFor="algorithm-output"
            className="shrink-0 text-typography-secondary"
          >
            Output
          </Label>
          <Select
            value={output}
            onValueChange={(value) =>
              setAlgorithmMeta({ output: value as OutputKind })
            }
          >
            <SelectTrigger
              id="algorithm-output"
              size="sm"
              className="w-[9.5rem]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {OUTPUT_KINDS.map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {OUTPUT_LABEL[kind]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {/* Pushed right, so a wide screen keeps the settings together. */}
        <div className="ml-auto flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={insertExample}
            title={`Replace the editor with an example that writes ${OUTPUT_LABEL[output].toLowerCase()}`}
          >
            <FileCode2 />
            Insert example
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={showRequirements}
            className={cn(showRequirements && "bg-primary-low text-primary")}
            onClick={() => toggleRequirements()}
            title={
              showRequirements
                ? "Hide the code requirements"
                : "Show the code requirements"
            }
          >
            <BookOpen />
            Requirements
          </Button>
        </div>
      </div>

      {ai && (
        <div
          role="status"
          className="flex shrink-0 items-start gap-2 rounded-md bg-primary-low/60 px-3 py-1.5 text-xs text-typography-secondary"
        >
          <Sparkles className="mt-0.5 size-3.5 shrink-0 text-primary" />
          <p>
            Written by AI assist. It is in the editor and has not been run.
            {ai.reason ? ` ${ai.reason}` : ""}
            {ai.draft.manifest.edgeTables?.length
              ? ` Runs on the ${tableList(ai.draft.manifest.edgeTables)} relationships and the nodes they connect only.`
              : ""}
          </p>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-2 lg:flex-row">
        <div className="flex min-h-[12rem] min-w-0 flex-1 basis-0 flex-col">
          <CodeEditor
            code={code}
            setCode={setAlgorithmCode}
            language="assemblyscript"
            className="min-h-0 flex-1 basis-0"
          />
          {/* Compile problems sit under the code they refer to. */}
          {problems.length > 0 && (
            <div
              role="alert"
              className="mt-2 max-h-28 shrink-0 overflow-auto rounded-md border border-critical/40 bg-critical/5 px-3 py-1.5 font-mono text-xs text-typography-critical"
            >
              <ul className="space-y-0.5">
                {problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
        {showRequirements && (
          <aside
            aria-label="Code requirements"
            className="flex max-h-48 min-h-0 w-full shrink-0 flex-col rounded-md border border-border bg-neutral-low/30 px-3 py-2 lg:max-h-none lg:w-72 2xl:w-[36rem]"
          >
            <CodeRequirements output={output} />
          </aside>
        )}
      </div>

      <DrawerActions>
        <CopyButton variant="ghost" value={code} />
        <Button
          type="button"
          size="sm"
          onClick={() => void handleRun()}
          disabled={!ready || compiling}
          className="gap-1.5"
        >
          {compiling ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              Compiling…
            </>
          ) : (
            "Run algorithm"
          )}
        </Button>
      </DrawerActions>

      {dialog && (
        <InputDialog
          key={dialog.algorithm.id}
          controller={store.controller}
          algorithm={dialog.algorithm}
          nodes={database.graph.nodes}
          setActiveAlgorithm={store.setActiveAlgorithm}
          setActiveResponse={() => undefined}
          prefill={dialog.prefill}
        />
      )}
    </div>
  );
});

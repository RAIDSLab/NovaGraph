import { Loader2, Settings2, Sparkles } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { aiAssist } from "./ai-assist-store";
import { runAssist, type AssistOutcome } from "./assistant";
import { isAiAssistAvailable } from "./config";
import { AiAssistError } from "./frame-client";
import { RULES } from "./rules";
import type { AlgorithmProposal } from "./validate";

import { Textarea } from "~/components/form/textarea";
import { Button } from "~/components/ui/button";
import ALL_ALGORITHMS, {
  type BaseGraphAlgorithm,
} from "~/features/visualizer/algorithms/implementations";
import InputDialog, {
  type InputDialogPrefill,
} from "~/features/visualizer/algorithms/input-dialog";
import { useStore } from "~/features/visualizer/hooks/use-store";
import { cn } from "~/lib/utils";

const ALGORITHMS: BaseGraphAlgorithm[] = ALL_ALGORITHMS.flatMap(
  (group) => group.algorithms
);

type Feedback = { text: string; tone: "info" | "error" };

/**
 * "Describe what you want" entry point in the algorithm sidebar. It only
 * ever proposes: an algorithm dialog with values filled in, or a query draft
 * in the editor. The user runs it.
 */
const AiPromptBox = observer(({ disabled }: { disabled?: boolean }) => {
  const store = useStore();
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [proposal, setProposal] =
    useState<AlgorithmProposal<BaseGraphAlgorithm> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const prefill = useMemo<InputDialogPrefill | null>(
    () =>
      proposal
        ? {
            values: proposal.values,
            notes: proposal.notes,
            onClose: () => setProposal(null),
          }
        : null,
    [proposal]
  );

  if (!isAiAssistAvailable()) return null;

  const status = aiAssist.status;
  const client = aiAssist.client;

  if (!status?.configured) {
    return (
      <Button
        variant="outline"
        className="w-full justify-start gap-2"
        disabled={disabled}
        onClick={() => aiAssist.openSettings()}
      >
        <Sparkles className="h-4 w-4" />
        Set up AI assist
      </Button>
    );
  }

  const apply = (outcome: AssistOutcome<BaseGraphAlgorithm>) => {
    switch (outcome.kind) {
      case "algorithm":
        setProposal(outcome.proposal);
        setFeedback({
          text: `Proposed ${outcome.proposal.algorithm.title}. Review the dialog and submit to run it.`,
          tone: "info",
        });
        break;
      case "cypher":
        store.applyCodeDraft(outcome.query);
        setFeedback({
          text: [
            "Draft placed in the query editor. It has not been run.",
            outcome.explanation,
            outcome.warning,
          ]
            .filter(Boolean)
            .join(" "),
          tone: outcome.warning ? "error" : "info",
        });
        toast.info("Query draft is in the editor");
        break;
      case "message":
        setFeedback({ text: outcome.text, tone: "info" });
        break;
      case "error":
        setFeedback({ text: outcome.message, tone: "error" });
        break;
    }
  };

  const ask = async () => {
    const text = question.trim();
    if (!text || busy || !client) return;
    const abort = new AbortController();
    abortRef.current = abort;
    setBusy(true);
    setFeedback(null);
    setProposal(null);
    try {
      const graph = store.database.graph;
      const outcome = await runAssist(
        text,
        {
          rules: RULES,
          algorithms: ALGORITHMS,
          graph,
          allowCypher: store.database.persistent,
          compact: status.local,
        },
        (request) => client.chat(request, abort.signal),
        (query) => store.controller.db.explainCliQuery(query)
      );
      apply(outcome);
    } catch (error) {
      if (error instanceof AiAssistError && error.code === "cancelled") {
        setFeedback(null);
      } else {
        setFeedback({
          text:
            error instanceof AiAssistError
              ? error.message
              : "AI assist failed unexpectedly.",
          tone: "error",
        });
      }
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2" data-guide="ai-assist">
      <Textarea
        id="ai-assist-question"
        value={question}
        onChange={(event) => setQuestion(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            void ask();
          }
        }}
        placeholder={
          store.database.persistent
            ? "Describe an analysis or a query…"
            : "Describe an analysis…"
        }
        aria-label="Ask AI assist"
        className="max-h-40 min-h-16 resize-none"
        disabled={disabled || busy}
      />
      <div className="flex items-center gap-2">
        {busy ? (
          <Button
            variant="outline"
            className="flex-1 gap-2"
            onClick={() => abortRef.current?.abort()}
          >
            <Loader2 className="h-4 w-4 animate-spin" />
            Cancel
          </Button>
        ) : (
          <Button
            className="flex-1 gap-2"
            disabled={disabled || !question.trim()}
            onClick={() => void ask()}
          >
            <Sparkles className="h-4 w-4" />
            Ask
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          title="AI assist settings"
          disabled={disabled}
          onClick={() => aiAssist.openSettings()}
        >
          <Settings2 className="h-4 w-4" />
        </Button>
      </div>
      <p
        className="truncate text-xs text-typography-tertiary"
        title={status.model ?? ""}
      >
        {status.model}
        {status.local ? " · runs on this computer" : ""}
      </p>
      {feedback && (
        <p
          role="status"
          className={cn(
            "text-sm break-words",
            feedback.tone === "error"
              ? "text-typography-critical"
              : "text-typography-secondary"
          )}
        >
          {feedback.text}
        </p>
      )}
      {proposal && prefill && (
        <InputDialog
          key={`${proposal.algorithm.id}:${JSON.stringify(proposal.values)}`}
          controller={store.controller}
          algorithm={proposal.algorithm}
          nodes={store.database.graph.nodes}
          setActiveAlgorithm={store.setActiveAlgorithm}
          setActiveResponse={() => undefined}
          prefill={prefill}
        />
      )}
    </div>
  );
});

export default AiPromptBox;

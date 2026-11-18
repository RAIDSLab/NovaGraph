import type { AiToolDefinition } from "../../../../shared/ai-protocol";

export const EXPLAIN_TOOL_NAME = "explain_result";

export const MAX_FINDINGS = 5;
export const MAX_NEXT_STEPS = 3;

export type NextStep = { label: string; question: string };

export type Explanation = {
  summary: string;
  findings: string[];
  nextSteps: NextStep[];
  /** Findings or next steps had to be taken out of `summary`. */
  movedFromSummary?: boolean;
};

const STEPS_HEADING =
  /(?:\b(?:next steps?|suggested next steps?|what to (?:look at|do) next)|下一步)\s*[:：]/i;
/\b(?:next steps?|suggested next steps?|what to (?:look at|do) next|下一步)\s*[:：]/i;
const FINDINGS_HEADING =
  /(?:\b(?:key (?:observations|findings)|observations|findings)|主要发现|发现)\s*[:：]/i;

/** `- a - b`, or one item per line, into items. */
function bulletItems(text: string): string[] {
  return text
    .split(/(?:^|\s)[-*•]\s+|\n+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

/** `[Label] question?`, or a bare question used as both. */
function readStepItem(item: string): NextStep | null {
  const labelled = /^\[([^\]]{1,60})\]\s*(.+)$/.exec(item);
  const question = (labelled ? labelled[2] : item).trim().slice(0, 300);
  if (!question) return null;
  return {
    label: (labelled ? labelled[1] : question).trim().slice(0, 60),
    question,
  };
}

/**
 * Small models often write everything into `summary`: "… Key observations:
 * - a - b Next steps: - [Label] question". Recover the parts so the user
 * still gets findings and clickable next steps, and report that it happened.
 */
export function splitSummary(summary: string): {
  summary: string;
  findings: string[];
  nextSteps: NextStep[];
} {
  let rest = summary;
  let nextSteps: NextStep[] = [];
  let findings: string[] = [];
  const steps = STEPS_HEADING.exec(rest);
  if (steps) {
    nextSteps = bulletItems(rest.slice(steps.index + steps[0].length))
      .map(readStepItem)
      .filter((step): step is NextStep => step !== null)
      .slice(0, MAX_NEXT_STEPS);
    rest = rest.slice(0, steps.index);
  }
  const found = FINDINGS_HEADING.exec(rest);
  if (found) {
    findings = bulletItems(rest.slice(found.index + found[0].length)).slice(
      0,
      MAX_FINDINGS
    );
    rest = rest.slice(0, found.index);
  }
  return { summary: rest.trim(), findings, nextSteps };
}

/**
 * Offered only when a result was shared with the model. It answers questions
 * about that result and suggests follow-up analyses; each suggestion is a
 * question the user can send with one click, which then goes through the
 * normal tools.
 */
export const explainTool: AiToolDefinition = {
  name: EXPLAIN_TOOL_NAME,
  description:
    "Explain the result in <latest_result> or answer a question about it, using only the facts it contains, and suggest what to analyse next.",
  inputSchema: {
    type: "object",
    properties: {
      summary: {
        type: "string",
        description:
          "Two or three sentences in the user's language answering the question from the result",
      },
      findings: {
        type: "array",
        items: { type: "string" },
        maxItems: MAX_FINDINGS,
        description:
          "Up to 5 short, specific observations from the result, each naming nodes or numbers that appear in it",
      },
      next_steps: {
        type: "array",
        maxItems: MAX_NEXT_STEPS,
        items: {
          type: "object",
          properties: {
            label: {
              type: "string",
              description: "A few words for the button",
            },
            question: {
              type: "string",
              description:
                "The request to send if the user clicks, written as the user would ask it, answerable with this app's algorithms or a query",
            },
          },
          required: ["label", "question"],
          additionalProperties: false,
        },
        description: "Up to 3 follow-up analyses worth doing next",
      },
    },
    required: ["summary"],
    additionalProperties: false,
  },
};

const str = (value: unknown, max: number) =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;

export function readExplanation(input: unknown): Explanation | null {
  if (typeof input !== "object" || input === null) return null;
  const record = input as Record<string, unknown>;
  const summary = str(record.summary, 2000);
  if (!summary) return null;
  const findings = Array.isArray(record.findings)
    ? record.findings
        .map((item) => str(item, 400))
        .filter((item): item is string => item !== null)
        .slice(0, MAX_FINDINGS)
    : [];
  const nextSteps = Array.isArray(record.next_steps)
    ? record.next_steps
        .map((item) => {
          if (typeof item !== "object" || item === null) return null;
          const step = item as Record<string, unknown>;
          const question = str(step.question, 300);
          if (!question) return null;
          return {
            label: str(step.label, 60) ?? question.slice(0, 60),
            question,
          };
        })
        .filter((item): item is NextStep => item !== null)
        .slice(0, MAX_NEXT_STEPS)
    : [];
  if (findings.length > 0 && nextSteps.length > 0) {
    return { summary, findings, nextSteps };
  }
  const split = splitSummary(summary);
  const moved =
    (findings.length === 0 && split.findings.length > 0) ||
    (nextSteps.length === 0 && split.nextSteps.length > 0);
  if (!moved || !split.summary) return { summary, findings, nextSteps };
  return {
    summary: split.summary,
    findings: findings.length > 0 ? findings : split.findings,
    nextSteps: nextSteps.length > 0 ? nextSteps : split.nextSteps,
    movedFromSummary: true,
  };
}

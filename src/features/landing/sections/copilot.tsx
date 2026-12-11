import {
  Code,
  KeyRound,
  ListChecks,
  MessageSquareText,
  Sparkles,
  Workflow,
} from "lucide-react";

import TextBlurCopy from "../text-blur-copy";
import FadeUpCopy from "../fade-up-copy";
import GlowBorderCard from "../glow-border-card";

const EXAMPLE = {
  question: "Which airports do the most connections pass through?",
  action: "Run Betweenness Centrality",
  reason:
    "Betweenness counts how many shortest paths between other nodes pass through each node.",
};

const CAPABILITIES = [
  {
    title: "Ask in Natural Language",
    description:
      "Describe what to find out. Copilot picks a built-in algorithm and fills in its dialog, or drafts a read-only Cypher query.",
    icon: MessageSquareText,
  },
  {
    title: "Nothing Runs Unreviewed",
    description:
      "Every suggestion comes with a one-line reason and waits in the app until it is reviewed and run.",
    icon: ListChecks,
  },
  {
    title: "New Algorithms on Demand",
    description:
      "When no built-in algorithm fits, Copilot writes new code, compiles it and test-runs it in the Code tab.",
    icon: Code,
  },
  {
    title: "Results Explained",
    description:
      "Ask about the result on screen and get an explanation grounded in the app's own numbers, with next steps.",
    icon: Sparkles,
  },
  {
    title: "Multi-Step Plans",
    description:
      "In plan mode, Copilot proposes the steps first; once approved, they run in order and build on each other.",
    icon: Workflow,
  },
  {
    title: "Bring Any Model",
    description:
      "Use Anthropic, OpenAI or DeepSeek with an API key that stays in the browser, or a local model through Ollama.",
    icon: KeyRound,
  },
];

export default function Copilot() {
  return (
    <section
      id="copilot"
      className="my-[10%] mx-auto w-11/12 space-y-16 bg-black text-white"
    >
      <TextBlurCopy>
        <div className="text-center space-y-2">
          <h1 className="text-2xl font-medium">NovaGraph Copilot</h1>
          <p className="text-white/50">
            Graph questions in natural language, turned into analyses to review
            and run
          </p>
        </div>
      </TextBlurCopy>

      <FadeUpCopy
        stagger={0.15}
        className="px-[10%] mx-auto max-w-6xl 2xl:max-w-4/5 space-y-8"
      >
        <GlowBorderCard>
          <div className="space-y-4 p-4 sm:p-6 text-sm sm:text-[15px]">
            <div className="flex justify-end">
              <p className="max-w-[85%] rounded-lg bg-white/10 px-4 py-2">
                {EXAMPLE.question}
              </p>
            </div>
            <div className="max-w-[85%] space-y-2 rounded-lg border border-white/10 px-4 py-3">
              <p className="text-xs uppercase tracking-wider text-primary">
                Copilot suggests
              </p>
              <p className="font-semibold">{EXAMPLE.action}</p>
              <p className="text-white/60">{EXAMPLE.reason}</p>
            </div>
          </div>
        </GlowBorderCard>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6 lg:gap-8">
          {CAPABILITIES.map((item) => (
            <GlowBorderCard key={item.title}>
              <div className="flex items-start gap-4 w-full p-4">
                <div className="relative grid place-items-center rounded-md p-2.5 sm:p-3 bg-white/5 border border-white/10">
                  <item.icon />
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-semibold text-white tracking-tight">
                    {item.title}
                  </h2>
                  <p className="mt-2 text-sm sm:text-[15px] leading-relaxed text-white/70">
                    {item.description}
                  </p>
                </div>
              </div>
            </GlowBorderCard>
          ))}
        </div>
      </FadeUpCopy>
    </section>
  );
}

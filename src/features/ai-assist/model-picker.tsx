import { ChevronDown, Settings2 } from "lucide-react";
import { observer } from "mobx-react-lite";

import type {
  AiEffort,
  AiModelChoice,
  AiProviderKind,
  AiStatus,
} from "../../../shared/ai-protocol";

import { aiAssist } from "./ai-assist-store";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";

const EFFORT_LABEL: Record<AiEffort, string> = {
  none: "Off",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

const CLI_LABEL: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex",
  agy: "Antigravity",
  cursor: "Cursor",
};

/** A local CLI's `codex:gpt-x` as group "Codex", name "gpt-x". */
function splitChoice(provider: AiProviderKind | null, model: string) {
  if (provider !== "cli") return { group: null, name: model };
  const [cli, ...rest] = model.split(":");
  return {
    group: CLI_LABEL[cli] ?? cli,
    name: rest.length ? rest.join(":") : "Default model",
  };
}

/** How the current model is shown on its button. */
export function modelLabel(provider: AiProviderKind | null, model: string) {
  const { group, name } = splitChoice(provider, model);
  return group ? `${group} · ${name}` : name;
}

const triggerClass =
  "flex min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-xs text-typography-secondary outline-hidden hover:bg-neutral-low hover:text-typography-primary focus-visible:ring-2 focus-visible:ring-primary disabled:pointer-events-none disabled:opacity-60 data-[state=open]:bg-neutral-low data-[state=open]:text-typography-primary";

/** Choices grouped by CLI for a local CLI; one group otherwise. */
function groups(provider: AiProviderKind | null, choices: AiModelChoice[]) {
  const out: { group: string | null; items: AiModelChoice[] }[] = [];
  for (const choice of choices) {
    const { group } = splitChoice(provider, choice.model);
    const last = out.at(-1);
    if (last && last.group === group) last.items.push(choice);
    else out.push({ group, items: [choice] });
  }
  return out;
}

/**
 * Model and effort, under the chat input, switchable in place. Only what
 * the user listed in AI settings is offered (`status.choices`); the frame
 * checks every choice again.
 */
const ModelControls = observer(function ModelControls({
  status,
  disabled,
}: {
  status: AiStatus;
  disabled: boolean;
}) {
  const model = status.model ?? "";
  const efforts = status.choices.find((c) => c.model === model)?.efforts ?? [];
  const busyTitle = "Wait for the current answer to finish";

  const pickModel = (next: string) => {
    const levels = status.choices.find((c) => c.model === next)?.efforts ?? [];
    // Keep the effort when the new model has it; otherwise its default.
    const effort =
      status.effort && levels.includes(status.effort) ? status.effort : null;
    aiAssist.selectModel(next, effort);
  };

  return (
    <div className="flex min-w-0 items-center gap-0.5">
      <DropdownMenu>
        <DropdownMenuTrigger
          className={triggerClass}
          disabled={disabled}
          title={disabled ? busyTitle : "Model"}
          aria-label={`Model: ${modelLabel(status.provider, model)}`}
        >
          <span className="truncate">{modelLabel(status.provider, model)}</span>
          {status.local && (
            <span className="shrink-0 rounded bg-neutral-low px-1 text-[10px] text-typography-tertiary">
              local
            </span>
          )}
          <ChevronDown className="size-3 shrink-0 opacity-60" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="top"
          align="start"
          className="max-h-80 w-64 text-xs"
        >
          <DropdownMenuRadioGroup value={model} onValueChange={pickModel}>
            {groups(status.provider, status.choices).map(({ group, items }) => (
              <div key={group ?? "models"}>
                {group && (
                  <DropdownMenuLabel className="text-xs text-typography-tertiary">
                    {group}
                  </DropdownMenuLabel>
                )}
                {items.map((choice) => (
                  <DropdownMenuRadioItem
                    key={choice.model}
                    value={choice.model}
                    className="text-xs"
                  >
                    <span className="truncate">
                      {splitChoice(status.provider, choice.model).name}
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </div>
            ))}
          </DropdownMenuRadioGroup>
          {status.choices.length <= 1 && (
            <p className="px-2 py-1.5 text-typography-tertiary">
              Test the connection in AI settings and save to list more models
              here.
            </p>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-xs"
            onSelect={() => aiAssist.openSettings()}
          >
            <Settings2 className="size-3.5" />
            AI settings
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {efforts.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger
            className={triggerClass}
            disabled={disabled}
            title={disabled ? busyTitle : "Effort: how long the model thinks"}
            aria-label={`Effort: ${status.effort ? EFFORT_LABEL[status.effort] : "Default"}`}
          >
            <span className="shrink-0 text-typography-tertiary">
              {status.effort ? EFFORT_LABEL[status.effort] : "Default"}
            </span>
            <ChevronDown className="size-3 shrink-0 opacity-60" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side="top"
            align="start"
            className="w-56 text-xs"
          >
            <DropdownMenuLabel className="text-xs text-typography-tertiary">
              Effort
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={status.effort ?? "default"}
              onValueChange={(value) =>
                aiAssist.selectModel(
                  model,
                  value === "default" ? null : (value as AiEffort)
                )
              }
            >
              <DropdownMenuRadioItem value="default" className="text-xs">
                Default
              </DropdownMenuRadioItem>
              {efforts.map((level) => (
                <DropdownMenuRadioItem
                  key={level}
                  value={level}
                  className="text-xs"
                >
                  {EFFORT_LABEL[level]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <p className="px-2 py-1.5 text-typography-tertiary">
              Higher levels think longer: slower and more costly, sometimes
              better on hard questions.
            </p>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
});

export default ModelControls;

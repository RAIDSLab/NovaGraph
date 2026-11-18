import { Lock, Sparkles, X } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useEffect, useRef } from "react";

import { aiAssist } from "./ai-assist-store";
import { AI_FRAME_ORIGIN } from "./config";

import { Button } from "~/components/ui/button";
import { useTheme } from "~/hooks/use-theme";
import { cn } from "~/lib/utils";

/**
 * Hosts the AI frame for the lifetime of the visualizer. The iframe is one
 * element that is never re-parented (moving it would reload it and drop the
 * connection): it sits in a panel that is hidden until the user opens AI
 * settings, and keeps answering requests while hidden.
 */
const AiFrameHost = observer(() => {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const { theme } = useTheme();
  const open = aiAssist.settingsOpen;

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe || !aiAssist.client) return;
    return aiAssist.client.attach(iframe);
  }, []);

  useEffect(() => {
    aiAssist.client?.setTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") aiAssist.closeSettings();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!AI_FRAME_ORIGIN) return null;

  return (
    <div
      className={cn(
        "fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4",
        !open && "hidden"
      )}
      onClick={() => aiAssist.closeSettings()}
      aria-hidden={!open}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="AI assist settings"
        className="relative flex h-[min(42rem,100%)] w-[min(34rem,100%)] flex-col overflow-hidden rounded-xl border border-border bg-page shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start gap-3 border-b border-border py-3 pr-2 pl-5">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-low">
            <Sparkles className="size-4 text-primary" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-typography-primary">
              AI assist settings
            </p>
            {/* Names the frame's origin, so the user can see the key goes
                into a separate page and not into the app. */}
            <p
              className="flex items-center gap-1 text-xs text-typography-tertiary"
              title="The form below runs on its own origin; this page cannot read your key."
            >
              <Lock className="size-3 shrink-0" />
              <span className="truncate">
                Isolated page · {new URL(AI_FRAME_ORIGIN).host}
              </span>
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            title="Close"
            aria-label="Close"
            onClick={() => aiAssist.closeSettings()}
          >
            <X className="size-4" />
          </Button>
        </div>
        <iframe
          ref={iframeRef}
          src={`${AI_FRAME_ORIGIN}/`}
          title="AI assist settings"
          className="min-h-0 w-full flex-1 border-0"
          referrerPolicy="no-referrer"
          // Storage and scripts on its own origin, and nothing else: the
          // frame cannot navigate or open windows on the app's behalf.
          sandbox="allow-scripts allow-same-origin allow-forms"
          // Lets the frame reach a model server on this computer (Ollama).
          allow="local-network-access"
        />
      </div>
    </div>
  );
});

export default AiFrameHost;

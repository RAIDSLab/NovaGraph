import { X } from "lucide-react";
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
        className="relative flex h-[min(44rem,100%)] w-[min(36rem,100%)] flex-col overflow-hidden rounded-lg border border-border bg-page shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-2">
          <span className="text-sm text-typography-secondary">
            Settings below are served from {new URL(AI_FRAME_ORIGIN).host}
          </span>
          <Button
            variant="ghost"
            size="icon"
            title="Close"
            onClick={() => aiAssist.closeSettings()}
          >
            <X className="h-4 w-4" />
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

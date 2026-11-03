export function bindPageFlush(flush: () => void) {
  if (typeof window === "undefined" || typeof document === "undefined") return;

  const flushIfHidden = () => {
    if (document.visibilityState === "hidden") flush();
  };

  document.addEventListener("visibilitychange", flushIfHidden);
  window.addEventListener("pagehide", () => flush());
}

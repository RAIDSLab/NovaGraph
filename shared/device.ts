/**
 * A phone or tablet. Ollama and the local CLI bridge run on a computer, so
 * the app and the AI frame do not offer them there. Decided by the device,
 * not the window width, so a narrow desktop window keeps them.
 */
export function isHandheld(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & {
    userAgentData?: { mobile?: boolean };
  };
  if (nav.userAgentData?.mobile) return true;
  if (/Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(nav.userAgent)) {
    return true;
  }
  // iPadOS reports itself as a Mac; a Mac has no touch screen.
  return /Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1;
}

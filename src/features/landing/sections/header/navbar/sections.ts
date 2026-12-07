import ScrollTrigger from "gsap/ScrollTrigger";

/** The landing page sections the navbar links to, in page order. */
export const NAV_SECTIONS = [
  { id: "home", label: "Home" },
  { id: "teams", label: "Teams" },
  { id: "how-it-works", label: "How It Works" },
  { id: "architecture", label: "WASM Architecture" },
  { id: "copilot", label: "Copilot" },
] as const;

/** Room left above a section for the floating navbar, in px. */
const NAV_OFFSET = 80;

/**
 * Scroll to a landing section. The browser's own hash jump uses positions
 * from before ScrollTrigger's pins settle, so a pinned section can land on
 * top of the target; this refreshes the triggers first and measures the
 * pin spacer of a pinned section rather than the section itself.
 */
export function scrollToSection(id: string) {
  ScrollTrigger.refresh();
  const section = document.getElementById(id);
  if (!section) return;
  const spacer = section.parentElement?.classList.contains("pin-spacer")
    ? section.parentElement
    : null;
  const target = spacer ?? section;
  // A pinned section starts at the very top; others leave room for the navbar.
  const offset = spacer || id === "home" ? 0 : NAV_OFFSET;
  const top = target.getBoundingClientRect().top + window.scrollY - offset;
  window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  history.replaceState(null, "", `#${id}`);
}

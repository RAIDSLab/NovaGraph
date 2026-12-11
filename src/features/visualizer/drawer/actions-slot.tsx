import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** The drawer header element that holds the active tab's buttons. */
export const DrawerActionsSlotContext = createContext<HTMLElement | null>(null);

/**
 * Renders a tab's buttons (Run, Export, Fullscreen…) in the drawer header,
 * next to the tab switcher, so the tab body is left to the content itself.
 */
export function DrawerActions({ children }: { children: ReactNode }) {
  const slot = useContext(DrawerActionsSlotContext);
  if (!slot) return null;
  return createPortal(children, slot);
}

/**
 * Which hand last moved a highlight. A row in a menu or a list eases its fill in and out under the
 * pointer, as every control does, but the arrow keys move the highlight instantly: there it is the
 * current choice, and a fill trailing behind the keys reads as the selection lagging. So a key press
 * marks the root `data-nav-keys`, which the stylesheet answers with an instant duration on those rows
 * (styles/motion.css), and the pointer's next real move takes the mark away.
 */
export function installNavKeys(doc: Document): () => void {
  const root = doc.documentElement;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Shift" || e.key === "Control" || e.key === "Alt" || e.key === "Meta") return;
    if (!root.hasAttribute("data-nav-keys")) root.setAttribute("data-nav-keys", "");
  };
  // A pointer that only appears to move (the content scrolled under it) leaves the mark.
  const onMove = (e: PointerEvent) => {
    if ((e.movementX || e.movementY) && root.hasAttribute("data-nav-keys")) root.removeAttribute("data-nav-keys");
  };
  doc.addEventListener("keydown", onKey, true);
  doc.addEventListener("pointermove", onMove, true);
  return () => {
    doc.removeEventListener("keydown", onKey, true);
    doc.removeEventListener("pointermove", onMove, true);
    root.removeAttribute("data-nav-keys");
  };
}

import { useMemo } from "react";
import { Icon } from "@realm/ui";
import { chordsForCommand, displayKeyChord } from "@realm/contracts";
import { useApp, useAppStore } from "../state/store";
import type { MenuItem } from "./Menu";
import { SIDE_TOOLS, openSideTool, sideToolChord, sideToolReady } from "./side-tools";

/**
 * The rows of the side panel's "+": a blank tab, an incognito one, a blank tab with the panel filling the host, the
 * sub-agents' "Build with…", and every tool the session being served can open beside it. The strip's
 * own "+" (PaneTabs) shows them, and so does the ⋯ of a bar whose strip is the documents' files and
 * so has no "+" of its own to spare.
 *
 * `served` is the session a new tab is for: the one the keyboard is working for, else the first on
 * screen (`peekOwner`). With no session on screen there are no tools, only a new tab.
 */
export function useNewTabItems(agentsRef?: string): { served: string | null; items: MenuItem[] } {
  const newTab = useApp((s) => s.newTab);
  const run = useApp((s) => s.run);
  const keybindings = useApp((s) => s.keybindings);
  const openAgentsTab = useApp((s) => s.openAgentsTab);
  const store = useAppStore();
  const served = useApp((s) => {
    const owner = s.peekOwner();
    const it = owner ? s.items.find((i) => i.id === owner) : undefined;
    return it?.kind === "session" ? it.refId : null;
  });
  /* Which of its tools can open now, as one string so the selector hands back something stable. */
  const ready = useApp((s) => (served ? SIDE_TOOLS.filter((t) => sideToolReady(s, served, t.tool)).map((t) => t.tool).join(" ") : ""));
  /* From the keymap the handler reads, as the palette's hints are: a user who rebinds the chord sees
     their own, and an unbound command shows none rather than one Realm has no basis for. Worked out
     when the keymap changes, not on every draw: the strip draws on every frame of a divider drag, and
     resolving every rule against every rule there was most of the strip's time. */
  const chords = useMemo(() => {
    const chord = (command: string) => {
      const c = chordsForCommand(keybindings, command)[0];
      return c ? displayKeyChord(c) : undefined;
    };
    return {
      newTab: chord("pane.newTab"), incognito: chord("browser.newIncognito"), fullView: chord("pane.newTabFullView"),
      tools: new Map(SIDE_TOOLS.map((t) => [t.tool, sideToolChord(keybindings, t.tool)])),
    };
  }, [keybindings]);
  const items: MenuItem[] = [
    { label: "New tab", icon: <Icon name="add" size={14} />, kbd: chords.newTab, onSelect: () => run(() => newTab()) },
    { label: "New incognito tab", icon: <Icon name="incognito" size={14} />, kbd: chords.incognito,
      onSelect: () => run(() => newTab(null, { incognito: true })) },
    /* The glyph pane focus wears in the bar and in every pane's menu, because this is that action. */
    { label: "New tab in full view", icon: <Icon name="focusPane" size={14} />, kbd: chords.fullView,
      onSelect: () => run(() => newTab(null, { full: true })) },
    ...(agentsRef ? [{ label: "Build with…", icon: <Icon name="team" size={14} />,
      onSelect: () => run(() => openAgentsTab(agentsRef, { compose: true })) }] : []),
    ...(served ? [
      { kind: "separator" as const },
      ...SIDE_TOOLS.filter((t) => ready.split(" ").includes(t.tool)).map((t) => ({
        label: t.label, icon: <Icon name={t.icon} size={14} />, kbd: chords.tools.get(t.tool), title: t.hint,
        onSelect: () => run(() => openSideTool(store.getState(), served, t.tool)),
      })),
    ] : []),
  ];
  return { served, items };
}

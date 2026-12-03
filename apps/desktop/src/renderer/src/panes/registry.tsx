import type { Item } from "@realm/contracts";
import type { MenuItem } from "../components/Menu";
import { Suspense, type ComponentType, type JSX } from "react";
import { PlaceholderPane } from "./PlaceholderPane";
import { SessionMeta, SessionPanelActions, useSessionMenuItems } from "./session/SessionPane";
import { MachineMeta, MachinePanelActions, useMachineMenuItems } from "./machine/MachineBar";
import { TerminalMeta } from "./TerminalMeta";
import { useDocumentsMenuItems } from "./documents/shown-file";
import { PageWall, PAGE_KINDS } from "./PageWall";
import { TeammateHead, useTeammateMenu, useTeammateOfItem } from "./teammate/TeammateHead";

/** `focused`: the pane sits in the focused leaf (keyboard target — e.g. permission autofocus). */
export type PaneProps = { item: Item; visible: boolean; focused?: boolean };
const registry: Partial<Record<Item["kind"], ComponentType<PaneProps>>> = {};
export function registerPane(kind: Item["kind"], c: ComponentType<PaneProps>) { registry[kind] = c; }
export function PaneFor(props: PaneProps) {
  const C = registry[props.item.kind] ?? PlaceholderPane;
  // A pane whose code is still loading (`lazyComponent`) draws nothing over the pane's own ground.
  const pane = <Suspense fallback={null}><C {...props} /></Suspense>;
  return PAGE_KINDS.has(props.item.kind) ? <PageWall item={props.item} shown={props.visible}>{pane}</PageWall> : pane;
}

/** Optional right-side PanelBar content per item kind. */
export const paneMeta: Partial<Record<Item["kind"], (p: { item: Item }) => JSX.Element | null>> = {
  session: SessionMeta, // model label + status dot + cost, moved out of SessionPane's old header
  machine: MachineMeta,  // the state word, and the guest's live resolution in mono (Plan 25 W3)
  terminal: TerminalMeta, // "Replayed" or "Not running", and nothing at all while the pane is live
  // No simulator: its state and its controls are the device's own toolbar, over the device (SimulatorBar.tsx).
};

/**
 * Optional per-kind icon buttons in the PanelBar's action cluster, left of the ⋯ menu.
 *
 * `keep` is how many of them the bar still has room to DRAW (components/pane-bar-fit.ts). The kind
 * renders that many and hands the rest to its own `usePaneMenuItems` below, which is why both take
 * the same number: one budget, two halves of one cluster, and no way for them to disagree about
 * where a given action currently is. A kind whose bar has no ⋯ to overflow into — the browser's —
 * is given `Infinity` by PanelBar and keeps every button.
 */
export const paneActions: Partial<Record<Item["kind"], (p: { item: Item; keep: number }) => JSX.Element | null>> = {
  session: SessionPanelActions, // branch/diff + the session's own terminal drawer (Ara refresh §6)
  machine: MachinePanelActions, // one lit toggle: connected or not (Plan 25 W3)
};

/**
 * Optional per-kind rows in the PanelBar's ⋯ menu, above the layout ones every pane shares.
 *
 * A hook rather than a table of functions, and the reason is React's rules rather than taste: these
 * rows read live store state, and a table indexed by kind would call hooks CONDITIONALLY — no hooks
 * for a session pane, two for a machine. That is stable only for as long as a bar's item kind never
 * changes, which is true today and is not a thing to build a rule on.
 *
 * So every kind's hook is called for every pane, unconditionally and in a fixed order, and the kind
 * decides only which result is USED. The cost is two map lookups on a bar that has no machine in it.
 *
 * `PanelBar` stays kind-agnostic, which is its whole point: a pane bar is the same bar everywhere,
 * and a machine-shaped `if` in it would be the start of the opposite.
 */
export function usePaneMenuItems(item: Item, keep: number): MenuItem[] {
  /* Every kind's hook, every time, in a fixed order — see the note above. `keep` reaches them because the
     rows an action contributes depend on whether its BUTTON is still in the bar: the overflow is
     the same cluster, continued, not a second copy of it. */
  const session = useSessionMenuItems(item, keep);
  const machine = useMachineMenuItems(item, keep);
  const documents = useDocumentsMenuItems(item);
  const teammate = useTeammateMenu(useTeammateOfItem(item));
  if (item.kind === "session") return teammate.length > 0 ? [...teammate, { kind: "separator" }, ...session] : session;
  if (item.kind === "documents") return documents;
  return item.kind === "machine" ? machine : [];
}

/**
 * What heads a pane's bar in place of its crumb and title, when the pane stands for something its item
 * does not name: a teammate's chat is headed by the teammate. Null for every other pane. That thing
 * is changed from its own rows in the menu, so a bar with a head offers no Rename and no Delete.
 */
export function usePaneHead(item: Item): JSX.Element | null {
  const teammate = useTeammateOfItem(item);
  return teammate ? <TeammateHead teammate={teammate} /> : null;
}

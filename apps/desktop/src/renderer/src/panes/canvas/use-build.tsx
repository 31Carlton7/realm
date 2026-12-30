import { useState, type ReactNode } from "react";
import { Icon } from "@realm/ui";
import { LOCAL_HOST, basenameOf, elementChipToken, fileLabelCandidates, type BoardState } from "@realm/contracts";
import { useApp, useAppStore } from "../../state/store";
import { rpc } from "../../rpc/client";
import type { MenuItem } from "../../components/Menu";
import { buildDraft, buildable } from "./board-build";
import { licensedHereOnly, pictureName } from "./board-screens";

export type BuildDeps = {
  spaceId: string;
  /** The board's folder, absolute, and its path in the space's folder when it is served from there. */
  board: string;
  served: string | null;
  state: BoardState | null;
  selected: readonly string[];
  owner: { id: string } | null;
  /** The board's tab, which a new session opens beside. */
  itemId: string | null;
};

/**
 * Build this: the chosen screens as a request in the prompter of the session the board is beside, or of a
 * new one, for the person to read, change and send. Nothing is sent. Each screen's picture goes as a file,
 * drawn first however asleep the card is; its file and the board's folder go as chips, except to a
 * session on another computer, which is handed each screen's file instead of a path it cannot open.
 */
export function useBuild(d: BuildDeps) {
  const store = useAppStore();
  const run = useApp((s) => s.run);
  const [making, setMaking] = useState(false);
  const screens = d.state ? buildable(d.state.doc.cards, d.selected) : [];

  const build = (fresh: boolean) => run(async () => {
    const state = d.state;
    if (!state || screens.length === 0 || making) return;
    setMaking(true);
    try {
      const app = store.getState();
      let to = fresh ? null : d.owner?.id ?? null;
      if (!to) {
        to = await app.newSessionInstant(null, undefined, d.spaceId);
        if (!to) return;
        if (d.itemId) await app.openInSidePane(to, d.itemId, { show: true });
      }
      const here = (store.getState().sessions[to]?.host ?? LOCAL_HOST) === LOCAL_HOST;
      const pictures = await Promise.allSettled(screens.map(async (c) => {
        if (!d.served) throw new Error("not served");
        // A picture holding parts licensed for this Mac only stays on this Mac.
        if (!here && licensedHereOnly(c, state.doc.libraries)) throw new Error("licensed here only");
        const r = await rpc().call("canvas.cardPicture", { spaceId: d.spaceId, board: d.served, card: c.file!, w: c.w, h: c.h, urgent: true });
        return new File([Uint8Array.from(atob(r.png), (ch) => ch.charCodeAt(0))], pictureName(c.title), { type: "image/png" });
      }));
      const files = pictures.flatMap((p) => (p.status === "fulfilled" ? [p.value] : []));
      const now = store.getState();
      const chip = (path: string, candidates: string[]) => (here ? elementChipToken(now.addMentionRef(to!, { kind: "file", path }, candidates)) : null);
      const text = buildDraft({
        board: { name: basenameOf(d.board), chip: chip(d.board, [basenameOf(d.board)]) },
        screens: screens.map((card) => ({ card, chip: chip(`${d.board}/${card.file}`, fileLabelCandidates(card.file!)) })),
        arrows: state.doc.arrows, libraries: state.doc.libraries, threads: state.comments.threads,
      });
      if (files.length) await now.attachFiles(to, files);
      if (!here) await now.attachPaths(to, screens.map((c) => `${d.board}/${c.file}`));
      now.fillFromView(to, text);
    } finally {
      setMaking(false);
    }
  });

  const menuItems: MenuItem[] = screens.length === 0 ? [] : [
    { label: "Build this", onSelect: () => build(false) },
    { label: "Build in a new session", onSelect: () => build(true) },
    { kind: "separator" },
  ];

  const footButton: ReactNode = screens.length > 0 && (
    <div className="dm-foot">
      <div className="dm-foot-btns">
        <button type="button" className="btn primary" disabled={making} aria-busy={making || undefined}
          title="Put a request to build this screen in the prompter, to send when you are ready" onClick={() => build(false)}>
          <Icon name="rocket" size={14} /><span>Build this</span>
        </button>
      </div>
    </div>
  );

  return { menuItems, footButton };
}

import { memo, type ReactNode } from "react";
import type { BoardCard } from "@realm/contracts";
import { Markdown } from "../session/Markdown";
import { PlotFills } from "../settings/usage/Charts";
import { cardLabel, noteKind } from "./board-cards";

/**
 * One card on the ground, at its place in board units. A card is its fill and nothing else; its name
 * sits over it, as a frame's label does. Notes go through the same Markdown as documents and the chat,
 * a picture is its file, and a screen is its page while it is live, else its title and size. A kind
 * this version does not draw keeps its place, with its title and a plain line.
 */
export const BoardCardView = memo(function BoardCardView({ card, text, picture, selected, frame = null, using = false }: {
  card: BoardCard;
  /** The note's text, once it has been read. */
  text: string | undefined;
  /** The picture's address, for an image card. */
  picture: string | null;
  /** Chosen: its label turns the accent. The outline and corners are the board's, drawn over the layer. */
  selected: boolean;
  /** A live screen's page; a screen without one is asleep. */
  frame?: ReactNode;
  /** The screen's page has the pointer: a double-click or ⌥ gave it, and Escape takes it back. */
  using?: boolean;
}) {
  const label = cardLabel(card, text);
  const drawn = card.kind === "note" && text !== undefined && noteKind(text) !== "Note";
  return (
    <div className="board-card" data-card={card.id} data-kind={card.kind} data-selected={selected || undefined}
      data-using={using || undefined}
      style={{ left: card.x, top: card.y, width: card.w, height: card.h }}>
      <div className="board-card-label">
        {label.kind}
        {label.aside && <span className="board-card-aside">{label.aside}</span>}
      </div>
      {card.kind === "note" ? (
        <div className="board-face board-note" data-drawn={drawn ? "" : undefined} aria-label={card.title || undefined}>
          {text !== undefined && <PlotFills.Provider value={drawn}><Markdown text={text} /></PlotFills.Provider>}
        </div>
      ) : card.kind === "image" ? (
        <div className="board-picture">{picture && <img src={picture} alt={card.title || label.aside} draggable={false} />}</div>
      ) : card.kind === "screen" && frame ? (
        <div className="board-face board-screen">{frame}</div>
      ) : card.kind === "screen" ? (
        <div className="board-face board-placeholder">
          <span className="board-placeholder-title">{card.title || "Screen"}</span>
          <span className="board-placeholder-line">{Math.round(card.w)} × {Math.round(card.h)}</span>
        </div>
      ) : (
        <div className="board-face board-placeholder">
          <span className="board-placeholder-title">{card.title || "Untitled card"}</span>
          <span className="board-placeholder-line">This version of Realm does not show {card.kind} cards.</span>
        </div>
      )}
    </div>
  );
});

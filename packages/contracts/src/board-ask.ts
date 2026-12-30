import { z } from "zod";
import { IdSchema } from "./ids";
import { BoardRefSchema, CardIdSchema, type BoardCard } from "./canvas";
import { DesignElementSchema, DesignPromptSchema, designContext, type DesignElement } from "./browser-design";

/**
 * An ask about a card on a board, or an element of a screen card, from the Ask box under it. It goes to
 * `sessionId`, which the window names as the session whose tab the board is in, as a message with the
 * board, the card, its file and the element attached the way design mode attaches one.
 */
export const CanvasAskParamsSchema = BoardRefSchema.extend({
  sessionId: IdSchema,
  card: CardIdSchema,
  prompt: DesignPromptSchema,
  element: DesignElementSchema.optional(),
});
export type CanvasAskParams = z.infer<typeof CanvasAskParamsSchema>;

/** The note an ask carries: where the card is, and with an element, design mode's own context for it. */
export function boardAskContext(board: string, card: Pick<BoardCard, "id" | "kind" | "title" | "file">, element?: DesignElement): string {
  const named = card.title ? ` ${JSON.stringify(card.title)}` : "";
  const file = card.file ? ` Its file is ${JSON.stringify(card.file)} inside the board's folder.` : "";
  const where = `\n\nThe user asks about the ${card.kind} card${named} (id ${card.id}) on the board ${JSON.stringify(board)}.${file}`;
  return where + (element ? designContext(element) : "");
}

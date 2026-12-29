/**
 * How the pictures a reply names are drawn in a chat (Settings ▸ Appearance ▸ Sessions): `thumbnails`,
 * the pictures themselves in one row at one height, or `cards`, a row each in the reply's set of files
 * as every other kind is drawn. Stored under `CHAT_PICTURES_KEY`; a home that never chose, or holds a
 * word this build does not know, reads as thumbnails.
 */
export const CHAT_PICTURES = ["thumbnails", "cards"] as const;
export type ChatPictures = (typeof CHAT_PICTURES)[number];
export const CHAT_PICTURES_KEY = "sessions.chatPictures";
export const CHAT_PICTURES_DEFAULT: ChatPictures = "thumbnails";

export const chatPictures = (raw: unknown): ChatPictures =>
  typeof raw === "string" && (CHAT_PICTURES as readonly string[]).includes(raw) ? (raw as ChatPictures) : CHAT_PICTURES_DEFAULT;

export const CHAT_PICTURES_COPY = {
  label: "Pictures in a chat",
  detail: "Thumbnails shows the pictures a reply names in one row. Cards lists them with their name and size.",
  options: { thumbnails: "Thumbnails", cards: "Cards" },
} as const;

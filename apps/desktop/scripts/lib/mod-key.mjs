/**
 * The command key of the platform the check runs on: `metaKey` on a Mac, `ctrlKey` everywhere else,
 * as the app reads it. Spliced into a page expression as a KeyboardEvent property name:
 *
 *   `new KeyboardEvent("keydown", { key: "k", ${MOD_KEY}: true, bubbles: true })`
 *
 * A script that tests the Mac's own key on purpose keeps `metaKey`.
 */
export const MOD_KEY = process.platform === "darwin" ? "metaKey" : "ctrlKey";

import { REDUCED_MOTION_DEFAULT, REDUCED_MOTION_KEY, REDUCED_MOTION_PREFS } from "./motion";
import { MID_TURN_MODE_KEY, MID_TURN_MODES } from "./presets";
import { TERMINALS_CURSOR_BLINK_DEFAULT, TERMINALS_CURSOR_BLINK_KEY } from "./terminals";

/** Light, dark, or follow macOS. The palette each face wears is a second setting, not this one. */
export const SETTING_THEME = "ui.theme";
/** The palette each face wears: a built-in theme's name or an imported theme's id. Not on the list
 *  below, because its values are whatever is installed; `theme_import` is the one tool that sets it,
 *  to the theme it has just imported. */
export const SETTING_THEME_NAME = { light: "ui.themeName.light", dark: "ui.themeName.dark" } as const;
/** What a theme's colours are worked out from besides the palette each face wears: the contrast
 *  slider, and the colours the person changed in a palette. */
export const SETTING_THEME_CONTRAST = "ui.contrast";
export const SETTING_THEME_OVERRIDES = "ui.themeOverrides";
/** Which key sends a message: Return, or ⌘Return (and Return makes a new line). */
export const SETTING_SUBMIT_KEY = "ui.submitKey";
/** Whether the prompter turns markdown into formatting as it is typed. Off, it is the plain box. */
export const SETTING_FORMAT_AS_YOU_TYPE = "ui.formatAsYouType";

/** Whether a lead may answer the cards its own sub-agents raise (`agent_reply`). Off unless the person
 *  turned it on; off, every card waits for the person, as before leads could answer. Not on
 *  `AGENT_SETTINGS` below: it decides what an agent may do. */
export const SETTING_LEADS_ANSWER_SUB_AGENTS = "agents.leadsAnswerSubAgents";

type AgentSetting = { key: string; values: readonly (string | boolean)[]; fallback: string | boolean; about: string };

/**
 * The settings an agent may read and change with `realm-workspace`'s `settings_get` / `settings_set`
 * — an allowlist, and deliberately a short one.
 *
 * What is on it: things the user sees at once and can put back with one click, that change how Realm
 * looks or how its keys behave, and nothing else. What is not, and must never be: anything that
 * decides what an agent may do (permission modes and their defaults, sandboxing, MCP servers and the
 * provider switches, the computer-use and machine allowlists), anything holding or sending a secret
 * or a message off the Mac (sign-ins, notification relays, webhooks), anything that deletes (terminal
 * history), and anything that reaches outside Realm (the editor files open in, sleep prevention). An
 * agent that could change those could widen its own reach, or send the user's words somewhere, on one
 * approval of what looked like a preference.
 *
 * Every value is from a closed list, so a call cannot store something the app will not read back.
 */
export const AGENT_SETTINGS = {
  theme: { key: SETTING_THEME, values: ["system", "light", "dark"], fallback: "system", about: "light or dark, or follow macOS" },
  reduceMotion: { key: REDUCED_MOTION_KEY, values: REDUCED_MOTION_PREFS, fallback: REDUCED_MOTION_DEFAULT, about: "reduce animation: on, off, or follow macOS" },
  submitKey: { key: SETTING_SUBMIT_KEY, values: ["enter", "cmdEnter"], fallback: "enter", about: "which key sends a message — Return, or ⌘Return (Return then makes a new line)" },
  formatAsYouType: { key: SETTING_FORMAT_AS_YOU_TYPE, values: [true, false], fallback: false, about: "whether the prompter shows quotes and code as formatting while a message is typed; what is sent is the same markdown" },
  midTurnMode: { key: MID_TURN_MODE_KEY, values: MID_TURN_MODES, fallback: "queue", about: "a message sent while an agent is working waits for the turn to end (queue) or goes into it now (steer)" },
  terminalCursorBlink: { key: TERMINALS_CURSOR_BLINK_KEY, values: [true, false], fallback: TERMINALS_CURSOR_BLINK_DEFAULT, about: "whether the terminal's cursor blinks" },
} as const satisfies Record<string, AgentSetting>;
export type AgentSettingName = keyof typeof AGENT_SETTINGS;
export const AGENT_SETTING_NAMES = Object.keys(AGENT_SETTINGS) as AgentSettingName[];

/** The settings an open window applies the moment they change (the store's `applySettingChanged`),
 *  and so the only ones `settings.set` announces. A broadcast reaches every socket, the CLI's token
 *  included, which may not read settings; some settings hold a webhook or a phone number. */
export const LIVE_SETTINGS: ReadonlySet<string> = new Set([
  ...AGENT_SETTING_NAMES.map((n) => AGENT_SETTINGS[n].key),
  SETTING_THEME_NAME.light,
  SETTING_THEME_NAME.dark,
]);

/** The settings a paired phone's copy of the Mac's theme is made from. `settings.set` announces them
 *  as it does `LIVE_SETTINGS`, so the phone hears a change of any; a window applies only the live ones. */
export const THEME_SETTINGS: ReadonlySet<string> = new Set([
  SETTING_THEME_NAME.light,
  SETTING_THEME_NAME.dark,
  SETTING_THEME_CONTRAST,
  SETTING_THEME_OVERRIDES,
]);

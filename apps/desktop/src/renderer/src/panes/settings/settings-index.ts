import type { IconName } from "@realm/ui";
import {
  AGENT_META, ASSISTANT_CHORDS, CARET_COPY, KEY_COMMANDS, NOTIFICATION_CATEGORIES, SELECTABLE_AGENT_KINDS,
  TERMINALS_CURSOR_BLINK_COPY, TERMINALS_CURSOR_STYLE_COPY, TERMINALS_HISTORY_COPY, EVENT_RETENTION_COPY, type NotificationCategory,
} from "@realm/contracts";
import { capabilities } from "../../platform";

/** One page of Settings, as the rail lists it. */
export type SettingsTab =
  | "general" | "appearance" | "keys" | "notifications" | "dictation" | "devices"
  | "engines" | "usage" | "ram"
  | "signins"
  | "permissions" | "computer-use"
  | "import" | "archived" | "storage";

/**
 * The rail, in reading order: a heading per kind of question, and the pages that answer it.
 *
 * Seven flat tabs read as seven equal things, and they were not — "App" alone held a theme picker, a
 * permission default, a notification relay and the credits. Split by what a person comes here
 * about: themselves and the app's manners, the engines and what they cost, the browser, the Mac, and
 * the data Realm keeps.
 */
export const SETTINGS_GROUPS: readonly { label: string; tabs: readonly { id: SettingsTab; label: string; icon: IconName }[] }[] = [
  { label: "You", tabs: [
    { id: "general", label: "General", icon: "settings" }, { id: "appearance", label: "Appearance", icon: "sun" },
    { id: "keys", label: "Keys", icon: "command" }, { id: "notifications", label: "Notifications", icon: "bell" },
    // The pack's smartphone, which the set holds under the device pane's name.
    { id: "devices", label: "Devices", icon: "simulator" },
    { id: "dictation", label: "Dictation", icon: "mic" },
  ] },
  { label: "Engines", tabs: [{ id: "engines", label: "Engines", icon: "cpu" }, { id: "usage", label: "Usage", icon: "settingsUsage" }, { id: "ram", label: "RAM", icon: "settingsRam" }] },
  { label: "Browser", tabs: [{ id: "signins", label: "Passwords", icon: "key" }] },
  { label: "Computer", tabs: [{ id: "permissions", label: "Permissions", icon: "shieldCheck" }, { id: "computer-use", label: "Computer use", icon: "pointer" }] },
  { label: "Data", tabs: [{ id: "import", label: "Import", icon: "settingsImport" }, { id: "archived", label: "Archived", icon: "settingsArchived" }, { id: "storage", label: "Storage", icon: "settingsStorage" }] },
];

/**
 * Whether this OS has what a page is about. The Computer pages are the Mac's own — Accessibility and
 * Screen Recording, the `mac` CLI's grants — and on Linux and Windows there is nothing on them to
 * set, so they are not drawn rather than drawn empty.
 */
export function tabAvailable(tab: SettingsTab): boolean {
  const caps = capabilities();
  if (tab === "permissions") return caps.macCli || caps.accessibility;
  if (tab === "computer-use") return caps.accessibility;
  if (tab === "dictation") return caps.dictation;
  return true;
}

/** The rail as this OS draws it: `SETTINGS_GROUPS` less the pages it has nothing for, and any heading
 *  left with none. */
export function visibleSettingsGroups(): typeof SETTINGS_GROUPS {
  return SETTINGS_GROUPS.map((g) => ({ ...g, tabs: g.tabs.filter((t) => tabAvailable(t.id)) })).filter((g) => g.tabs.length > 0);
}

export function settingsTabLabel(tab: SettingsTab): string {
  for (const g of SETTINGS_GROUPS) for (const t of g.tabs) if (t.id === tab) return t.label;
  return tab;
}

/** Human words for W5's notification categories, default-on. The sentence is the row's `title`:
 *  nine of them stacked under nine labels they mostly restated was the bulk of that page's reading. */
export const CATEGORY_COPY: Record<NotificationCategory, { label: string; desc: string }> = {
  permission: { label: "Permission requests", desc: "An agent is waiting on your yes or no." },
  session_done: { label: "Sessions finishing", desc: "A session settled while you were looking elsewhere." },
  mcp_health: { label: "Connection trouble", desc: "An MCP server failed or tripped its circuit breaker." },
  agent_probe: { label: "Engine regressions", desc: "A CLI that used to work stops probing available." },
  worktree_hazard: { label: "Worktree hazards", desc: "A removal or restore was refused because the tree changed underneath it." },
  review_done: { label: "Reviews finishing", desc: "A requested review landed its verdict on the diff pane." },
  run_blocked: { label: "Runs needing you", desc: "An unattended run stopped and asked for a person." },
  run_done: { label: "Runs finishing", desc: "A durable run reached a final state." },
  budget: { label: "Spend thresholds", desc: "This month's agent spend passed one of your budget thresholds." },
  pr_merged: { label: "Pull requests merging", desc: "A pull request you shipped or are watching merged." },
  pr_checks_failed: { label: "Failing checks", desc: "Checks failed on a pull request you shipped or are watching." },
  agent_note: { label: "Agent notes", desc: "An agent asked to tell you something. Clicking one opens its session." },
};

/**
 * One thing a search can land on.
 *
 * `id` is what the element on the page carries as `data-setting`, which is how a jump finds it once
 * its page has rendered. A `page` entry has no element: it stands for a page that is a report rather
 * than a list of rows, and landing on it opens the page.
 */
export type SettingEntry = {
  id: string;
  tab: SettingsTab;
  /** The heading the row sits under, where its page has more than one group. */
  section?: string;
  /** The row's label as the page prints it, so a result and the row it lands on read the same. */
  label: string;
  /** Words someone might type for this row that its label does not contain. Matched, never shown. */
  terms?: string;
  page?: true;
  /** For a row a page draws only where the thing exists — the App icon row needs a Dock, the iPhone
   *  row a paired phone. False means search leaves it out — a result that lands on a row that is not
   *  there is a dead end — and the index-agrees-with-page test does not expect it. Absent means always. */
  available?: (facts: SettingsFacts) => boolean;
};

/** What the store knows that decides whether a row is drawn at all. */
export type SettingsFacts = { phonesPaired: boolean };
export const NO_FACTS: SettingsFacts = { phonesPaired: false };

/**
 * Every row a search can find, in the order the pages draw them.
 *
 * Written out rather than read off the rendered pages, because only one page is rendered at a time
 * and rendering the rest to search them would run what they run on mount — the Usage page reads a
 * whole time range, the Engines page probes every CLI. `settings-search.test.tsx` renders each page
 * and holds the two in step: every entry is on its page, and every row on a page is here.
 */
export const SETTINGS_INDEX: readonly SettingEntry[] = [
  // General
  { id: "submit-key", tab: "general", section: "Sessions", label: "Send message with", terms: "enter return submit keyboard" },
  { id: "home", tab: "general", section: "Sessions", label: "Start screen", terms: "home start landing waiting greeting ask box needs ok working ready" },
  { id: "format-as-you-type", tab: "general", section: "Sessions", label: "Format as you type", terms: "markdown rich text quote code block prompter editor" },
  { id: "prompter-layout", tab: "general", section: "Sessions", label: "Prompter layout", terms: "prompter composer one row classic model access computer context" },
  { id: "mid-turn", tab: "general", section: "Sessions", label: "A message typed while a turn is running", terms: "queue steer interrupt" },
  { id: "default-permission", tab: "general", section: "Sessions", label: "New sessions start in", terms: "permission mode default full access accept edits ask bypass" },
  { id: "subagents-nest", tab: "general", section: "Sub-agents", label: "Sub-agents can start their own", terms: "sub-agent delegate nesting nested grandchild depth level tree agent_run agent_start" },
  { id: "leads-answer", tab: "general", section: "Sub-agents", label: "Let leads answer their sub-agents", terms: "sub-agent delegate lead question approval card answer agent_reply" },
  { id: "quick-chat-model", tab: "general", section: "Sessions", label: "Quick chat model", terms: "quick chat popup fast model haiku engine option command n" },
  { id: "open-files-in", tab: "general", section: "Files", label: "Open files in", terms: "editor cursor vscode code zed xcode ide path" },
  { id: "open-links-in", tab: "general", section: "Links", label: "Open links in", terms: "web url browser default safari chrome realm click command" },
  { id: "open-meetings", tab: "general", section: "Meetings", label: "Open the meeting when it starts", terms: "calendar join call zoom meet teams webex facetime link notification auto",
    available: () => capabilities().meetings },
  { id: "start-assistant", tab: "general", section: "Meetings", label: "Start the assistant when a call starts", terms: "meeting assistant listen auto microphone zoom meet teams facetime slack discord transcribe",
    available: () => capabilities().meetings },
  { id: "sidebar-activity-order", tab: "general", section: "Sidebar", label: "Sort spaces by activity", terms: "order drag strip" },
  { id: "confirm-delete", tab: "general", section: "Deleting", label: "Ask before deleting", terms: "confirm delete trash" },
  { id: "event-retention", tab: "general", section: "Storage", label: EVENT_RETENTION_COPY.label, terms: "retention trim prune disk space database old sessions vacuum" },
  { id: "terminal-history", tab: "general", section: "Terminals", label: TERMINALS_HISTORY_COPY.label, terms: "output history restart" },
  { id: "terminal-dock", tab: "general", section: "Terminals", label: "Session terminal", terms: "bottom right position dock place shell" },
  { id: "terminal-colors", tab: "general", section: "Terminals", label: "Terminal colours", terms: "colors palette ansi theme p10k powerlevel10k shell xterm" },
  { id: "updates", tab: "general", section: "Updates", label: "Check for updates", terms: "version restart install" },
  { id: "auto-install-updates", tab: "general", section: "Updates", label: "Install updates automatically", terms: "auto update quit install background" },
  { id: "prevent-sleep", tab: "general", section: "Power", label: "Keep the Mac awake while agents work", terms: "sleep caffeinate battery idle" },
  { id: "low-power", tab: "general", section: "Power", label: "Low power", terms: "battery animation motion energy" },
  { id: "easter-eggs", tab: "general", section: "Easter eggs", label: "Let Realm mess around", terms: "fun playful" },
  { id: "report-bug", tab: "general", section: "About", label: "Report a bug", terms: "issue problem crash github feedback" },
  { id: "request-feature", tab: "general", section: "About", label: "Request a feature", terms: "issue idea suggestion github feedback" },
  { id: "star-realm", tab: "general", section: "About", label: "Star Realm on GitHub", terms: "repository" },
  { id: "realm-on-github", tab: "general", section: "About", label: "Realm on GitHub", terms: "repository source code releases open" },

  // Appearance
  { id: "theme", tab: "appearance", label: "Theme", terms: "mode dark light system" },
  { id: "palette-dark", tab: "appearance", label: "Dark theme", terms: "palette colours colors" },
  { id: "palette-light", tab: "appearance", label: "Light theme", terms: "palette colours colors" },
  { id: "theme-colours", tab: "appearance", label: "Accent, background and foreground", terms: "colours colors hex copy custom" },
  { id: "vscode-theme", tab: "appearance", label: "Import a VS Code theme", terms: "colours colors palette json" },
  { id: "contrast", tab: "appearance", label: "Contrast", terms: "ink text legibility readability" },
  { id: "sidebar-translucency", tab: "appearance", label: "Sidebar translucency", terms: "transparency transparent vibrancy material opacity window" },
  { id: "pane-translucency", tab: "appearance", label: "Pane translucency", terms: "transparency transparent vibrancy material opacity window" },
  { id: "your-messages", tab: "appearance", label: "Your messages", terms: "bubble chat transparency see-through theme colour color solid" },
  { id: "reduce-motion", tab: "appearance", label: "Reduce motion", terms: "animation movement accessibility" },
  { id: "session-view", tab: "appearance", label: "Session view", terms: "terminal view chat native terminal tui claude codex cli mono" },
  { id: "terminal-prompter", tab: "appearance", label: "Terminal prompter", terms: "terminal view prompter compact raised input composer" },
  { id: "agent-views", tab: "appearance", label: "Views the agent makes", terms: "interactive view widget calculator slider html sandbox agent drawn code realm-view" },
  { id: "agent-views-send", tab: "appearance", label: "Views can send messages", terms: "view button send message prompter fill click agent realm-view" },
  { id: "chat-pictures", tab: "appearance", label: "Pictures in a chat", terms: "pictures images screenshots thumbnails cards files reply transcript" },
  { id: "tool-thumbnails", tab: "appearance", label: "Pictures in tool calls", terms: "pictures images screenshots thumbnails pdf video read tool calls ledger transcript" },
  { id: "app-icon", tab: "appearance", label: "App icon", terms: "dock logo alternate custom realm",
    available: () => capabilities().dockIcons && typeof window.realm?.appIcon?.set === "function" },
  { id: "background", tab: "appearance", section: "Background", label: "New sessions", terms: "background backdrop wallpaper picture image gallery dither halftone shuffle off" },
  { id: "background-effect", tab: "appearance", section: "Background", label: "Effect", terms: "background effect dither halftone pixel smoke ribbed glass texture print" },
  { id: "background-credits", tab: "appearance", section: "Background", label: "Picture credits", terms: "background painting artist museum attribution licence credit nasa" },
  { id: "background-images", tab: "appearance", section: "Background", label: "Your images", terms: "background wallpaper picture photo custom add upload" },
  { id: "background-motion", tab: "appearance", section: "Background", label: "Background motion", terms: "background animation drift move" },
  { id: "ui-font", tab: "appearance", section: "Text", label: "UI font", terms: "typeface family weight interface" },
  { id: "ui-font-size", tab: "appearance", section: "Text", label: "UI font size", terms: "text bigger smaller larger zoom px" },
  { id: "content-font", tab: "appearance", section: "Text", label: "Content font", terms: "prose messages markdown documents serif typeface family" },
  { id: "line-height", tab: "appearance", section: "Text", label: "Line height", terms: "leading spacing" },
  { id: "code-font", tab: "appearance", section: "Text", label: "Code font", terms: "monospace typeface family" },
  { id: "code-font-size", tab: "appearance", section: "Text", label: "Code font size", terms: "text bigger smaller larger terminal px" },
  { id: "font-library", tab: "appearance", section: "Text", label: "Add a font from Google Fonts", terms: "download install typeface family" },
  { id: "caret-preview", tab: "appearance", section: "Cursor", label: "Try the cursor", terms: "caret preview type field" },
  { id: "caret-shape", tab: "appearance", section: "Cursor", label: CARET_COPY.shape.label, terms: "caret line thin pill beam block outline underline prompter field editor" },
  { id: "caret-animation", tab: "appearance", section: "Cursor", label: CARET_COPY.animation.label, terms: "caret blink smooth fade phase expand pulse solid still rest" },
  { id: "caret-glide", tab: "appearance", section: "Cursor", label: CARET_COPY.glide.label, terms: "caret smooth movement slide" },
  { id: "caret-colour", tab: "appearance", section: "Cursor", label: CARET_COPY.colour.label, terms: "caret color accent ink" },
  { id: "terminal-cursor-style", tab: "appearance", section: "Cursor", label: TERMINALS_CURSOR_STYLE_COPY.label, terms: "terminals caret block bar line underline shape" },
  { id: "terminal-cursor-blink", tab: "appearance", section: "Cursor", label: TERMINALS_CURSOR_BLINK_COPY.label, terms: "terminals caret" },

  // Keys: what Realm answers from any app, on a Mac.
  { id: "quick-chat-shortcut", tab: "keys", section: "From anywhere", label: "Open the quick chat from any app", terms: "global shortcut hotkey popup panel anywhere system-wide",
    available: () => capabilities().quickChatPanel },
  { id: "double-tap-command", tab: "keys", section: "From anywhere", label: "Double-tap opens the quick chat", terms: "global hotkey shortcut cmd command popup anywhere", available: () => capabilities().accessibility },
  { id: "double-tap-side", tab: "keys", section: "From anywhere", label: "Key to double-tap", terms: "left right either command option alt control ctrl siri quick chat", available: () => capabilities().accessibility },
  { id: "quick-chat-hide", tab: "keys", section: "From anywhere", label: "Hide the quick chat from screen sharing", terms: "screen share recording capture zoom meet private",
    available: () => capabilities().quickChatPanel },
  { id: "assistant-hold-key", tab: "keys", section: "Meeting assistant", label: "Hold for assistant shortcuts", terms: "fn globe right option command control ctrl modifier meeting hotkey", available: () => capabilities().accessibility },
  { id: "assistant-chords", tab: "keys", section: "Meeting assistant", label: "Assistant shortcuts", terms: "meeting fn hotkey chord keys listen answer", available: () => capabilities().accessibility },
  { id: "assistant-takes-typing", tab: "keys", section: "Meeting assistant", label: "Typing goes to the open assistant", terms: "keyboard focus type keystrokes hidden meeting app in front",
    available: () => capabilities().accessibility },
  ...ASSISTANT_CHORDS.map(({ key, label }): SettingEntry => ({ id: `assistant-chord:${key}`, tab: "keys", section: "Meeting assistant", label, terms: "meeting assistant fn shortcut",
    available: () => capabilities().accessibility })),
  { id: "assistant-model", tab: "keys", section: "Meeting assistant", label: "Assistant model", terms: "meeting answers claude haiku sonnet opus quick chat model",
    available: () => capabilities().accessibility },
  { id: "keys-try", tab: "keys", section: "Meeting assistant", label: "Try it", terms: "test keyboard fn double-tap", available: () => capabilities().accessibility },
  // Keys: every command a chord can be bound to, under the group the page lists it in.
  { id: "keys", tab: "keys", label: "Shortcuts", terms: "keyboard keybindings hotkeys chord" },
  ...KEY_COMMANDS.map((c): SettingEntry => ({ id: `key:${c.id}`, tab: "keys", section: c.group, label: c.label, terms: "shortcut keyboard" })),

  // Notifications
  { id: "desktop-notifications", tab: "notifications", label: "Notify me outside Realm", terms: "system banner dock badge alert" },
  { id: "sound-cues", tab: "notifications", label: "Play a sound with it", terms: "chime audio cue" },
  { id: "sound-volume", tab: "notifications", label: "Volume", terms: "sound loudness audio" },
  { id: "approval-popups", tab: "notifications", label: "Approval popups", terms: "request allow deny popup corner stack" },
  { id: "relay-imessage", tab: "notifications", label: "Text me when an agent needs me", terms: "imessage sms phone messages relay" },
  { id: "relay-slack", tab: "notifications", label: "Post to Slack", terms: "webhook relay" },
  { id: "relay-iphone", tab: "notifications", label: "Notify my iPhone", terms: "phone push mobile relay",
    available: (facts) => facts.phonesPaired },
  ...NOTIFICATION_CATEGORIES.map((c): SettingEntry => ({ id: `notify:${c}`, tab: "notifications", section: "Notify me about", label: CATEGORY_COPY[c].label })),
  { id: "session-done-when", tab: "notifications", section: "Notify me about", label: "Tell me", terms: "sessions finishing work done every turn" },

  // Dictation
  { id: "dictation-microphone", tab: "dictation", label: "Microphone", terms: "input device mic airpods headset voice dictate speech to text" },
  { id: "voice-mode", tab: "dictation", label: "Voice mode", terms: "talk speak conversation hands-free read aloud replies" },
  { id: "voice-voice", tab: "dictation", label: "Voice", terms: "voice mode speech speak premium enhanced natural download read aloud tts" },
  { id: "voice-rate", tab: "dictation", label: "Speaking speed", terms: "voice mode rate fast slow" },
  { id: "voice-pause", tab: "dictation", label: "Send after a pause of", terms: "voice mode end of turn silence wait delay" },
  { id: "voice-hands-free", tab: "dictation", label: "Listen hands-free", terms: "voice mode push to talk microphone" },

  // Devices
  { id: "pair-iphone", tab: "devices", label: "Pair an iPhone", terms: "phone mobile qr code scan" },
  { id: "computers", tab: "devices", label: "Computers", terms: "vm virtual machine server remote host linux ssh cloud google gcp edit remove setup" },
  { id: "add-computer", tab: "devices", section: "Computers", label: "Add a computer", terms: "vm virtual machine server remote host linux ssh cloud google gcp new" },
  { id: "cloud-accounts", tab: "devices", label: "Cloud accounts", terms: "google cloud gcp gcloud sign in" },
  { id: "cloud-gcp-billing", tab: "devices", section: "Cloud accounts", label: "Billing account", terms: "google cloud gcp gcloud credits" },
  { id: "cloud-gcp-project", tab: "devices", section: "Cloud accounts", label: "Project", terms: "google cloud gcp gcloud" },
  { id: "cloud-gcp-add-account", tab: "devices", section: "Cloud accounts", label: "Another account", terms: "google cloud account add sign in key service account multiple gcloud" },
  { id: "cloud-blaxel-add-account", tab: "devices", section: "Cloud accounts", label: "Another account", terms: "blaxel account add sign in api key workspace multiple bl" },

  // Engines
  { id: "engine-checks", tab: "engines", label: "Check for new models", terms: "updates cli version catalog" },
  ...SELECTABLE_AGENT_KINDS.map((k): SettingEntry => ({ id: `engine:${k}`, tab: "engines", label: AGENT_META[k].label, terms: "agent cli install update sign login" })),
  { id: "failover", tab: "engines", label: "Failover", terms: "retry stalled turn hand over fallback limit chain" },
  { id: "laya", tab: "engines", label: "Laya (local decisions)", terms: "local model shadow assist recordings evaluation log",
    available: () => capabilities().laya },

  // Usage
  { id: "usage", tab: "usage", label: "Spend, tokens and activity", terms: "cost money usage chart heaviest sessions plan limits", page: true },
  { id: "usage-plan", tab: "usage", label: "Plan limits", terms: "quota left remaining reset 5-hour weekly rate limit subscription claude codex pace" },
  { id: "usage-sessions", tab: "usage", label: "Heaviest sessions", terms: "most expensive cost tokens open" },
  { id: "usage-cloud", tab: "usage", label: "Cloud spend", terms: "gcp google cloud aws amazon blaxel vm machines sandboxes billing cost credit" },
  { id: "usage-budget", tab: "usage", label: "Monthly budget", terms: "spend limit threshold cost" },

  // RAM
  { id: "ram", tab: "ram", label: "What Realm holds in memory", terms: "memory swap pressure footprint processes heavy slow", page: true },
  { id: "ram-free-engines", tab: "ram", section: "Free memory now", label: "Stop idle engines", terms: "memory claude codex agents processes" },
  { id: "ram-free-simulators", tab: "ram", section: "Free memory now", label: "Shut down simulators Realm booted", terms: "memory ios iphone simulator xcode",
    available: () => capabilities().simulators },
  { id: "ram-free-browsers", tab: "ram", section: "Free memory now", label: "Discard hidden browser panes", terms: "memory tabs pages renderer" },
  { id: "ram-free-laya", tab: "ram", section: "Free memory now", label: "Stop Laya", terms: "memory local model python",
    available: () => capabilities().laya },
  { id: "ram-agents", tab: "ram", section: "Sub-agents", label: "Working at once", terms: "sub-agents delegate parallel limit concurrent waiting for the mac memory" },
  { id: "ram-engine-idle", tab: "ram", section: "Let go of idle work", label: "Stop an idle engine after", terms: "memory reap timeout claude codex agents" },
  { id: "ram-mcp-idle", tab: "ram", section: "Let go of idle work", label: "Stop an idle MCP server after", terms: "memory stdio timeout" },
  { id: "ram-laya-idle", tab: "ram", section: "Let go of idle work", label: "Stop Laya after", terms: "memory local model python timeout",
    available: () => capabilities().laya },
  { id: "ram-simulator-idle", tab: "ram", section: "Let go of idle work", label: "Shut down a simulator Realm booted after", terms: "memory ios iphone timeout",
    available: () => capabilities().simulators },
  { id: "ram-browser-idle", tab: "ram", section: "Let go of idle work", label: "Discard a hidden browser pane after", terms: "memory tabs timeout" },
  { id: "ram-browser-keep", tab: "ram", section: "Let go of idle work", label: "Hidden browser panes kept loaded", terms: "memory tabs recent" },
  { id: "ram-window-idle", tab: "ram", section: "Let go of idle work", label: "Unload a window not focused for", terms: "memory windows idle renderer" },
  { id: "ram-window-unload", tab: "ram", section: "Let go of idle work", label: "Unload idle windows", terms: "memory windows launch restore renderer background" },
  { id: "ram-adaptive", tab: "ram", section: "Let go of idle work", label: "Sooner when memory is short", terms: "memory pressure swap adaptive" },

  // Sign-ins
  { id: "signins-profile", tab: "signins", label: "Sign-ins for this profile", terms: "profile share copy cookies isolate separate" },
  { id: "saved-signins", tab: "signins", label: "Saved passwords", terms: "password credential login account generated agent sign-up sign-in import csv export show copy edit keychain never always allow" },
  { id: "passkeys", tab: "signins", label: "Passkeys", terms: "webauthn" },
  { id: "touch-id", tab: "signins", label: "Touch ID", terms: "fingerprint presence biometric" },
  { id: "unlock-policy", tab: "signins", label: "Unlock sign-ins with", terms: "touch id password session without asking unattended lab mac mini headless policy" },

  // Permissions
  { id: "computer-control", tab: "computer-use", label: "Computer control", terms: "accessibility screen recording grant macos" },
  { id: "computer-spaces", tab: "computer-use", label: "Computer control in each space", terms: "realm-computer apps always allowed bundle switch drive" },
  { id: "mac-apps", tab: "permissions", label: "Apps on this Mac", terms: "calendar reminders contacts mail messages notes automation full disk access grant macos" },
  { id: "realm-access", tab: "permissions", label: "Realm's own access", terms: "files folders full disk grant macos" },

  // Import
  { id: "import", tab: "import", label: "Import from the agent CLIs", terms: "claude codex cursor transcripts memory skills history", page: true },

  // Archived
  { id: "archived", tab: "archived", label: "Archived sessions", terms: "archive restore unarchive delete shelf old", page: true },
  { id: "storage", tab: "storage", label: "What Realm keeps on disk", terms: "disk space storage size free clean cleanup delete database vacuum compact worktrees node_modules browser service worker cache uninstall backups transcripts claude", page: true },
];

/** Words, lower-cased and split on everything that is not a letter or a digit — so "sign in" finds
 *  "Sign-ins" and "subagent" does not have to know where the label put its hyphen. */
const words = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * The entries a query finds: each typed word must START a word of the row — its label, its page,
 * its section, or the terms it is known by. A prefix rather than a substring, because a substring
 * search on a short word matches everything: "in" is inside "Line height", "Blink" and "Sign-ins".
 *
 * Ranked by where the words landed — all in the label first, then label and place, then anything
 * that needed the terms — and in page order within a rank, so a query that names a page lists that
 * page's rows as the page draws them.
 */
export function searchSettings(query: string, facts: SettingsFacts = NO_FACTS): SettingEntry[] {
  const typed = words(query);
  if (typed.length === 0) return [];
  const starts = (pool: string[]) => typed.every((w) => pool.some((p) => p.startsWith(w)));
  const hits: { entry: SettingEntry; rank: number; at: number }[] = [];
  SETTINGS_INDEX.forEach((entry, at) => {
    if (entry.available?.(facts) === false || !tabAvailable(entry.tab)) return;
    const label = words(entry.label);
    const place = [...label, ...words(settingsTabLabel(entry.tab)), ...words(entry.section ?? "")];
    const all = [...place, ...words(entry.terms ?? "")];
    if (!starts(all)) return;
    hits.push({ entry, rank: starts(label) ? 0 : starts(place) ? 1 : 2, at });
  });
  return hits.sort((a, b) => a.rank - b.rank || a.at - b.at).map((h) => h.entry);
}

/** Where a result lives, the way the rest of the app writes a place: "Appearance ▸ Text". */
export function settingPlace(entry: SettingEntry): string {
  return [settingsTabLabel(entry.tab), entry.section].filter(Boolean).join(" ▸ ");
}

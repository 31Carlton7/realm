import { AGENT_META, type AgentKind } from "@realm/contracts";
import { Icon, type IconName } from "@realm/ui";

/* The onboarding mockup's glyph names, drawn by `Icon` as every other glyph in the app is. */
const ICON_NAMES = {
  Home09: "home-09", Cpu: "cpu", Cube: "cube", Sun03: "sun", SmartPhone01: "simulator", Tick02: "tick2",
  BubbleChat: "chat", Folder01: "folder", Brain02: "brain02", ArrowDown01: "chevronDown", ArrowLeft01: "chevronLeft",
  ArrowRight01: "chevronRight", ArrowUpRight01: "external", ArrowUp02: "arrowUp", Add01: "add", Book02: "book-02",
  Plug01: "plug-01", Clock01: "clock", GitCompare: "diff", Gift: "gift", User: "user", LayoutLeft: "panelLeft",
  Search01: "search", PencilEdit02: "edit", Download01: "settingsImport", Laptop: "laptop", Copy01: "copy",
  SecurityCheck: "shieldCheck", Alert02: "alert", Claude: "claudeStroke", ChatGpt: "chatGpt", GoogleGemini: "geminiStroke",
} satisfies Record<string, IconName>;

export function OnboardingGlyph({ name, size = 16, className = "" }: { name: keyof typeof ICON_NAMES; size?: number; className?: string }) {
  return <Icon name={ICON_NAMES[name]} size={size} className={`hi ${className}`} />;
}

export function OnboardingAgentMark({ kind, size = 16 }: { kind: AgentKind; size?: number }) {
  if (kind === "claude") return <OnboardingGlyph name="Claude" size={size} className="claude" />;
  if (kind === "codex") return <OnboardingGlyph name="ChatGpt" size={size} className="codex" />;
  if (kind === "acp:cursor") return <span className="hi cursor-mark" style={{ width: size, height: size }} aria-hidden="true" />;
  if (kind === "acp:gemini") return <OnboardingGlyph name="GoogleGemini" size={size} className="gemini" />;
  return <Icon className="hi" name={AGENT_META[kind].icon} size={size} colored />;
}

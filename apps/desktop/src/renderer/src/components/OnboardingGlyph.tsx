import { AGENT_META, type AgentKind } from "@realm/contracts";
import { Icon } from "@realm/ui";
import glyphs from "../assets/onboarding/glyphs.svg?no-inline";

export function OnboardingGlyph({ name, size = 16, className = "" }: { name: string; size?: number; className?: string }) {
  return <svg className={`hi ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <use href={`${glyphs}#${name}`} />
  </svg>;
}

export function OnboardingAgentMark({ kind, size = 16 }: { kind: AgentKind; size?: number }) {
  if (kind === "claude") return <OnboardingGlyph name="Claude" size={size} className="claude" />;
  if (kind === "codex") return <OnboardingGlyph name="ChatGpt" size={size} className="codex" />;
  if (kind === "acp:cursor") return <span className="hi cursor-mark" style={{ width: size, height: size }} aria-hidden="true" />;
  if (kind === "acp:gemini" || kind === "acp:antigravity") return <OnboardingGlyph name="GoogleGemini" size={size} className="gemini" />;
  return <Icon className="hi" name={AGENT_META[kind].icon} size={size} colored />;
}

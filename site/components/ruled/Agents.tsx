import type { CSSProperties } from "react"

import s from "./ruled.module.css"

/**
 * The agents, by their own marks and wordmarks (public/landing/agents, from @lobehub/icons-static-svg):
 * `word` is the wordmark's width at a height of 24, and `colour` says the mark has colours of its own. The
 * other marks are black or white wherever their makers draw them, so they only darken.
 */
const AGENTS = [
  { id: "claude", name: "Claude Code", word: 97, colour: true },
  { id: "codex", name: "Codex", word: 91, colour: true },
  { id: "cursor", name: "Cursor", word: 123, colour: false },
  { id: "gemini", name: "Gemini", word: 98, colour: true },
  { id: "opencode", name: "OpenCode", word: 138, colour: false },
  { id: "antigravity", name: "Google Antigravity", word: 174, colour: true },
  { id: "copilot", name: "GitHub Copilot", word: 154, colour: false },
  { id: "grok", name: "Grok", word: 63, colour: false },
  { id: "qwen", name: "Qwen Code", word: 85, colour: true },
]

const MARKS = "/landing/agents/marks.svg"

export function Agents() {
  return (
    <section className={s.agents} aria-labelledby="agents-title">
      <h2 id="agents-title">Runs the coding agents you already use</h2>
      <ul>
        {AGENTS.map(({ id, name, word, colour }) => (
          <li key={id} role="img" aria-label={name}>
            <span className={s.agentMark}>
              <svg viewBox="0 0 24 24" aria-hidden>
                <use href={`${MARKS}#${id}-mark`} />
              </svg>
              {colour ? <img src={`/landing/agents/${id}.svg`} width={24} height={24} alt="" loading="lazy" decoding="async" draggable={false} /> : null}
            </span>
            <svg className={s.agentWord} viewBox={`0 0 ${word} 24`} style={{ "--word": word } as CSSProperties} aria-hidden>
              <use href={`${MARKS}#${id}-word`} />
            </svg>
          </li>
        ))}
      </ul>
    </section>
  )
}

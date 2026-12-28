import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { NO_AGENT_ATTR } from "@realm/contracts";

/**
 * Which of Realm's own surfaces an agent may never act in.
 *
 * `app_act` can press any button in this window, and some of them grant things: the permission card
 * answers one request, the bypass confirmation escalates the session to a mode where nothing is
 * asked again, the plan approval takes a session out of Plan, and a question card answers for the
 * user. An agent able to press any of them could approve the work it is blocked on. `app-drive.ts`
 * refuses anything inside an element carrying `data-no-agent`, and this is the list of what carries
 * it — written down here so that removing one is a visible act rather than a silent regression in a
 * file about layout.
 *
 * Read as TEXT rather than rendered, deliberately. These components need a session, a store and a
 * permission in flight to render at all, and a test that had to build those would be a test about
 * scaffolding. What is being asserted is one attribute's presence in one file, which is exactly what
 * a reader of that file would check.
 *
 * It is a floor, not a ceiling: a new granting surface must be added to both the component and this
 * list. The failure it prevents is the one where nobody remembers there was a list.
 */

function repoFile(rel: string): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) { const p = join(dir, rel); if (existsSync(p)) return p; dir = dirname(dir); }
  throw new Error(`cannot locate ${rel} from ${process.cwd()}`);
}

const SURFACES = [
  {
    what: "the permission card",
    file: "apps/desktop/src/renderer/src/panes/session/PermissionCard.tsx",
    on: 'className="permission-card"',
  },
  {
    what: "the bypassPermissions confirmation",
    file: "apps/desktop/src/renderer/src/panes/session/Composer.tsx",
    on: "bypass-confirm",
  },
  {
    what: "a question put to the user",
    file: "apps/desktop/src/renderer/src/panes/session/QuestionCard.tsx",
    on: 'className="question-card"',
  },
  {
    what: "the plan approval",
    file: "apps/desktop/src/renderer/src/panes/session/PlanCard.tsx",
    on: 'className="plan-decision"',
  },
  /* A question's model field opens a chooser PORTALLED out of the card, so the card's own attribute
     does not reach it: picking a model there is answering for the user, and the chooser carries the
     claim itself whenever a question opens it (`noAgent`). */
  {
    what: "the model chooser a question opens",
    file: "apps/desktop/src/renderer/src/panes/agents-tab/ModelChooser.tsx",
    on: 'className="menu subagents-chooser"',
  },
  {
    what: "a home row's Allow and Deny",
    file: "apps/desktop/src/renderer/src/components/home/HomeGroups.tsx",
    on: 'className="home-row-allow"',
  },
  {
    what: "a question, after the fact",
    file: "apps/desktop/src/renderer/src/panes/session/QuestionCard.tsx",
    on: 'className="question-answered"',
  },
  /* The three that start paid work in the user's name: an agent pressing them could hand work to
     other models nobody asked for. Opening the Agents tab with a plan is the first step of that, so
     its two doors are guarded as well as the send that completes it. */
  {
    what: "the Agents tab's Build with composer",
    file: "apps/desktop/src/renderer/src/panes/agents-tab/AgentsTab.tsx",
    on: 'className="subagents-compose"',
  },
  {
    what: "a plan's Implement with…",
    file: "apps/desktop/src/renderer/src/panes/session/PlanCard.tsx",
    on: "plan-implement-with",
  },
  {
    what: "an answer's Implement with…",
    file: "apps/desktop/src/renderer/src/panes/session/MessageActions.tsx",
    on: "msg-implement-with",
  },
  /* A view an MCP server drew asking, through Realm, to run one of its tools, to put words in the
     prompter, or to open a page. The user's click is the whole gate, so an agent able to press it
     would be the agent running the vendor's tool for itself. */
  {
    what: "a view's request, held for the user",
    file: "apps/desktop/src/renderer/src/panes/app-view/ViewRequestCard.tsx",
    on: 'className="app-view-request"',
  },
  /* How a profile's sign-ins are unlocked. An agent able to press "Without asking" would be choosing
     to fill passwords with nobody there; main also asks macOS before any weakening, so this is the
     first of two guards, not the only one. The confirm sheet is portalled, so it carries its own. */
  /* The Undo on a line saying the Lead changed a teammate's access. It is the person's word on what an
     agent did with their access, so an agent pressing it, either way, would be the agent deciding. */
  {
    what: "a teammate access line's Undo",
    file: "apps/desktop/src/renderer/src/panes/session/AccessLine.tsx",
    on: 'className="msg-handoff-link"',
  },
  {
    what: "the sign-in unlock setting",
    file: "apps/desktop/src/renderer/src/panes/settings/SignInsTab.tsx",
    on: 'className="sp-row sp-set unlock-policy"',
  },
  {
    what: "the Without asking confirmation",
    file: "apps/desktop/src/renderer/src/panes/settings/SignInsTab.tsx",
    on: 'className="form unlock-confirm"',
  },
  /* What widens an agent's reach or the mode it runs in: an agent pressing one would be raising its
     own access, or every session's after it. */
  {
    what: "the default permission every new session starts in",
    file: "apps/desktop/src/renderer/src/panes/settings/GeneralTab.tsx",
    on: 'aria-label="Default permission mode"',
  },
  {
    what: "the Full access default's confirmation",
    file: "apps/desktop/src/renderer/src/panes/settings/GeneralTab.tsx",
    on: 'className="chip-base composer-chip bypass-confirm"',
  },
  {
    what: "a space's sandbox posture",
    file: "apps/desktop/src/renderer/src/components/settings/SandboxPanel.tsx",
    on: 'aria-label="Sandbox posture"',
  },
  {
    what: "a space's sandbox network switch",
    file: "apps/desktop/src/renderer/src/components/settings/SandboxPanel.tsx",
    on: 'className="sf-card group space-sandbox-more"',
  },
  {
    what: "a space's return to the default sandbox",
    file: "apps/desktop/src/renderer/src/components/settings/SandboxPanel.tsx",
    on: '>Use the default instead<',
  },
  {
    what: "a space's built-in toolsets",
    file: "apps/desktop/src/renderer/src/panes/connections/BuiltInTools.tsx",
    on: 'aria-label={`${name} in this space`}',
  },
  {
    what: "the agent CLI login approval",
    file: "apps/desktop/src/renderer/src/panes/connections/BuiltInTools.tsx",
    on: 'aria-label="Approve agent CLI logins in this space"',
  },
  {
    what: "a server's switch in a space",
    file: "apps/desktop/src/renderer/src/components/sidebar/McpSection.tsx",
    on: 'aria-label={`${server.name} in this space`}',
  },
  {
    what: "a server's tool allowlist",
    file: "apps/desktop/src/renderer/src/components/sidebar/McpSection.tsx",
    on: 'className="mcp-tool-list"',
  },
  {
    what: "a space's control of this Mac",
    file: "apps/desktop/src/renderer/src/panes/settings/ComputerUseTab.tsx",
    on: 'control this Mac`}',
  },
  {
    what: "servers imported from other tools",
    file: "apps/desktop/src/renderer/src/panes/connections/ImportServersSheet.tsx",
    on: 'disabled={busy || checked.size === 0} onClick={add}',
  },
  {
    what: "a server or skill moved to every space of the profile",
    file: "apps/desktop/src/renderer/src/components/scoped/ScopeGroups.tsx",
    on: '"Move to profile"',
  },
  {
    what: "Create and Save of a scheduled task",
    file: "apps/desktop/src/renderer/src/panes/schedules/ScheduleModal.tsx",
    on: '{editing ? "Save" : "Create"}',
  },
];

describe("surfaces no agent may act in", () => {
  it.each(SURFACES)("$what carries the attribute", ({ file, on }) => {
    const src = readFileSync(repoFile(file), "utf8");
    // The attribute and the element it guards on the same element, not merely both in the file: a
    // `data-no-agent` that drifted onto a sibling guards nothing.
    const element = src.split("\n").find((line) => line.includes(on) && line.includes("<"));
    expect(element, `no element in ${file} matching ${on}`).toBeDefined();
    expect(element).toContain(NO_AGENT_ATTR);
  });

  it("lets a menu row be one, and the prompter's Select in Realm is — it starts a pick only the person makes", () => {
    // A row is a MenuItem rather than an element, so its attribute is asked for by name and drawn by
    // the menu. THE MUTANT is either half going: the row stops asking, or the menu stops drawing it.
    const menu = readFileSync(repoFile("apps/desktop/src/renderer/src/components/Menu.tsx"), "utf8");
    expect(menu).toContain(`${NO_AGENT_ATTR}={noAgentOf(it)}`);
    expect(menu).toContain("it.noAgent ?? (it.danger ?");
    const row = readFileSync(repoFile("apps/desktop/src/renderer/src/panes/session/Composer.tsx"), "utf8")
      .split("\n").find((line) => line.includes('label: "Select in Realm"'));
    expect(row).toContain('noAgent: "element picker"');
  });

  it("keeps the prompter's permission rungs from agents — on a teammate's chat a rung sets the teammate and its tasks", () => {
    const row = readFileSync(repoFile("apps/desktop/src/renderer/src/panes/session/Composer.tsx"), "utf8")
      .split("\n").find((line) => line.includes("checked: current === m.id"));
    expect(row).toContain('noAgent: "permission mode"');
  });

  it("leaves a server's sign-in routes open to agents, who are meant to finish sign-ins", () => {
    // No MCP tool signs a server in, so the sheet is the only way an agent finishes one.
    const element = readFileSync(repoFile("apps/desktop/src/renderer/src/components/sidebar/McpSignInSheet.tsx"), "utf8")
      .split("\n").find((line) => line.includes('className="form signin-routes"') && line.includes("<"));
    expect(element).toBeDefined();
    expect(element).not.toContain(NO_AGENT_ATTR);
  });

  it("names the attribute main actually looks for", () => {
    // THE MUTANT: change the constant. Every component would keep its now-meaningless attribute and
    // every one of these surfaces would silently become clickable.
    expect(NO_AGENT_ATTR).toBe("data-no-agent");
  });
});

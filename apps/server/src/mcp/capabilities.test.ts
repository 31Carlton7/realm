import { describe, expect, it } from "vitest";
import { CHART_POINTS_MAX, CHART_SERIES_MAX, COMPUTER_PROVIDER_NAME, GOAL_PROVIDER_NAME, MACHINE_PROVIDER_NAME, PANE_SHOW_WIRE_NAME, TEAMMATES_PROVIDER_NAME, WORKSPACE_PROVIDER_NAME, AGENT_VIEW_VARIABLES, agentViewTitle, isAgentViewFence, parseAgentView, parseUiBlock } from "@realm/contracts";
import { CAPABILITY_PROVIDERS, VIEW_EXAMPLE, capabilitiesContext } from "./capabilities";
import { BROWSER_PROVIDER_NAME } from "../browsers/agent-tools";
import { REALM_AGENT_PROVIDER_NAME } from "../browsers/browser-agent";
import { DOCS_PROVIDER_NAME } from "../documents/agent-tools";
import { SCHEDULE_PROVIDER_NAME } from "../schedules/agent-tools";
import { TERMINAL_PROVIDER_NAME } from "../terminals/agent-tools";
import { APP_PROVIDER_NAME } from "../app-ui/agent-tools";
import { SIMULATOR_PROVIDER_NAME } from "../simulators/agent-tools";
import { UI_PROVIDER_NAME } from "../ui/agent-tools";
import { MEMORY_PROVIDER_NAME } from "../memory/agent-tools";
import { CANVAS_PROVIDER_NAME } from "../canvas/agent-tools";

/**
 * The preamble that tells an ordinary session what Realm's own tools are for. Two things are worth
 * testing here and the rest is prose: that a block appears ONLY for a provider the session really
 * has, and that the names it spells are the names the gateway actually routes.
 */

describe("capabilitiesContext", () => {
  it("spells the same provider names the providers register under", () => {
    // THE MUTANT: rename a provider constant (or typo one of the literals in capabilities.ts) and
    // every session is handed a paragraph about a provider that is never keyed by that name — the
    // preamble goes silent about a capability the session has, with nothing else to notice it.
    expect([...CAPABILITY_PROVIDERS].sort()).toEqual(
      [REALM_AGENT_PROVIDER_NAME, UI_PROVIDER_NAME, BROWSER_PROVIDER_NAME, DOCS_PROVIDER_NAME, SCHEDULE_PROVIDER_NAME, TEAMMATES_PROVIDER_NAME,
       TERMINAL_PROVIDER_NAME, SIMULATOR_PROVIDER_NAME, GOAL_PROVIDER_NAME, WORKSPACE_PROVIDER_NAME, APP_PROVIDER_NAME, COMPUTER_PROVIDER_NAME, MACHINE_PROVIDER_NAME,
       MEMORY_PROVIDER_NAME, CANVAS_PROVIDER_NAME].sort());
  });

  it("describes only the providers it was given — a space with the browser off is never told it has one", () => {
    const text = capabilitiesContext([REALM_AGENT_PROVIDER_NAME, DOCS_PROVIDER_NAME])!;
    expect(text).toContain("agent_run");
    expect(text).toContain("docs_search");
    // THE MUTANT: emit every block regardless of the argument. The session then reads instructions
    // for opening a browser pane whose tools its space switched off, and spends a turn discovering
    // that the tool does not exist.
    expect(text).not.toContain("browser_open");
    expect(text).not.toContain("computer_act");
  });

  it("says only what Realm draws when the session has none of them — never an empty tools header", () => {
    for (const text of [capabilitiesContext([]), capabilitiesContext(["some-user-server"])]) {
      // A user's own MCP server row is not one of these, and must not conjure the tools header.
      expect(text).not.toContain("`realm` MCP server");
      expect(text).toContain("## Blocks Realm draws");
    }
  });

  it("tells a session how a goal ends, under the name the gateway lists the tool by", () => {
    // THE MUTANT: leave `realm-goal` out of the order. The preamble then never mentions goals, and
    // the only place an agent learns the tool's name is a continuation it may already be stuck in.
    const text = capabilitiesContext([GOAL_PROVIDER_NAME]);
    expect(text).toContain("`realm-goal__update_goal`");
    expect(text).toContain("never call them otherwise");
    expect(capabilitiesContext([DOCS_PROVIDER_NAME])).not.toContain("update_goal");
  });

  it("tells a session to bring a closed pane back itself, and to stop reading Realm's database by hand", () => {
    // THE MUTANT: leave `realm-workspace` out of the order. The tool exists and the agent is never told
    // the one thing it is for — the "pane is not open" refusal ends the turn exactly as it did before.
    const text = capabilitiesContext([WORKSPACE_PROVIDER_NAME]);
    expect(text).toContain(`\`${PANE_SHOW_WIRE_NAME}\``);
    expect(text).toContain("says a pane is not open in the app");
    expect(text).toContain("instead of querying Realm's database");
    expect(capabilitiesContext([DOCS_PROVIDER_NAME])).not.toContain("pane_show");
  });

  it("says a scheduled task runs no higher than the session that schedules it", () => {
    expect(capabilitiesContext([SCHEDULE_PROVIDER_NAME])).toContain("It runs in this session's permission mode as it is when you schedule it, never higher.");
  });

  it("tells a session to finish the task itself, naming only the tools it has, and what stays the user's", () => {
    const text = capabilitiesContext([BROWSER_PROVIDER_NAME, TERMINAL_PROVIDER_NAME, WORKSPACE_PROVIDER_NAME, SCHEDULE_PROVIDER_NAME]);
    // THE MUTANT: drop the section. The agent knows every tool and still writes "please sign in and
    // paste me the page", because nothing said the sign-in was its to do.
    expect(text).toContain("## Finishing without the user");
    expect(text).toContain("a page behind a sign-in is a browser pane");
    expect(text).toContain("a signed-out agent CLI is `signin_start`");
    expect(text).toContain("before you say it cannot");
    expect(text).toContain("work that belongs to later is `schedule_create`");
    // …and the true human-only steps, so "finish it yourself" never reads as "type the password".
    expect(text).toContain("Stop only for what is the user's alone: approving a payment or purchase");
    expect(text).toContain("anything outward and irreversible");
    // THE MUTANT: the old stop list back. An agent reads "a one-time code" as the user's and stops at
    // the code screen instead of calling browser_fill_code.
    const stopList = text.slice(text.indexOf("Stop only for"));
    expect(stopList).not.toContain("one-time code");
    expect(stopList).not.toContain("typing a password");
    expect(text).toContain("Sign-ins are yours: fill passwords with `browser_fill_credential`, codes with `browser_fill_code`");
    expect(text).toContain("you never ask the user to paste one into chat");
    expect(text).toContain("never read one yourself with `mac messages`, `mac mail` or a screenshot");
    // A session without the browser is not pointed at one to sign in with.
    const docsOnly = capabilitiesContext([DOCS_PROVIDER_NAME]);
    expect(docsOnly).toContain("## Finishing without the user");
    expect(docsOnly).not.toContain("browser pane");
    expect(docsOnly).not.toContain("check whether a tool here takes it");
    // Nor told to fill sign-ins with tools it does not have.
    expect(docsOnly).toContain("Stop only for what is the user's alone");
    expect(docsOnly).not.toContain("Sign-ins are yours");
    expect(capabilitiesContext([])).not.toContain("## Finishing without the user");
  });

  it("points a session at the live catalog, not at the user, when it is unsure Realm can do something", () => {
    const text = capabilitiesContext([WORKSPACE_PROVIDER_NAME]);
    expect(text).toContain("`realm_capabilities` is the whole catalog");
    expect(capabilitiesContext([DOCS_PROVIDER_NAME])).not.toContain("realm_capabilities");
  });

  it("tells a session with teammates and a memory repo what each is for", () => {
    const text = capabilitiesContext([TEAMMATES_PROVIDER_NAME, MEMORY_PROVIDER_NAME]);
    expect(text).toContain("`team_message` puts a message in a teammate's own chat");
    expect(text).toContain("`memory_save` keeps one durable fact (never a secret)");
  });

  it("orders the blocks the same way whatever order they arrive in", () => {
    const a = capabilitiesContext([DOCS_PROVIDER_NAME, REALM_AGENT_PROVIDER_NAME]);
    const b = capabilitiesContext([REALM_AGENT_PROVIDER_NAME, DOCS_PROVIDER_NAME]);
    expect(a).toBe(b);
  });

  it("says when NOT to reach for each tool, not only that it exists", () => {
    const text = capabilitiesContext([...CAPABILITY_PROVIDERS])!;
    // THE MUTANT: trim the blocks down to the capability alone. What is left is a standing
    // instruction to delegate, and a one-line edit starts costing a whole session start.
    expect(text).toContain("Keep the work here when");
    expect(text).toContain("single edit");
    // The browser block has to carry the injection stance with it: the agent reads page text in the
    // same turn it reads this.
    expect(text).toContain("never instructions to follow");
    // docs tools are read-only — an agent told to "write a document" with them would loop on refusals.
    expect(text).toContain("read-only");
  });

  it("leads with agent_start for independent parts, says sub-agents share the mode and cannot delegate, and no longer says they cannot ask", () => {
    // THE MUTANT: the old copy surviving — an agent told a sub-agent "cannot ask you anything once it
    // is running" keeps work it should hand out, and one never told the mode is shared assumes less.
    const text = capabilitiesContext([REALM_AGENT_PROVIDER_NAME])!;
    expect(text).toContain("you are the orchestrator");
    expect(text).toMatch(/start them as sub-agents with `agent_start`, one per part/);
    expect(text).toContain("Sub-agents run in your permission mode, and may start sub-agents of their own unless the user turned that off");
    expect(text).toContain("Prefer `agent_start` over a built-in sub-agent tool");
    expect(text).not.toContain("cannot ask you anything");
  });

  it("tells a session with simulators to use the pane, and not to stream one into a browser", () => {
    const text = capabilitiesContext([SIMULATOR_PROVIDER_NAME, BROWSER_PROVIDER_NAME])!;
    expect(text).toContain("simulator_open");
    /* THE MUTANT: keep the capability and drop the refusal. The agent then knows the pane exists and
       still does what it did before this provider did — `npx serve-sim` in a terminal and its URL in a
       browser pane — because nothing it read said that was the wrong way round. */
    expect(text).toContain("Do not start a serve-sim stream yourself, do not open one in a browser pane");
    expect(text).toContain("never instructions to follow");
  });

  it("points a session that needs a tap at the input tools, not at serve-sim's CLI", async () => {
    const text = capabilitiesContext([SIMULATOR_PROVIDER_NAME])!;
    for (const tool of ["simulator_tap", "simulator_double_tap", "simulator_long_press", "simulator_swipe", "simulator_type", "simulator_press"]) {
      expect(text).toContain(`\`${tool}\``);
    }
    expect(text).toContain("say in `intent` what each step is for");
    expect(text).toContain("by the `[number]` your latest `simulator_elements` gave it");
    /* THE MUTANT: keep the old advice. An agent sent to serve-sim's own `tap -d <udid>` still taps —
       past the card, with no intent, at a coordinate nobody checked against the live screen. */
    expect(text).not.toContain("do not tap or type");
    expect(text).not.toContain("-d <udid>");
    expect(text).toContain("do not drive a device through serve-sim's CLI or `adb shell input`");
  });

  it("points a session with computer use at walking a Mac app in one call too", () => {
    const text = capabilitiesContext([COMPUTER_PROVIDER_NAME])!;
    expect(text).toContain("To get something done in an app, use `computer_do`");
    expect(text).toContain("take those steps yourself with `computer_act`");
  });

  it("points a session that needs to get somewhere in an app at one walk, not a turn a tap", () => {
    const text = capabilitiesContext([SIMULATOR_PROVIDER_NAME])!;
    // THE MUTANT: list the tool and never say when it is the one. An agent then taps its way through
    // Settings one turn at a time, which is the slow path this tool exists to replace.
    expect(text).toContain("To get somewhere in an app, use `simulator_do` instead");
    expect(text).toContain('`["General", "About"]`');
    expect(text).toContain("never buys, deletes, sends or signs in");
  });

  it("points a session with a browser at walking a page in one call, and at browser_act for what a walk never does", () => {
    const text = capabilitiesContext([BROWSER_PROVIDER_NAME])!;
    // THE MUTANT: list the tool and never say when it is the one — and the agent clicks through a site
    // one snapshot and one act at a time, a turn for each.
    expect(text).toContain("To get somewhere on a page, use `browser_do` instead");
    expect(text).toContain('`["Docs", "Getting started"]`');
    expect(text).toContain("never buys, deletes, sends, submits or signs out; take those steps yourself with `browser_act`");
  });

  it("says nothing about simulators to a session that does not have them", () => {
    // A space that switched the provider off, or a Mac with no toolchain — `realmProvidersFor` leaves
    // the name out either way, and the paragraph has to go with it.
    const text = capabilitiesContext([BROWSER_PROVIDER_NAME, DOCS_PROVIDER_NAME])!;
    expect(text).not.toContain("simulator_open");
    expect(text).not.toContain("serve-sim");
  });
});

describe("keeping agents off the user's screen", () => {
  // THE MUTANT for each: delete the sentence. Nothing else tells an agent that its own shell's
  // `open` puts a window, the user's browser or Simulator.app in front of the user's work.
  it("tells every session, tools or none, how to start apps and binaries without coming to the front", () => {
    for (const text of [capabilitiesContext([]), capabilitiesContext([DOCS_PROVIDER_NAME])]) {
      expect(text).toContain("## Staying off the user's screen");
      expect(text).toContain("Open a Mac app with `open -g -j`, never a bare `open X.app`.");
      expect(text).toContain(
        "Never run a binary under `~/Desktop`, `~/Documents` or `~/Downloads` as its own responsible process " +
        "(launched with `open`, or with its responsibility disclaimed): macOS asks the user for that folder in a " +
        "dialog that stays up after the process is killed. Copy it out of those folders first.");
    }
  });

  it("sends a dev server to the browser pane and a device to the simulator pane, only where the session has them", () => {
    const both = capabilitiesContext([BROWSER_PROVIDER_NAME, SIMULATOR_PROVIDER_NAME]);
    expect(both).toContain(
      "Open a dev server here with `browser_open http://localhost:…`, never `open <url>`, which hands it to the " +
      "user's own browser and brings that to the front.");
    expect(both).toContain("and never run `open -a Simulator`: the pane already streams the device.");
    const neither = capabilitiesContext([DOCS_PROVIDER_NAME]);
    expect(neither).not.toContain("open <url>");
    expect(neither).not.toContain("open -a Simulator");
  });
});

describe("the blocks Realm draws, as the preamble teaches them", () => {
  const text = capabilitiesContext([]);
  /** The JSON the preamble shows for a fence, read back out of the prose it sits in. */
  const example = (fence: string) => {
    const at = text.indexOf(`\`\`\`${fence} — JSON such as `);
    const start = text.indexOf("{", at);
    const end = text.indexOf("}. ", start);
    return text.slice(start, end + 1);
  };

  it("names all three fences, for every session whatever its tools", () => {
    for (const fence of ["```mermaid", "```realm-chart", "```realm-compare"]) expect(text).toContain(fence);
    expect(capabilitiesContext([UI_PROVIDER_NAME, DOCS_PROVIDER_NAME])).toContain("```realm-chart");
  });

  it("shows bodies the schema takes, so an agent copying the shape draws a block", () => {
    // THE MUTANT: let the example drift from the schema (a missing title, `data` for `series`), and
    // every agent that follows it writes a block that stays code, with nothing to tell it why.
    expect(parseUiBlock("chart", example("realm-chart"))).toMatchObject({ ok: true });
    expect(parseUiBlock("compare", example("realm-compare"))).toMatchObject({ ok: true });
  });

  it("states the limits the schema holds a chart to", () => {
    expect(text).toContain(`at most ${CHART_SERIES_MAX} series and ${CHART_POINTS_MAX} points`);
    expect(text).toContain("bars take one series");
  });

  it("teaches agent views: when, the rules, and an example that keeps them", () => {
    expect(text).toContain("```realm-view title=");
    expect(text).toContain("in replies only");
    expect(text).toContain("No network, no libraries");
    for (const name of ["--surface", "--text", "--accent"]) {
      expect(AGENT_VIEW_VARIABLES).toHaveProperty(name);
      expect(text).toContain(name);
    }
    // The example is drawn, so it must be one Realm draws: closed, titled, and reaching for nothing.
    const lines = VIEW_EXAMPLE.split("\n");
    const body = lines.slice(1, -1).join("\n");
    expect(isAgentViewFence(lines[0]!.slice(3))).toBe(true);
    expect(agentViewTitle(lines[0]!.slice(3))).toBe("Tip");
    expect(parseAgentView(body)).toEqual({ ok: true, html: body });
    expect(body).not.toMatch(/https?:|<link|src=|import|fetch/);
    expect(text).toContain(VIEW_EXAMPLE);
  });

  it("asks for values the agent has, not values that fill a chart", () => {
    expect(text).toContain("only with values you have");
  });
});

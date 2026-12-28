import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PermissionCard, askedCommand } from "./PermissionCard";
import { toolSummary } from "./tool-summary";
import { Transcript } from "./Transcript";
import { FOLD_MS, HOLD_MS, LATE_MS } from "./leaving-requests";
import type { SessionStatus } from "@realm/contracts";
import type { PendingPermission, Transcript as TranscriptModel } from "./transcript-model";

/** Every time a scroller's edge blur is told which ends are open, so a test can see one switch on. */
const blurSets = vi.hoisted(() => [] as { el: HTMLElement; start: boolean; end: boolean }[]);
vi.mock("../../components/edge-blur", async (load) => {
  const real = await load<typeof import("../../components/edge-blur")>();
  return { ...real, attachEdgeBlur: (el: HTMLElement) => {
    const blur = real.attachEdgeBlur(el);
    return { ...blur, set: (start: boolean, end: boolean) => { blurSets.push({ el, start, end }); blur.set(start, end); } };
  } };
});

/**
 * The card's option list, and the one tool whose "always" is not the session's.
 *
 * Everything else about this card — keyboard, ordering, the drawn input — is covered from the pane
 * in `session-pane.test.tsx`. What must die here is the computer-use card promising a scope it does
 * not grant, in either direction.
 */
function card(over: Partial<PendingPermission> = {}) {
  const decided: string[] = [];
  const permission: PendingPermission = {
    requestId: "r1", toolName: "Bash", input: { command: "ls" }, title: "Run ls?", ...over,
  };
  render(<PermissionCard permission={permission} onDecide={(d) => decided.push(d)} />);
  const root = screen.getByText(permission.title).closest(".permission-card") ?? document.body;
  const options = within(root as HTMLElement).getAllByRole("button").filter((b) => b.classList.contains("permission-option"));
  return { decided, options, root: root as HTMLElement };
}

const labels = (options: HTMLElement[]): (string | null)[] => options.map((o) => o.getAttribute("aria-label"));

/** session.css's flat rules for a request's row, with motion on: comments, @media and @keyframes left out. */
const ROW_RULES = [...readFileSync(join(__dirname, "../../styles/session.css"), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/@[^{;]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "")
  .matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter((m) => m[1]!.includes(".pending-request"))
  .map((m) => ({ selector: m[1]!.trim(), body: m[2]! }));
/** What the stylesheet gives a property on an element: the last matching rule's (each later rule here is
 *  also the more specific), or undefined. jsdom lays nothing out, so this is the fade the card is given. */
function drawn(el: Element, prop: string): string | undefined {
  let value: string | undefined;
  for (const rule of ROW_RULES) {
    if (!el.matches(rule.selector)) continue;
    for (const decl of rule.body.split(";")) {
      const at = decl.indexOf(":");
      if (decl.slice(0, at).trim() === prop) value = decl.slice(at + 1).trim();
    }
  }
  return value;
}

describe("PermissionCard options", () => {
  it("says Allow always for an ordinary tool, whose always is the session", () => {
    expect(labels(card().options)).toEqual(["Allow", "Allow always", "Deny"]);
  });

  it("names the scope on a computer-use card, whose always outlives the session", () => {
    // The grant is written to the space's allowed-apps list. "Allow always" next to "Allow" reads as
    // "for now", and a user answering about an application on their own Mac is owed the real scope.
    expect(labels(card({ toolName: "computer_act", title: "Click in TextEdit" }).options))
      .toEqual(["Allow", "Always allow in this space", "Deny"]);
  });

  it("says a password fill's always is for this site, and only where it is kept", () => {
    expect(labels(card({ toolName: "browser_fill_credential", title: "Fill", input: { origin: "https://example.com", page: "https://example.com" } }).options))
      .toEqual(["Allow", "Always allow on this site", "Deny"]);
    cleanup();
    expect(labels(card({ toolName: "browser_fill_credential", title: "Fill", input: { origin: "https://example.com", always: false } }).options))
      .toEqual(["Allow", "Allow always", "Deny"]);
  });

  it("names the provider on a fill another site sent the pane to, where the always is kept", () => {
    const handoff = { origin: "https://example.edu", page: "https://login.microsoftonline.com", sentFrom: "https://example.edu" };
    expect(labels(card({ toolName: "browser_fill_credential", title: "Use", input: handoff }).options))
      .toEqual(["Allow", "Always allow on login.microsoftonline.com", "Deny"]);
  });

  it("relabels only that option, and changes no decision", () => {
    // The same three answers reach the server. A fourth decision would have to be understood by
    // every adapter that can receive one, and this is not one.
    const { options, decided } = card({ toolName: "computer_act", title: "Click in TextEdit" });
    expect(options.map((o) => o.getAttribute("data-decision"))).toEqual(["allow", "allow_always", "deny"]);
    for (const option of options) fireEvent.click(option);
    expect(decided).toEqual(["allow", "allow_always", "deny"]);
  });

  it("leaves the numbering and shortcuts alone, so the row order is unchanged", () => {
    const { options } = card({ toolName: "computer_act", title: "Click in TextEdit" });
    expect(options.map((o) => o.querySelector(".permission-num")!.textContent)).toEqual(["1", "2", "3"]);
    expect(options.map((o) => o.querySelector(".permission-option-kbd")!.textContent)).toEqual(["↵", "⇧↵", "⌘⌫"]);
  });

  it("offers no always on a security-code fill, by click, digit or chord", () => {
    const { options, decided, root } = card({ toolName: "browser_fill_code", title: "Fill the security code" });
    expect(labels(options)).toEqual(["Allow", "Deny"]);
    fireEvent.keyDown(root, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(root, { key: "2" });
    fireEvent.keyDown(root, { key: "3" });
    expect(decided).toEqual(["allow", "deny"]);
  });

  it("does not relabel a tool that merely looks like one", () => {
    expect(labels(card({ toolName: "computer_snapshot" }).options)).toEqual(["Allow", "Allow always", "Deny"]);
  });
});

describe("a password fill while agent sign-ins are off", () => {
  const offer = { toolName: "browser_fill_credential", title: "Fill", input: { origin: "https://example.com", page: "https://example.com", offersSignins: true } };
  const saved = window.realm;
  afterEach(() => { (window as unknown as { realm: unknown }).realm = saved; });
  /** Settings' own IPC to main's switch, stood in. */
  function bridge(answer: () => Promise<unknown>) {
    const sets: boolean[] = [];
    const codes: boolean[] = [];
    (window as unknown as { realm: unknown }).realm = { ...saved, credentials: {
      setSignins: async (on: boolean) => { sets.push(on); return answer(); },
      setCodes: async (on: boolean) => { codes.push(on); return { enabled: on, sources: null }; },
    } };
    return { sets, codes };
  }

  it("offers Allow once, Turn on sign-ins and Deny", () => {
    expect(labels(card(offer).options)).toEqual(["Allow once", "Turn on sign-ins", "Deny"]);
  });

  it("turns sign-ins on in main first, then answers Allow once, so the fill needs no second card", async () => {
    // THE MUTANT: answering before main's switch is on, or never answering after it.
    const { sets } = bridge(async () => ({ enabled: true, fills: [] }));
    const { options, decided } = card(offer);
    fireEvent.click(options[1]!);
    expect(decided).toEqual([]);
    await waitFor(() => expect(decided).toEqual(["allow"]));
    expect(sets).toEqual([true]);
  });

  it("turns Security codes on too, as the Settings switch does", async () => {
    // THE MUTANT: the card turning on sign-ins alone, leaving the codes a sign-in's second step needs off.
    const { codes } = bridge(async () => ({ enabled: true, fills: [] }));
    const { options, decided } = card(offer);
    fireEvent.click(options[1]!);
    await waitFor(() => expect(decided).toEqual(["allow"]));
    expect(codes).toEqual([true]);
  });

  it("answers nothing when main did not turn sign-ins on, and says so", async () => {
    bridge(async () => null);
    const { options, decided, root } = card(offer);
    fireEvent.keyDown(root, { key: "Enter", shiftKey: true });
    expect(await within(root).findByRole("alert")).toHaveTextContent("Realm couldn't turn on sign-ins");
    expect(decided).toEqual([]);
    fireEvent.click(options[0]!);
    expect(decided).toEqual(["allow"]);
  });
});

describe("the invitation to turn agent sign-ins on", () => {
  it("opens Settings or goes away, and has no Allow to give", () => {
    const { options, decided } = card({ toolName: "agent_signins", title: "Let agents finish sign-ins? Opens Settings", input: { opens: "settings:signins" } });
    expect(labels(options)).toEqual(["Open Settings", "Not now"]);
    fireEvent.click(options[1]!);
    expect(decided).toEqual(["deny"]);
  });
});

describe("computer use waiting on the Accessibility grant", () => {
  it("answers Try again or Not now, and Open Settings answers nothing", () => {
    // THE MUTANT: Allow and Allow always on a request no click in Realm can grant.
    const { options, decided, root } = card({ toolName: "computer_accessibility", title: "Realm needs Accessibility to use other apps", input: {} });
    expect(labels(options)).toEqual(["Try again", "Not now"]);
    fireEvent.click(within(root).getByRole("button", { name: "Open Settings" }));
    expect(decided).toEqual([]);
    fireEvent.click(options[0]!);
    expect(decided).toEqual(["allow"]);
  });
});

describe("the simulator input card", () => {
  it("shows the step it was raised by as the agent's intent, under a title naming the device and the session", () => {
    // One card covers the rest of the session on the device, so the step that raised it is the only
    // one the user sees asked about — it has to say what the step is FOR, not where it lands.
    vi.stubGlobal("scrollTo", () => {});
    const { root } = card({
      toolName: "simulator_tap", title: "Tap, swipe and type on iPhone Air for the rest of this session",
      // The intent last: the card finds it by name, not by being the first string in the payload.
      input: { device: "iPhone Air", element: "0.3", intent: "open the Wi-Fi settings" },
    });
    expect(within(root).getByText("open the Wi-Fi settings").tagName).toBe("CODE");
    expect(within(root).getByText("simulator_tap")).toBeTruthy();
  });
});

describe("what the card says, and how many times", () => {
  const bash: PendingPermission = { requestId: "r1", toolName: "Bash", input: { command: "pnpm --filter @realm/desktop dist" }, title: "Allow Bash?" };

  it("says who is asking first, by the teammate's name when the session is a teammate's", () => {
    // The head read "Allow Bash?" and nothing else, so a card in Needs you never said whose it was.
    render(<PermissionCard permission={bash} asker={{ kind: "agent", name: "Release Captain", agent: "claude" }} onDecide={() => {}} />);
    expect(document.querySelector(".permission-from")!.textContent).toBe("Release Captain asks");
  });

  it("shows the command once and never says Waiting in words", () => {
    // It printed the command three times — the tool row, a "Bash pnpm …" line, the `$ pnpm …` well —
    // and wore a Waiting pill beside the tool row's own "Waiting for you".
    const { container } = render(<PermissionCard permission={bash} asker={{ kind: "agent", name: "Claude", agent: "claude" }} onDecide={() => {}} />);
    // The raw payload under the closed "Raw input" fold is the checking copy, not a second showing.
    const shown = container.cloneNode(true) as HTMLElement;
    shown.querySelector(".permission-details")!.remove();
    const text = shown.textContent ?? "";
    expect(text.split("pnpm --filter @realm/desktop dist").length - 1).toBe(1);
    expect(container.querySelector(".permission-tool")).toBeNull();
    expect(text).not.toMatch(/Waiting/);
  });

  it("keeps the one-line summary for a tool the card has no drawing for", () => {
    render(<PermissionCard permission={{ requestId: "r2", toolName: "mcp__x__thing", input: { q: "a" }, title: "Allow thing?" }} onDecide={() => {}} />);
    expect(document.querySelector(".permission-tool")).not.toBeNull();
  });
});

describe("a browser card beside its tool's name", () => {
  /* Each input is the shape `apps/server/src/browsers/agent-tools.ts` gates with, pane id included.
     The raw payload under the closed Input fold is the checking copy and keeps the id. */
  const PANE = "01M8F4C5A1M26Z535YNGDEJ73J";
  const site = "https://accounts.example.com";
  const cards: [string, Record<string, unknown>, string][] = [
    ["browser_open", { url: `${site}/login` }, `${site}/login`],
    ["browser_navigate", { browserId: PANE, url: `${site}/login` }, `${site}/login`],
    ["browser_act", { browserId: PANE, action: { kind: "click", ref: 11 } }, ""],
    ["browser_do", { browserId: PANE, intent: "open the sign-in form", path: ["Sign in"] }, "open the sign-in form"],
    ["browser_fill_credential", { browserId: PANE, ref: 7, origin: site, username: "alex@example.com", label: "Example", page: site }, "accounts.example.com"],
    ["browser_fill_credential", { browserId: PANE, ref: 7, origin: site, username: "alex@example.com", label: "Example", generate: true, always: false }, "accounts.example.com"],
    ["browser_fill_code", { browserId: PANE, ref: 7, origin: site, always: false }, "accounts.example.com"],
    ["browser_download", { browserId: PANE, ref: 11 }, ""],
    ["browser_dismiss_dialog", { browserId: PANE }, ""],
    ["browser_batch", { actions: [{ tool: "browser_act", arguments: { browserId: PANE, action: { kind: "click", ref: 11 } } }] }, ""],
  ];

  it("names the address, the intent or the site, never the pane's id", () => {
    for (const [toolName, input, summary] of cards) {
      const { root } = card({ toolName, input, title: `Card for ${toolName}` });
      const shown = root.cloneNode(true) as HTMLElement;
      shown.querySelector(".permission-details")!.remove();
      expect(shown.textContent, toolName).not.toContain(PANE);
      expect(root.querySelector(".permission-tool code")?.textContent ?? "", toolName).toBe(summary);
      cleanup();
    }
  });

  it("names the site once, in the title, when the title already says it", () => {
    const { root } = card({
      toolName: "browser_fill_credential", input: cards[4]![1],
      title: "Fill the saved sign-in for https://accounts.example.com (alex@example.com) into the page on accounts.example.com",
    });
    expect(root.querySelector(".permission-tool")!.textContent).toBe("browser_fill_credential");
  });

  it("keeps the summary on a card that is not the browser's, even when its title contains it", () => {
    const { root } = card({ toolName: "mcp__linear__save_issue", input: { team: "lead" }, title: "Allow mcp__linear__save_issue for the lead team?" });
    expect(root.querySelector(".permission-tool code")?.textContent).toBe("lead");
  });

  it("keeps the pane's id out of an upload's drawn card too", () => {
    const { root } = card({ toolName: "browser_upload", title: "Upload", input: { browserId: PANE, ref: 11, origin: "accounts.example.com", element: "Avatar", files: [{ name: "me.png", size: "1 KB" }] } });
    const shown = root.cloneNode(true) as HTMLElement;
    shown.querySelector(".permission-details")!.remove();
    expect(shown.textContent).not.toContain(PANE);
  });

  it("names no pane on a transcript row either, where the name arrives through the gateway", () => {
    for (const tool of ["browser_snapshot", "browser_read", "browser_screenshot", "browser_credentials", "browser_act"]) {
      expect(toolSummary(`mcp__realm__realm-browser__${tool}`, { browserId: PANE, kind: "text" }), tool).toBe("");
    }
    expect(toolSummary("mcp__realm__realm-browser__browser_navigate", { browserId: PANE, url: `${site}/next` })).toBe(`${site}/next`);
    // Another server's browser_ tool is not Realm's, and keeps the ordinary summary.
    expect(toolSummary("mcp__playwright__browser_click", { element: "Submit" })).toBe("Submit");
  });
});

describe("a simulator card beside its tool's name", () => {
  /* Each input is the shape `apps/server/src/simulators/agent-tools.ts` gates with, pane id and udid
     included. The raw payload under the closed Input fold is the checking copy and keeps them. */
  const PANE = "01M8F4C5A1M26Z535YNGDEJ73J";
  const UDID = "A1B2C3D4-0000-1111-2222-333344445555";
  const cards: [string, Record<string, unknown>, string, string][] = [
    ["simulator_open", { udid: UDID, name: "iPhone 17 Pro", runtime: "iOS 27.0" }, "Open iPhone 17 Pro (iOS 27.0) in a simulator pane", ""],
    ["simulator_open", { udid: UDID, name: "iPhone 17 Pro", runtime: "iOS 27.0" }, "Open a device", "iPhone 17 Pro"],
    ["simulator_install", { simulatorId: PANE, path: "/tmp/build/Acme.app" }, "Install Acme.app on iPhone 17 Pro", "/tmp/build/Acme.app"],
    ["simulator_launch", { simulatorId: PANE, bundleId: "com.acme.app" }, "Launch com.acme.app on iPhone 17 Pro", ""],
    ["simulator_launch", { simulatorId: PANE, bundleId: "com.acme.app" }, "Launch an app", "com.acme.app"],
    ["simulator_open_url", { simulatorId: PANE, url: "myapp://settings" }, "Open a link on iPhone 17 Pro", "myapp://settings"],
    ["simulator_tap", { intent: "open the Wi-Fi settings", device: "iPhone 17 Pro", x: 10, y: 20 }, "Tap, swipe and type on iPhone 17 Pro for the rest of this session", "open the Wi-Fi settings"],
    ["simulator_do", { intent: "find the iOS version", device: "iPhone 17 Pro", path: ["General", "About"] }, "Tap, swipe and type on iPhone 17 Pro for the rest of this session", "find the iOS version"],
  ];

  it("names the step, the app, the address or the device, never the pane's id or the udid", () => {
    for (const [toolName, input, title, summary] of cards) {
      const { root } = card({ toolName, input, title });
      const shown = root.cloneNode(true) as HTMLElement;
      shown.querySelector(".permission-details")!.remove();
      expect(shown.textContent, toolName).not.toContain(PANE);
      expect(shown.textContent, toolName).not.toContain(UDID);
      expect(root.querySelector(".permission-tool code")?.textContent ?? "", `${toolName}: ${title}`).toBe(summary);
      cleanup();
    }
  });

  it("names no id on a transcript row either, where the name arrives through the gateway", () => {
    const rows: [string, Record<string, unknown>, string][] = [
      ["simulator_open", { udid: UDID }, ""],
      ["simulator_screenshot", { simulatorId: PANE, save: true }, ""],
      ["simulator_elements", { simulatorId: PANE, offset: 0 }, ""],
      ["simulator_apps", { simulatorId: PANE }, ""],
      ["simulator_launch", { simulatorId: PANE, bundleId: "com.acme.app" }, "com.acme.app"],
      ["simulator_swipe", { simulatorId: PANE, intent: "scroll to the end", direction: "up" }, "scroll to the end"],
    ];
    for (const [tool, input, want] of rows) expect(toolSummary(`mcp__realm__realm-simulator__${tool}`, input), tool).toBe(want);
  });
});

/** The request Antigravity raised in the owner's screenshot (12-21): an ACP agent names its request by
 *  the call's title, so the tool's name, the title and the command are one string. */
const ACP_COMMAND = 'ls -la && find . -maxdepth 3 \\( -name "Cargo.toml" -o -name "*.rs" \\) -not -path "*/node_modules/*"';
const acp = (over: Partial<PendingPermission> = {}): PendingPermission =>
  ({ requestId: "7", toolName: ACP_COMMAND, input: {}, title: ACP_COMMAND, toolKind: "execute", ...over });

describe("a command an ACP agent asks to run", () => {
  it("is drawn once, as code in the preview, under a short title", () => {
    // THE MUTANTS: the title left as the command (printed twice), or the command back on the tool line.
    render(<PermissionCard permission={acp()} onDecide={() => {}} />);
    const root = document.querySelector(".permission-card") as HTMLElement;
    expect(root.querySelector(".permission-head")).toHaveTextContent("Run this command?");
    expect(root.querySelector(".permission-preview .cmd-line code")).toHaveTextContent(ACP_COMMAND);
    expect(root.querySelector(".permission-tool")).toBeNull();
    expect(within(root).getAllByText(ACP_COMMAND)).toHaveLength(1);
  });

  it("reads a title padded round the command as the command, and prints the command once", () => {
    // THE MUTANT: the title compared to the command untrimmed, so a stray space or newline the agent
    // left round either one prints the command twice.
    for (const over of [{ title: `\n  ${ACP_COMMAND}  \n` }, { title: "ls -la", input: { command: " ls -la\n" } }]) {
      cleanup();
      render(<PermissionCard permission={acp(over)} onDecide={() => {}} />);
      const root = document.querySelector(".permission-card") as HTMLElement;
      expect(root.querySelector(".permission-head")).toHaveTextContent(/^Run this command\?$/);
      expect(root.querySelector(".permission-preview .cmd-line code")).toBeInTheDocument();
      expect(root.querySelector(".permission-head")!.textContent).not.toContain("ls -la");
    }
  });

  it("reads a title that wraps the command in backticks as the command too", () => {
    // THE MUTANT: the backticks kept, so the head prints `ls -la` over the preview's ls -la.
    render(<PermissionCard permission={acp({ title: "`ls -la`", input: { command: "ls -la" } })} onDecide={() => {}} />);
    const root = document.querySelector(".permission-card") as HTMLElement;
    expect(root.querySelector(".permission-head")).toHaveTextContent(/^Run this command\?$/);
    expect(within(root).getAllByText("ls -la")).toHaveLength(1);
  });

  it("keeps a title in prose, and the command once", () => {
    // THE MUTANT: the title replaced whenever it is the tool's name, which an ACP adapter always sends.
    render(<PermissionCard permission={acp({ toolName: "Run step 1", title: "Run step 1", input: { command: "echo 1" } })} onDecide={() => {}} />);
    const root = document.querySelector(".permission-card") as HTMLElement;
    expect(root.querySelector(".permission-head")).toHaveTextContent("Run step 1");
    expect(within(root).getAllByText("echo 1")).toHaveLength(1);
  });

  it("shows the input's description under the command, as Bash does", () => {
    // THE MUTANT: the preview built with no description.
    render(<PermissionCard permission={acp({ input: { command: "echo 1", description: "Print one", cwd: "/w" } })} onDecide={() => {}} />);
    const meta = document.querySelector(".permission-preview .cmd-meta");
    expect(meta).toHaveTextContent("Print one");
    expect(meta).toHaveTextContent("in /w");
  });

  it("fades the command's scroller, which a transcript command row does not", () => {
    // THE MUTANT: the dissolve left off the card's preview.
    render(<PermissionCard permission={acp()} onDecide={() => {}} />);
    expect(document.querySelector(".permission-preview .cmd")).toHaveAttribute("data-dissolve");
  });

  it("runs the input's own command where the agent sent one", () => {
    render(<PermissionCard permission={acp({ input: { command: "cargo test" } })} onDecide={() => {}} />);
    expect(document.querySelector(".permission-preview .cmd-line code")).toHaveTextContent(/^cargo test$/);
  });

  it("is told apart by the call's kind, as its row is, and not by its name", () => {
    // An ACP call whose kind is not a command keeps its title and its tool line.
    render(<PermissionCard permission={acp({ toolName: "Read notes.md", title: "Read notes.md", toolKind: "read" })} onDecide={() => {}} />);
    expect(document.querySelector(".permission-head")).toHaveTextContent("Read notes.md");
    expect(document.querySelector(".permission-preview")).toBeNull();
    expect(screen.getAllByText("Read notes.md")).toHaveLength(1);
  });

  it("answers Allow always as before: the same three decisions, with the request's name untouched", () => {
    // Realm keeps no rule for an ACP always: the adapter picks the agent's own allow_always option for
    // this one request, by its kind. The card only changes how the command is drawn.
    const decided: string[] = [];
    const permission = acp();
    render(<PermissionCard permission={permission} onDecide={(d) => decided.push(d)} />);
    const root = document.querySelector(".permission-card") as HTMLElement;
    expect(labels(within(root).getAllByRole("button").filter((b) => b.classList.contains("permission-option")))).toEqual(["Allow", "Allow always", "Deny"]);
    fireEvent.keyDown(root, { key: "Enter", shiftKey: true });
    expect(decided).toEqual(["allow_always"]);
    expect(permission.toolName).toBe(ACP_COMMAND);
  });
});

describe("Claude's and Codex's command cards", () => {
  it("draw as they did: their own title, the command in the preview, no tool line", () => {
    // THE MUTANT: the ACP title or the ACP branch reaching an engine that names its tool.
    for (const p of [
      { requestId: "c", toolName: "Bash", input: { command: "ls" }, title: "Run ls?" },
      { requestId: "x", toolName: "exec_command", input: { command: "ls", cwd: "/w" }, title: "Run this command?" },
    ] satisfies PendingPermission[]) {
      expect(askedCommand(p)).toBeNull();
      render(<PermissionCard permission={p} onDecide={() => {}} />);
      const root = document.querySelector(".permission-card") as HTMLElement;
      expect(root.querySelector(".permission-head")).toHaveTextContent(p.title);
      expect(root.querySelector(".permission-preview .cmd-line code")).toHaveTextContent(/^ls$/);
      expect(root.querySelector(".permission-tool")).toBeNull();
      cleanup();
    }
  });

  it("title a Codex command that names itself as a question, and quote Codex's reason under it", () => {
    // THE MUTANTS: the command printed as the title and again in the preview, or the reason left out.
    render(<PermissionCard permission={{ requestId: "x", toolName: "exec_command", input: { command: "rm -rf build", cwd: "/w" }, title: "rm -rf build", reason: "Tidy up" }} onDecide={() => {}} />);
    const root = document.querySelector(".permission-card") as HTMLElement;
    expect(root.querySelector(".permission-head")).toHaveTextContent(/^Run this command\?$/);
    expect(root.querySelector(".permission-preview .cmd-line code")).toHaveTextContent(/^rm -rf build$/);
    expect(root.querySelector(".permission-reason")).toHaveTextContent("“Tidy up”");
  });

  it("say which folder a Codex file change's Allow can write to", () => {
    // THE MUTANT: the folder left in the raw input only.
    render(<PermissionCard permission={{ requestId: "f", toolName: "apply_patch", input: { itemId: "i1", grantRoot: "/repo" }, title: "Edit a.ts", reason: "Apply 1 edit", writeRoot: "/repo" }} onDecide={() => {}} />);
    expect(document.querySelector(".permission-head")).toHaveTextContent(/^Edit a\.ts$/);
    expect(document.querySelector(".permission-write-root")).toHaveTextContent(/^Can write anywhere in \/repo for this session$/);
  });

  it("keep the tool's name on a tool with no drawing", () => {
    render(<PermissionCard permission={{ requestId: "m", toolName: "mcp__linear__save_issue", input: { title: "Fix it" }, title: "Allow mcp__linear__save_issue?" }} onDecide={() => {}} />);
    expect(document.querySelector(".permission-tool .tool-name")).toHaveTextContent("mcp__linear__save_issue");
  });
});

describe("a permission card in the transcript, arriving and leaving", () => {
  const ask: PendingPermission = { requestId: "r1", toolName: "Bash", input: { command: "ls" }, title: "Run ls?" };
  /** The session's written account, drawn as the closing line once the turn has ended. */
  let summary: TranscriptModel["summary"] = null;
  const model = (pendingPermissions: PendingPermission[]): TranscriptModel =>
    ({ blocks: [], run: null, pendingPermissions, usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0 }, init: null, feedback: {}, summary, promptHint: null });
  const mount = (onDecide: (id: string, d: string) => unknown = () => {}, face: "chat" | "terminal" = "chat") => {
    const decided: string[] = [];
    const draw = (pending: PendingPermission[], status: SessionStatus = pending.length ? "waiting_permission" : "running") => <Transcript transcript={model(pending)} sessionStatus={status} face={face}
      onDecide={(id, d) => { decided.push(`${id}:${d}`); return onDecide(id, d); }} />;
    const view = render(draw([]));
    view.rerender(draw([ask]));
    return { decided, settle: (pending: PendingPermission[], status?: SessionStatus) => view.rerender(draw(pending, status)) };
  };
  const wrapper = () => document.querySelector<HTMLElement>(".transcript-col > .pending-request");
  const option = (name: string) => within(wrapper()!).getByRole("button", { name, hidden: true });
  const pause = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
  // A leaving card goes on its own timer, read against Date.now(). These tests drive both clocks
  // together, to the ms, rather than waiting on a runner's real ones.
  const fakeClock = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const tick = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  it("arrives as a permission card, on the column's entrance", () => {
    // THE MUTANT: the wrapper not marked as a permission's, so the arrive rule never reaches it.
    mount();
    expect(wrapper()).toHaveAttribute("data-kind", "permission");
    expect(wrapper()).toHaveAttribute("data-enter");
    expect(wrapper()).not.toHaveAttribute("data-leaving");
  });

  it("sends the answer on the press, while its card is still on its way out", () => {
    // THE MUTANT: the answer sent when the exit ends, so the agent waits on an animation.
    const { decided } = mount();
    fireEvent.click(option("Allow"));
    expect(decided).toEqual(["r1:allow"]);
    expect(wrapper()).toHaveAttribute("data-leaving");
    expect(wrapper()).toHaveAttribute("data-chosen");
    expect(within(wrapper()!).getByRole("button", { name: "Allow", hidden: true })).toHaveAttribute("data-chosen");
    expect(within(wrapper()!).getByRole("button", { name: "Allow always", hidden: true })).not.toHaveAttribute("data-chosen");
  });

  it("answers nothing more from a card on its way out: no second click, no key", async () => {
    // THE MUTANT: the leaving card keeps its answers, and a double click or a key answers twice.
    const { decided } = mount();
    fireEvent.click(option("Allow always"));
    const gone = wrapper()!;
    expect(gone).toHaveAttribute("inert");
    expect(gone).toHaveAttribute("aria-hidden", "true");
    fireEvent.click(option("Allow"));
    fireEvent.click(option("Deny"));
    fireEvent.click(within(gone).getByRole("button", { name: "Submit", hidden: true }));
    const card = gone.querySelector(".permission-card")!;
    for (const key of [{ key: "Enter" }, { key: "Enter", shiftKey: true }, { key: "Backspace", metaKey: true }, { key: "Escape" }, { key: "1" }]) fireEvent.keyDown(card, key);
    await pause(20);
    expect(decided).toEqual(["r1:allow_always"]);
  });

  it("stays mounted, leaving, until its exit ends, and then goes", async () => {
    // THE MUTANT: the card dropped on the press, so it cuts out instead of leaving.
    mount();
    fireEvent.click(option("Allow"));
    await pause(150);
    expect(wrapper()).toHaveAttribute("data-leaving");
    await waitFor(() => expect(wrapper()).toBeNull());
  });

  it("stays until its room has folded shut, past its fade; under Reduce motion, goes on the press", async () => {
    // THE MUTANTS: unmounted when the fade ends, cutting the fold, so the column jumps the rest of the
    // way; or, under Reduce motion, kept at its full height while it fades, with the rows added under
    // it waiting behind the prompter.
    mount();
    fireEvent.click(option("Allow"));
    await pause(300);
    expect(wrapper()).toHaveAttribute("data-leaving");
    cleanup();
    const reduce = vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({ matches: query.includes("reduce"), media: query } as MediaQueryList));
    try {
      const { decided } = mount();
      fireEvent.click(option("Allow"));
      expect(decided).toEqual(["r1:allow"]);
      expect(wrapper()).toBeNull();
    } finally { reduce.mockRestore(); }
  });

  it("goes when its fold ends, not on the fold's clock, which runs a frame or more ahead of it", async () => {
    // THE MUTANT: the card dropped on the clock alone, with the last px of its room still open, so the
    // column jumps them as it unmounts.
    const fold = (el: Element, animationName: string) => fireEvent(el, Object.assign(new Event("animationend", { bubbles: true }), { animationName }));
    for (const answered of ["here", "elsewhere"]) {
      const { settle } = mount();
      if (answered === "here") fireEvent.click(option("Allow"));
      settle([]);
      // Past the hold (on a card answered here) and the fold's own clock, with a frame to spare.
      await pause((answered === "here" ? HOLD_MS : 0) + FOLD_MS + 60);
      const row = wrapper()!;
      expect(row).toHaveAttribute("data-leaving");
      fold(row.querySelector(".permission-card")!, "rl-request-fold");
      fold(row, "rl-ap-arrive");
      expect(wrapper()).toBe(row);
      fold(row, "rl-request-fold");
      expect(wrapper()).toBeNull();
      cleanup();
    }
  });

  it("still goes when no fold ends: a hidden window draws no frames", () => {
    // THE MUTANT: the timer taken away with the fold's end in its place, so a card whose fold never
    // runs stays in the column for good.
    fakeClock();
    try {
      mount();
      fireEvent.click(option("Allow"));
      tick(HOLD_MS + FOLD_MS + LATE_MS - 1);
      expect(wrapper()).toHaveAttribute("data-leaving");
      tick(1);
      expect(wrapper()).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("still goes when its timer fires before Date.now() reaches the card's time", () => {
    // THE MUTANT: a timer that finds no card due keeps the rows it had, so no new timer is set and the
    // card stays. Node's timers run on a clock of their own and can fire a ms ahead of Date.now().
    fakeClock();
    try {
      mount();
      fireEvent.click(option("Allow"));
      vi.setSystemTime(Date.now() - 5);
      tick(HOLD_MS + FOLD_MS + LATE_MS);
      expect(wrapper()).toHaveAttribute("data-leaving");
      tick(4);
      expect(wrapper()).toHaveAttribute("data-leaving");
      tick(1);
      expect(wrapper()).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("folds from the height it stands at as it starts to leave", () => {
    // THE MUTANT: the fold given no height to start from, so the row snaps shut instead of folding.
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.matches(".pending-request") ? 305 : 0;
    });
    try {
      mount();
      fireEvent.click(option("Allow"));
      expect(wrapper()!.style.getPropertyValue("--leave-h")).toBe("305px");
    } finally { height.mockRestore(); }
  });

  it("keeps the foot fade shut while its row folds, and opens it once the fold has ended", async () => {
    // THE MUTANT: the foot end read from the scroll alone. In a short chat the column runs 52px past
    // the scroller for a moment as the turn closes under the folding card, with the scroll at 0: the
    // foot opened for that moment and the edge blur was built for it, inside the fold.
    const observers: ResizeObserverCallback[] = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(cb: ResizeObserverCallback) { observers.push(cb); }
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.matches(".pending-request") ? 300 : 0;
    });
    try {
      const fold = (el: Element) => fireEvent(el, Object.assign(new Event("animationend", { bubbles: true }), { animationName: "rl-request-fold" }));
      const { settle } = mount();
      const scroller = document.querySelector<HTMLElement>(".transcript")!;
      let content = 500;
      Object.defineProperties(scroller, {
        scrollHeight: { configurable: true, get: () => content },
        clientHeight: { configurable: true, value: 500 },
        clientWidth: { configurable: true, value: 800 },
        scrollTop: { configurable: true, get: () => 0, set: () => {} },
      });
      const grows = (to: number) => { content = to; act(() => { for (const cb of [...observers]) cb([], null as never); }); };
      grows(500);
      fireEvent.click(option("Allow"));
      settle([]);
      blurSets.length = 0;
      grows(552);
      expect(scroller.dataset.dissolve).not.toContain("end");
      expect(blurSets.filter((s) => s.el === scroller && s.end)).toEqual([]);
      await pause(HOLD_MS + FOLD_MS + 60);
      const row = wrapper()!;
      expect(row).toHaveAttribute("data-leaving");
      fold(row);
      expect(wrapper()).toBeNull();
      // The column still runs past the scroller once the card has gone, so the foot opens now.
      await waitFor(() => expect(scroller.dataset.dissolve).toContain("end"));
    } finally {
      height.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("leaves the same way when it is answered elsewhere, without a held option", async () => {
    // THE MUTANT: only a card answered here leaves; one answered in the corner or the CLI is cut.
    const { decided, settle } = mount();
    settle([]);
    expect(wrapper()).toHaveAttribute("data-leaving");
    expect(wrapper()).toHaveAttribute("inert");
    expect(wrapper()).not.toHaveAttribute("data-chosen");
    expect(wrapper()!.querySelector("[data-chosen]")).toBeNull();
    await waitFor(() => expect(wrapper()).toBeNull());
    expect(decided).toEqual([]);
  });

  it("comes back, live, when the answer could not be sent", async () => {
    // THE MUTANT: a failed send leaves the request waiting with no card to answer it on.
    let fail!: (e: Error) => void;
    mount(() => new Promise((_, reject) => { fail = reject; }));
    fireEvent.click(option("Allow"));
    expect(wrapper()).toHaveAttribute("data-leaving");
    await act(async () => { fail(new Error("socket closed")); });
    await waitFor(() => expect(wrapper()).not.toHaveAttribute("data-leaving"));
    expect(wrapper()).not.toHaveAttribute("inert");
  });

  describe("two requests at once", () => {
    const asks: PendingPermission[] = [
      { requestId: "a", toolName: "Bash", input: { command: "ls" }, title: "Run ls?" },
      { requestId: "b", toolName: "Bash", input: { command: "pwd" }, title: "Run pwd?" },
      { requestId: "c", toolName: "Bash", input: { command: "date" }, title: "Run date?" },
    ];
    const mountMany = (pending: PendingPermission[], focused = false) => {
      const decided: string[] = [];
      const draw = (list: PendingPermission[]) => <Transcript transcript={model(list)} sessionStatus={list.length ? "waiting_permission" : "running"} focused={focused}
        onDecide={(id, d) => { decided.push(`${id}:${d}`); }} />;
      const view = render(draw([]));
      view.rerender(draw(pending));
      return { decided, settle: (list: PendingPermission[]) => view.rerender(draw(list)) };
    };
    const rows = () => [...document.querySelectorAll<HTMLElement>(".transcript-col > .pending-request")];
    const titles = () => rows().map((r) => `${r.querySelector(".permission-head")!.textContent}${r.hasAttribute("data-leaving") ? " (leaving)" : ""}`);
    const allow = (row: HTMLElement) => fireEvent.click(within(row).getByRole("button", { name: "Allow", hidden: true }));

    it("keeps their places when both are answered before the first has gone", async () => {
      // THE MUTANT: a leaving card placed by where it stood among the live ones only, so the second
      // answer puts both at the top and the first card's element moves, restarting its fold.
      mountMany(asks.slice(0, 2));
      const [a, b] = rows();
      allow(a!);
      allow(b!);
      expect(titles()).toEqual(["Run ls? (leaving)", "Run pwd? (leaving)"]);
      expect(rows()).toEqual([a, b]);
      await waitFor(() => expect(rows()).toHaveLength(0));
    });

    it("keeps a leaving card above a live one after the card ahead of it has gone", async () => {
      // THE MUTANT: a stored index into the whole list, which goes stale when the card ahead of it unmounts.
      const { settle } = mountMany(asks);
      allow(rows()[0]!);
      // Well inside the first card's stay, so both are leaving at once, and far enough apart that the
      // second outlives the first by a clear margin.
      await pause(250);
      expect(titles()).toEqual(["Run ls? (leaving)", "Run pwd?", "Run date?"]);
      allow(rows()[1]!);
      await waitFor(() => expect(titles()).toEqual(["Run pwd? (leaving)", "Run date?"]), { timeout: 800, interval: 5 });
      settle(asks.slice(2));
      expect(titles()).toEqual(["Run pwd? (leaving)", "Run date?"]);
    });

    it("moves focus to the next live card when the focused one is answered", async () => {
      // THE MUTANT: every card told to take focus, so the last one takes it on arrival and none takes
      // it when the first leaves.
      mountMany(asks.slice(0, 2), true);
      const [a, b] = rows();
      await waitFor(() => expect(a!.contains(document.activeElement)).toBe(true));
      fireEvent.keyDown(a!.querySelector(".permission-card")!, { key: "Enter" });
      expect(a).toHaveAttribute("data-leaving");
      await waitFor(() => expect(b!.contains(document.activeElement)).toBe(true));
      expect(within(b!).getByRole("button", { name: "Allow", hidden: true })).toHaveFocus();
    });
  });

  it("lets go of focus as it starts to leave, so nothing types into a card on its way out", async () => {
    // THE MUTANT: the leaving card keeps focus, which lands on <body> only when it unmounts.
    const decided: string[] = [];
    const draw = (list: PendingPermission[]) => <Transcript transcript={model(list)} sessionStatus={list.length ? "waiting_permission" : "running"} focused
      onDecide={(id, d) => { decided.push(`${id}:${d}`); }} />;
    const view = render(draw([]));
    view.rerender(draw([ask]));
    await waitFor(() => expect(wrapper()!.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(wrapper()!.querySelector(".permission-card")!, { key: "Enter" });
    expect(decided).toEqual(["r1:allow"]);
    expect(wrapper()).toHaveAttribute("data-leaving");
    expect(wrapper()!.contains(document.activeElement)).toBe(false);
  });

  describe("while the turn closes under it", () => {
    /** jsdom lays nothing out: stage the scroller (clamped, as a browser clamps), the card's height and
     *  the column's ResizeObserver, which jsdom never fires. */
    let height = 600, top = 0;
    const view = 600;
    const observers: ResizeObserverCallback[] = [];
    const grows = (to: number) => { height = to; act(() => { for (const cb of observers) cb([], null as never); }); };
    const scroller = (el: unknown) => el instanceof HTMLElement && el.classList.contains("transcript");
    beforeEach(() => {
      height = 600; top = 0; observers.length = 0;
      Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get() { return scroller(this) ? height : 0; } });
      Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get() { return scroller(this) ? view : 0; } });
      Object.defineProperty(HTMLElement.prototype, "scrollTop", { configurable: true,
        get() { return scroller(this) ? top : 0; },
        set(v: number) { if (scroller(this)) top = Math.max(0, Math.min(v, height - view)); } });
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
        return this.matches(".pending-request") ? 305 : 0;
      });
      vi.stubGlobal("ResizeObserver", class {
        constructor(cb: ResizeObserverCallback) { observers.push(cb); }
        observe() {}
        unobserve() {}
        disconnect() {}
      });
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      summary = null;
      for (const k of ["scrollHeight", "clientHeight", "scrollTop"]) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
    });

    it("holds a short chat still while the card's fold gives back the room the closing rows take", () => {
      // THE MUTANT: the stick-to-bottom chases the closing rows, so the chat scrolls up 60px and the
      // fold brings it back down.
      const { settle } = mount();
      fireEvent.click(option("Allow"));
      height = 660;
      settle([]);
      grows(660);
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(top).toBe(0);
    });

    it("still follows growth the fold cannot give back", () => {
      // THE MUTANT: the hold taken for as long as any card leaves, so a reply longer than the card
      // grows out of sight under the prompter.
      const { settle } = mount();
      fireEvent.click(option("Allow"));
      height = 1000;
      settle([]);
      grows(1000);
      expect(top).toBe(400);
    });

    it("holds a chat that overflows only by the card, to the px", () => {
      // THE MUTANT: the line drawn with the card counted, so this chat, exactly the pane's height once
      // the card has gone, scrolls up and back down as the card folds.
      height = 844;
      const { settle } = mount();
      fireEvent.click(option("Allow"));
      settle([]);
      grows(905);
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(top).toBe(244);
    });

    it("holds a long chat still when a Deny's answer lands above the folding card", () => {
      // THE MUTANT: a long chat chases its new end with the card still counted, so its rows step up
      // by the answer (about 85px) and then slide down the card's height as it folds.
      height = 1200;
      const { settle } = mount();
      expect(top).toBe(600);
      fireEvent.click(option("Deny"));
      grows(1285);
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(top).toBe(600);
      settle([]);
      grows(1345);
      expect(top).toBe(600);
    });

    it("holds a turn that ends while the card folds, in a long chat", () => {
      // THE MUTANT: a long chat follows the working line and then the closing line, so its rows step
      // up by each and slide back down as the card folds.
      height = 1200;
      const { settle } = mount();
      expect(top).toBe(600);
      fireEvent.click(option("Allow"));
      settle([]);
      grows(1230);
      expect(top).toBe(600);
      settle([], "idle");
      grows(1290);
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(top).toBe(600);
    });

    it("follows a long chat's growth past where its end will be once the card has gone", () => {
      // THE MUTANT: the hold kept for any growth while a card folds, so a reply longer than the card
      // grows out of sight under the prompter.
      height = 1200;
      const { settle } = mount();
      fireEvent.click(option("Allow"));
      settle([]);
      grows(1600);
      expect(top).toBe(1000);
    });

    it("follows a long chat under Reduce motion, where the card goes on the press", () => {
      // THE MUTANT: the card kept while it fades, holding its height with no fold to give the room back.
      vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({ matches: query.includes("reduce"), media: query } as MediaQueryList));
      height = 1200;
      const { settle } = mount();
      fireEvent.click(option("Allow"));
      expect(wrapper()).toBeNull();
      height = 895;
      settle([]);
      grows(955);
      expect(top).toBe(355);
    });

    const line = () => document.querySelector<HTMLElement>(".transcript-col > .msg-working");
    /** Stages where the folding card's foot paints, against the scroller's foot (the prompter's top here). */
    const cardFoot = (bottom: number) => vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return { bottom: this.matches(".pending-request") ? bottom : this.matches(".transcript") ? view : 0 } as DOMRect;
    });
    const col = () => document.querySelector<HTMLElement>(".transcript-col");

    it("hides the working line added under the card in a short chat until it fits, and holds the scroll at 0", () => {
      // THE MUTANTS: the line drawn as it arrives, past the pane's end, behind the prompter for the
      // frames the fold takes to give its room back; or the card, pushed past the pane with it, left
      // drawn there uncut.
      cardFoot(660);
      const { settle } = mount();
      fireEvent.click(option("Deny"));
      height = 660;
      settle([]);
      grows(660);
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(line()).toHaveAttribute("data-under-card", "held");
      expect(col()).toHaveAttribute("data-fold-overflows");
      expect(top).toBe(0);
      grows(601);
      expect(line()).toHaveAttribute("data-under-card", "held");
      expect(top).toBe(0);
      grows(600);
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(line()).toHaveAttribute("data-under-card", "shown");
      expect(col()).not.toHaveAttribute("data-fold-overflows");
      expect(top).toBe(0);
    });

    it("shows a line still past the pane's end once the card has gone", async () => {
      // THE MUTANT: the line released only when it fits, so one that never fits stays hidden for good.
      const { settle } = mount();
      fireEvent.click(option("Deny"));
      height = 660;
      settle([]);
      grows(660);
      expect(line()).toHaveAttribute("data-under-card", "held");
      await waitFor(() => expect(wrapper()).toBeNull());
      expect(line()).toHaveAttribute("data-under-card", "shown");
    });

    it("hides the working line added under the card in a long chat too, until it fits", () => {
      // THE MUTANT: the line drawn as it arrives, past the pane's end, behind the prompter until the
      // fold brings the end up to it.
      height = 1200;
      const { settle } = mount();
      fireEvent.click(option("Deny"));
      settle([]);
      grows(1260);
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(top).toBe(600);
      expect(line()).toHaveAttribute("data-under-card", "held");
      grows(1200);
      expect(line()).toHaveAttribute("data-under-card", "shown");
      expect(top).toBe(600);
    });

    it("leaves the rows under the card alone in a long chat that has had to follow them", () => {
      // THE MUTANT: the line hidden whenever a card folds, so a long chat that has scrolled to it
      // shows a gap where it should be.
      height = 1200;
      const { settle } = mount();
      fireEvent.click(option("Deny"));
      settle([]);
      grows(1600);
      expect(top).toBe(1000);
      expect(line()).not.toHaveAttribute("data-under-card");
    });

    it("draws the working line at once under Reduce motion, where the card goes on the press", () => {
      // THE MUTANT: the card kept while it fades, so the line waits hidden (or behind the prompter).
      vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({ matches: query.includes("reduce"), media: query } as MediaQueryList));
      const { settle } = mount();
      fireEvent.click(option("Deny"));
      height = 355;
      settle([]);
      grows(355);
      expect(wrapper()).toBeNull();
      expect(line()).not.toHaveAttribute("data-under-card");
      expect(top).toBe(0);
    });

    it("leaves a reader who has scrolled up where they are", () => {
      // THE MUTANT: a long chat followed whether or not the reader is at its end, pulling them down.
      height = 1200;
      const { settle } = mount();
      const el = document.querySelector<HTMLElement>(".transcript")!;
      top = 100;
      fireEvent.scroll(el);
      fireEvent.click(option("Allow"));
      settle([]);
      grows(1260);
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(top).toBe(100);
    });

    it("follows the bottom again once the card has gone, a new card included", async () => {
      // THE MUTANT: the hold outlives the fold (or counts a live card), and the next request arrives
      // under the prompter.
      const { settle } = mount();
      fireEvent.click(option("Allow"));
      settle([]);
      await waitFor(() => expect(wrapper()).toBeNull());
      height = 900;
      settle([{ ...ask, requestId: "r2" }]);
      grows(900);
      expect(top).toBe(300);
    });

    it("holds the working line in a long Allow, and shows it once the card has gone", async () => {
      // THE MUTANT: the line left held after the fold, a gap where it should be.
      height = 1200;
      const { settle } = mount();
      fireEvent.click(option("Allow"));
      settle([]);
      grows(1260);
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(top).toBe(600);
      expect(line()).toHaveAttribute("data-under-card", "held");
      await waitFor(() => expect(wrapper()).toBeNull());
      expect(line()).toHaveAttribute("data-under-card", "shown");
      expect(col()).not.toHaveAttribute("data-fold-overflows");
    });

    it("holds a long chat up to where its end will be once the card has gone, to the px", () => {
      // THE MUTANT: the boundary off by one either way, so the last pixel the fold gives back is
      // chased, or the first it cannot give back is not.
      height = 1200;
      const { settle } = mount();
      fireEvent.click(option("Allow"));
      settle([]);
      grows(1505);
      expect(top).toBe(600);
      grows(1506);
      expect(top).toBe(906);
    });

    it("follows a second card that arrives while the first folds in a long chat", () => {
      // THE MUTANT: the hold kept while a card still asks, so the new card is drawn past the pane's
      // end, behind the prompter, until the old one has folded.
      height = 1200;
      const { settle } = mount();
      fireEvent.click(option("Allow"));
      settle([{ ...ask, requestId: "r2" }]);
      grows(1505);
      const asking = document.querySelector<HTMLElement>(".transcript-col > .pending-request:not([data-leaving])");
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(asking).not.toBeNull();
      expect(top).toBe(905);
      expect(asking).not.toHaveAttribute("data-under-card");
      expect(col()).not.toHaveAttribute("data-fold-overflows");
    });

    it("leaves nothing held once the card has gone when the turn is stopped during its fold", async () => {
      // THE MUTANT: a row held when the turn ended mid-fold never shown again.
      height = 1200;
      const { settle } = mount();
      fireEvent.click(option("Allow"));
      settle([]);
      grows(1260);
      expect(line()).toHaveAttribute("data-under-card", "held");
      settle([], "idle");
      grows(1240);
      await waitFor(() => expect(wrapper()).toBeNull());
      expect(document.querySelectorAll('[data-under-card="held"]').length).toBe(0);
      expect(col()).not.toHaveAttribute("data-fold-overflows");
    });

    it("leaves the card whole in a long Allow, where it stays above the prompter and only the line under it runs past", () => {
      // THE MUTANT: the card cut whenever a row is held, so a long chat's card loses part of its face
      // where nothing covers it.
      cardFoot(view);
      height = 1200;
      const { settle } = mount();
      fireEvent.click(option("Allow"));
      settle([]);
      grows(1260);
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(top).toBe(600);
      expect(line()).toHaveAttribute("data-under-card", "held");
      expect(col()).not.toHaveAttribute("data-fold-overflows");
    });

    /** The leaving card's fade, as session.css draws it on the row in its state now. */
    const fade = () => ({ opacity: drawn(wrapper()!, "opacity"), transition: drawn(wrapper()!, "transition"), clip: drawn(wrapper()!, "clip-path") });
    const FADES = { opacity: "0", transition: "opacity var(--dur-exit) var(--ease-fade)" };
    const CUT = "inset(0 0 var(--fold-past, 0px) 0)";

    it("fades the card in a short Allow, whole, while the line added under it is held", () => {
      // THE MUTANT: the leaving row's fade (`transition: opacity` on `[data-leaving]` in session.css)
      // taken off, or the row never marked leaving, so the card goes to nothing on its first folding frame.
      cardFoot(view - 80);
      const { settle } = mount();
      fireEvent.click(option("Allow"));
      height = 660;
      settle([]);
      grows(660);
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(line()).toHaveAttribute("data-under-card", "held");
      expect(col()).not.toHaveAttribute("data-fold-overflows");
      expect(fade()).toEqual({ ...FADES, clip: undefined });
      expect(top).toBe(0);
    });

    it("fades the card in a short Deny, whose answer pushes it behind the prompter, cut at the prompter's top", () => {
      // THE MUTANT: the card pushed behind the prompter given `transition: none`, as it was, so its
      // fade ends on the frame the answer lands and a short chat's Deny goes without fading.
      cardFoot(660);
      const { settle } = mount();
      fireEvent.click(option("Deny"));
      height = 660;
      settle([]);
      grows(660);
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(col()).toHaveAttribute("data-fold-overflows");
      expect(wrapper()!.style.getPropertyValue("--fold-past")).toBe("60px");
      expect(fade()).toEqual({ ...FADES, clip: CUT });
      expect(top).toBe(0);
    });

    it("fades the card in a long Deny, whose answer pushes the card itself past the pane, cut at the prompter's top", () => {
      // THE MUTANT: the card pushed past the pane's end given `transition: none`, as it was, so a long
      // chat's Deny vanishes where its Allow fades; or left uncut, fading behind the prompter.
      cardFoot(view + 85);
      height = 1200;
      mount();
      fireEvent.click(option("Deny"));
      grows(1285);
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(top).toBe(600);
      expect(col()).toHaveAttribute("data-fold-overflows");
      expect(wrapper()!.style.getPropertyValue("--fold-past")).toBe("85px");
      expect(fade()).toEqual({ ...FADES, clip: CUT });
    });

    it("cuts the card once its foot is in the room the pane keeps under its rows for the prompter", () => {
      // THE MUTANT: the scroller's padding left out, so a card behind the prompter but above the
      // pane's foot is drawn there.
      cardFoot(view - 20);
      height = 1200;
      mount();
      document.querySelector<HTMLElement>(".transcript")!.style.paddingBottom = "60px";
      fireEvent.click(option("Deny"));
      grows(1260);
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(col()).toHaveAttribute("data-fold-overflows");
    });

    it("leaves the card whole while its foot stays above the room kept for the prompter", () => {
      // THE MUTANT: the room kept for the prompter counted twice, or the check made against the pane's foot.
      cardFoot(view - 65);
      height = 1200;
      mount();
      document.querySelector<HTMLElement>(".transcript")!.style.paddingBottom = "60px";
      fireEvent.click(option("Deny"));
      grows(1260);
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(col()).not.toHaveAttribute("data-fold-overflows");
    });

    it("cuts the card when the answer arrives after the hold was taken and pushes the card behind the prompter", () => {
      // THE MUTANT: the card checked only on the frame the hold starts, so a Deny's answer that lands
      // after it leaves the card drawn behind the prompter.
      cardFoot(view - 100);
      height = 1200;
      mount();
      fireEvent.click(option("Deny"));
      grows(1260);
      expect(col()).not.toHaveAttribute("data-fold-overflows");
      cardFoot(view + 85);
      grows(1285);
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(col()).toHaveAttribute("data-fold-overflows");
    });

    it("leaves whole a card whose foot is under the prompter's line by no more than a pixel", () => {
      // THE MUTANT: the pixel of tolerance taken away, so a foot a half pixel past the line, which
      // is rounding, is cut.
      cardFoot(view + 0.5);
      height = 1200;
      mount();
      fireEvent.click(option("Deny"));
      grows(1260);
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(col()).not.toHaveAttribute("data-fold-overflows");
    });

    it("holds the closing line added under the card until the card has gone", async () => {
      // THE MUTANT: only the working line held, so the session's closing line is drawn behind the
      // prompter while the card folds.
      height = 1200;
      const { settle } = mount();
      fireEvent.click(option("Allow"));
      summary = { text: "Listed the folder.", throughSeq: 1 };
      settle([], "idle");
      grows(1290);
      const closing = () => document.querySelector<HTMLElement>(".transcript-col > .msg-transcript-summary");
      expect(wrapper()).toHaveAttribute("data-leaving");
      expect(top).toBe(600);
      expect(closing()).toHaveAttribute("data-under-card", "held");
      await waitFor(() => expect(wrapper()).toBeNull());
      expect(closing()).toHaveAttribute("data-under-card", "shown");
    });
  });

  it("draws no exit in Terminal view, which prints a request as a terminal would", () => {
    // THE MUTANT: the line a terminal prints kept on screen, fading, after its answer.
    const { decided, settle } = mount(undefined, "terminal");
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(decided).toEqual(["r1:allow"]);
    settle([]);
    expect(document.querySelector(".t-permission")).toBeNull();
    expect(wrapper()).toBeNull();
  });
});

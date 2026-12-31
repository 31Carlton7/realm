import { describe, expect, it, vi } from "vitest";
import { render, act, waitFor, fireEvent } from "@testing-library/react";
import { sessionEvent, type MentionRef, type Skill } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session, skillRow } from "../../state/store.test-fakes";
import { SessionPane } from "./SessionPane";

const LIBRARY = [skillRow("mac"), skillRow("notes"), skillRow("web", { enabled: false })];
const paneItem = item("i9", "s1", { kind: "session", refId: "se1", title: "s" });

/** Mount a session whose transcript already holds one sent user message. */
async function mount(text: string, opts: { skills?: Skill[]; agentKind?: "claude" | "acp:cursor"; refs?: MentionRef[] } = {}) {
  const api = fakeApi({
    sessions: [session("se1", "s1", { status: "idle", agentKind: opts.agentKind ?? "claude" })],
    items: { s1: [paneItem] },
    skills: { s1: opts.skills ?? LIBRARY },
    sessionEvents: { se1: [{ seq: 1, sessionId: "se1", event: sessionEvent("user_message", { text, attachments: [], ...(opts.refs ? { refs: opts.refs } : {}) }) }] },
    installedApps: [{ name: "Messages", bundleId: "com.apple.MobileSMS", path: "/System/Applications/Messages.app", aliases: [], dock: null }],
    appIcons: { "/System/Applications/Messages.app": "data:image/png;base64,TUVTUw==" },
  });
  const store = createAppStore(api);
  await store.getState().boot();
  store.setState({ sessionStatus: { se1: "idle" } });
  render(<StoreContext.Provider value={store}><SessionPane item={paneItem} visible /></StoreContext.Provider>);
  await waitFor(() => expect(document.querySelector(".msg-user")).toBeTruthy());
  if ((opts.agentKind ?? "claude") === "claude") await waitFor(() => expect(store.getState().spaceSkills.s1).toBeTruthy());
  await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
  return { store };
}

const bubble = () => document.querySelector(".msg-user")!;
const chips = () => Array.from(bubble().querySelectorAll(".msg-token")).map((el) => [el.getAttribute("data-kind"), el.textContent]);

/**
 * Chips in a sent message: that they survive the send, that they are recognised by the same rules the
 * composer paints by, and that drawing them changes nothing about what the record says.
 */
describe("chips in the user message bubble", () => {

  it("draws both kinds in one message, in the order they were typed", async () => {
    await mount('@mac look at @[button "Go"]');
    expect(chips()).toEqual([["mention", "@mac"], ["element", 'button "Go"']]);
  });

  it("an element chip drops only its delimiters, and keeps the whole token on the title", async () => {
    await mount('make @[button "Sign in"] blue');
    const chip = bubble().querySelector(".msg-token")!;
    expect(chip.textContent).toBe('button "Sign in"');
    expect(chip.getAttribute("title")).toBe('@[button "Sign in"]');
    // The prose around it is untouched — a chip is drawn over the text, never in place of it.
    expect(bubble().textContent!.trim()).toBe('make button "Sign in" blue');
  });

  it("a skill switched off is not a chip — the composer does not paint it either", async () => {
    await mount("try @web instead");
    expect(chips()).toEqual([]);
    expect(bubble().textContent!.trim()).toBe("try @web instead");
  });

  it("no skill chips in a session Realm cannot inject skills into — its @ never meant anything", async () => {
    await mount("use @notes now", { agentKind: "acp:cursor" });
    expect(chips()).toEqual([]);
  });

  it("…save @mac, which is handed over by its instructions there, and wears the Apple mark", async () => {
    await mount("use @mac now", { agentKind: "acp:cursor" });
    await waitFor(() => expect(chips()).toEqual([["mention", "@mac"]]));
    expect(bubble().querySelector(".msg-token [data-brand=apple]")).not.toBeNull();
  });

  it("an element chip still draws where a skill library never loads — it depends on no library", async () => {
    await mount('@[div#hero]', { agentKind: "acp:cursor" });
    expect(chips()).toEqual([["element", "div#hero"]]);
  });

  it("draws a named file by its type and an app by its own icon — the marks the composer drew — and says where each points", async () => {
    await mount("compare @[auth.ts] and text @[Messages] ", { refs: [
      { kind: "file", label: "auth.ts", path: "/repo/src/auth.ts" },
      { kind: "app", label: "Messages", name: "Messages", bundleId: "com.apple.MobileSMS", path: "/System/Applications/Messages.app" }] });
    expect(chips()).toEqual([["element", "auth.ts"], ["element", "Messages"]]);
    const [file, app] = Array.from(bubble().querySelectorAll<HTMLElement>(".msg-token"));
    expect(file!.getAttribute("data-ref")).toBe("file");
    expect(file!.getAttribute("title")).toBe("/repo/src/auth.ts");
    expect(file!.querySelector("[data-brand]")).toBeNull(); // a glyph of the file's type, not a target
    // The icon is asked for when the log first carries the app — after a relaunch as much as live.
    await waitFor(() => expect(app!.querySelector("img.msg-token-app")).toHaveAttribute("src", "data:image/png;base64,TUVTUw=="));
    expect(app!.getAttribute("title")).toBe("Messages — computer use for this session (com.apple.MobileSMS)");
  });

  it("keeps the message's own line breaks around the chips", async () => {
    await mount("first\n@mac\nlast");
    expect(bubble().querySelector("p")!.innerHTML.split("<br>").map((line) => line.replace(/<[^>]+>/g, ""))).toEqual(["first", "@mac", "last"]);
    expect(chips()).toEqual([["mention", "@mac"]]);
  });
});

/**
 * The prompter's chip at rest, in the log (the owner, 12-05): plain inline text in its tone, no card,
 * and a link to whatever it names, opened by the opener that thing already has.
 */
describe("tokens in the user message bubble", () => {
  const token = (name: string) => Array.from(bubble().querySelectorAll<HTMLElement>(".msg-token")).find((el) => el.textContent === name)!;

  it("is inline text, not a chip: no chip class, no chip base, and its name in a run of its own", async () => {
    await mount("@mac look at @[auth.ts]", { refs: [{ kind: "file", label: "auth.ts", path: "/repo/src/auth.ts" }] });
    expect(bubble().querySelector(".msg-chip, .chip-base")).toBeNull();
    for (const el of bubble().querySelectorAll(".msg-token")) {
      expect(el.tagName).toBe("SPAN");
      expect(el.querySelector(".msg-token-name")).not.toBeNull();
    }
  });

  it("a skill opens its page in the Library, by click and by Return", async () => {
    const { store } = await mount("try @mac now");
    const openSkillPage = vi.fn(async () => {});
    act(() => store.setState({ openSkillPage }));
    const mac = token("@mac");
    expect(mac).toHaveAttribute("role", "link");
    expect(mac).toHaveAttribute("tabindex", "0");
    fireEvent.click(mac);
    await waitFor(() => expect(openSkillPage).toHaveBeenCalledWith("mac"));
    fireEvent.keyDown(mac, { key: "Enter" });
    await waitFor(() => expect(openSkillPage).toHaveBeenCalledTimes(2));
  });

  it("a file opens in the viewer, a sub-agent in the Agents tab, and a teammate's chat beside this one", async () => {
    const { store } = await mount("see @[auth.ts], ask @[scout] and @[Rae]", { refs: [
      { kind: "file", label: "auth.ts", path: "/repo/src/auth.ts" },
      { kind: "agent", label: "scout", sessionId: "se7", delivered: true },
      { kind: "role", label: "Rae", roleId: "r1", sessionId: "se8", delivered: true }] });
    const openViewer = vi.fn();
    const openAgentsTab = vi.fn(async () => {});
    const peekSession = vi.fn(async () => true);
    act(() => store.setState({ openViewer, openAgentsTab, peekSession }));
    fireEvent.click(token("auth.ts"));
    expect(openViewer).toHaveBeenCalledWith(expect.objectContaining({ files: [{ path: "/repo/src/auth.ts", name: "auth.ts" }] }));
    fireEvent.click(token("scout"));
    await waitFor(() => expect(openAgentsTab).toHaveBeenCalledWith("se1", { childId: "se7" }));
    fireEvent.click(token("Rae"));
    await waitFor(() => expect(peekSession).toHaveBeenCalledWith("se8"));
  });

  it("a token with nowhere to go is only its tone: no link role, no focus stop", async () => {
    await mount('make @[button "Go"] blue and text @[Messages] ', { refs: [
      { kind: "app", label: "Messages", name: "Messages", bundleId: "com.apple.MobileSMS", path: "/System/Applications/Messages.app" }] });
    for (const name of ['button "Go"', "Messages"]) {
      expect(token(name)).not.toHaveAttribute("role");
      expect(token(name)).not.toHaveAttribute("tabindex");
    }
  });

  it("a pasted link stays an anchor to its address", async () => {
    await mount("look at https://github.com/acme/realm/pull/42 please");
    const link = bubble().querySelector<HTMLAnchorElement>("a.msg-token")!;
    expect(link).toHaveAttribute("href", "https://github.com/acme/realm/pull/42");
    expect(link).toHaveAttribute("target", "_blank");
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Bar buttons, the back button, Home navigation and search controls use native glass. Reading surfaces keep their own ground. */
const views = new URL("../Realm/", import.meta.url);
const sources = readdirSync(views, { recursive: true, encoding: "utf8" })
  .filter((path) => path.endsWith(".swift"))
  .map((path) => ({ path, text: readFileSync(new URL(path, views), "utf8") }));

describe("the iPhone's chrome", () => {
  it("keeps native glass on navigation and search controls", () => {
    const glass = /glassEffect|GlassEffectContainer|\.buttonStyle\(\.glass|Material\b|\.toolbarBackground\(|\.searchable\(/;
    const close = /Button\("Close", hugeicon: "close"\) \{ dismiss\(\) \}\s*\.labelStyle\(\.iconOnly\)\s*\.touchTarget\(\)\s*\.buttonStyle\(\.glass\)/;
    expect(sources.filter(({ path, text }) => glass.test(path === "Views/PairView.swift" ? text.replace(close, "") : text))
      .map(({ path }) => path).sort()).toEqual([
      // The composer and the new session's field are Liquid Glass, at the owner's request (12-29).
      "Views/ComposerView.swift",
      "Views/GlassSearchBar.swift",
      "Views/HomeChips.swift",
      "Views/HomeWork.swift",
      // New chat floats over the tab bar as a glass circle: chrome, as the tab bar it sits above.
      "Views/MainTabs.swift",
      "Views/NewSessionSheet.swift",
      // The running card rides on the composer, as wide as it and in its glass (the owner, 12-30).
      "Views/RunningDock.swift",
    ]);
  });

  it("floats every search field over its list, so the rows pass under its glass", () => {
    // In a bar above the list, the scroll edge's blur filled the field's band and the glass had nothing
    // behind it to bend.
    const fields = sources.filter(({ path, text }) => path !== "Views/GlassSearchBar.swift" && text.includes("GlassSearchBar("));
    expect(fields.length).toBeGreaterThan(0);
    expect(fields.filter(({ text }) => /\.safeAreaBar\(edge: \.top[^{]*\{\s*(if [^{]*\{\s*)?GlassSearchBar\(/.test(text))
      .map(({ path }) => path)).toEqual([]);
    expect(fields.filter(({ text }) => !text.includes(".searchFieldOver")).map(({ path }) => path)).toEqual([]);
  });

  it("uses the system popover for filters and Realm sheets for decisions", () => {
    // iOS 26 draws a dialog, an alert and a popover as a glass slab: a light grey one on the dark face.
    // A question goes on `ConfirmSheet` or `ChoiceSheet`, a name to change on `RenameSheet`.
    const dialogs = /\.(confirmationDialog|alert|actionSheet|popover)\(/;
    expect(sources.filter(({ text }) => dialogs.test(text)).map(({ path }) => path)).toEqual(["Views/GlassSearchBar.swift"]);
    const filter = sources.find(({ path }) => path === "Views/GlassSearchBar.swift")!.text;
    expect(filter).toContain(".presentationCompactAdaptation(.popover)");
    expect(filter).not.toMatch(/\.(confirmationDialog|alert|actionSheet)\(/);
  });

  it("keeps the system's glass under every bar button, as under the back button", () => {
    // The owner, 12-29: a Liquid Glass back button, and the bar's other buttons to match it. Only words
    // that are not a press (a diff's line counts) stand on the bar without it.
    const hidden = sources.flatMap(({ path, text }) => [...text.matchAll(/^(.*\n){0,6}.*\.sharedBackgroundVisibility\(\.hidden\)/gm)]
      .filter((m) => !m[0].includes("LineCounts(")).map(() => path));
    expect(hidden).toEqual([]);
  });

  it("softens the edges of every list a bar sits over", () => {
    const lists = sources.filter(({ text }) => /\.scrollContentBackground\(\.hidden\)/.test(text));
    expect(lists.filter(({ text }) => !text.includes(".softEdges(") && !text.includes(".tabEdges(") && !text.includes(".scrollEdgeEffectStyle(.soft,"))
      .map(({ path }) => path)).toEqual([]);
  });

  it("blurs what scrolls under the top bar and paints no ground behind it", () => {
    // The owner, 12-29: the bar had "the background around it, not the blur we were aiming for before".
    const surfaces = sources.find(({ path }) => path === "Theme/Surfaces.swift")!.text;
    const soft = surfaces.match(/private struct SoftEdges: ViewModifier \{[\s\S]*?\n}\n/)![0];
    expect(soft).toContain(".scrollEdgeEffectStyle(.soft, for: edges)");
    expect(soft).not.toContain("edge: .top");
    expect(sources.filter(({ text }) => /EdgeFade\(edge: \.top/.test(text)).map(({ path }) => path)).toEqual([]);
    expect(sources.filter(({ text }) => /\.toolbarBackground\(/.test(text)).map(({ path }) => path)).toEqual([]);
  });

  it("draws the tab bar as its glass and the selected tab, with no ground under it", () => {
    // The owner, 12-29: "I see there's a background on it. We should remove that."
    const tabs = sources.find(({ path }) => path === "Views/MainTabs.swift")!.text;
    expect(tabs).toContain("configureWithTransparentBackground()");
    expect(tabs).not.toMatch(/configureWith(Default|Opaque)Background\(\)/);
    const text = (name: string) => sources.find(({ path }) => path === name)!.text;
    const roots = [
      text("Views/TodayView.swift").match(/struct TodayView: View \{[\s\S]*?\n}\n/)![0],
      tabs.match(/struct SpacesView: View \{[\s\S]*?\n}\n/)![0],
      text("Views/TeamViews.swift").match(/struct TeamView: View \{[\s\S]*?\n}\n/)![0],
      text("Views/LibraryView.swift").match(/struct LibraryView: View \{[\s\S]*?\n}\n/)![0],
    ];
    for (const root of roots) {
      expect(root).toContain(".tabEdges(");
      expect(root).not.toContain(".softEdges(");
    }
  });

  it("draws new chat's glyph as the tab bar draws its tabs'", () => {
    // The tabs draw each Hugeicons drawing at its own size; new chat is the same size beside them.
    const tabs = sources.find(({ path }) => path === "Views/MainTabs.swift")!.text;
    const button = tabs.match(/struct NewChatButton: View \{[\s\S]*?\n}\n/)![0];
    expect(button).toMatch(/Image\("Icons\/edit"\)\s*\.foregroundStyle/);
    expect(button).not.toContain("Hugeicon(");
    expect(tabs).toMatch(/label: \{\s*Image\("Icons\/home"\)\s*\}/);
  });

  it("sets the search field and the ask field on the cards' edges", () => {
    const bar = sources.find(({ path }) => path === "Views/GlassSearchBar.swift")!.text;
    expect(bar).toContain(".padding(.horizontal, ListMargin.side)");
    expect(bar).toContain("systemMinimumLayoutMargins.leading");
    const today = sources.find(({ path }) => path === "Views/TodayView.swift")!.text;
    expect(today).toMatch(/AskField\([^\n]*\)\n(\s*\/\/[^\n]*\n)*\s*\.listRowInsets\(EdgeInsets\(\)\)/);
  });

  it("leads a pushed screen with the system's glass back button, never a breadcrumb beside it", () => {
    const root = sources.find(({ path }) => path === "Views/RootView.swift")!.text;
    const routes = root.slice(root.indexOf(".navigationDestination(for: Route.self)"));
    expect(routes).toContain(".glassBack()");
    expect(routes).not.toMatch(/placement: \.(topBarLeading|navigation)\b/);
    // The minimal display mode keeps the parent's name off the button; a hidden back button would take
    // the glass, the edge swipe and the long-press list of screens with it. The editor role would too, but
    // it moves the title off the centre.
    const surfaces = sources.find(({ path }) => path === "Theme/Surfaces.swift")!.text;
    expect(surfaces).toMatch(/func glassBack\(\) -> some View \{\s*background\(MinimalBack\(\)/);
    expect(surfaces).toContain("navigationItem.backButtonDisplayMode = .minimal");
    expect(sources.filter(({ text }) => /toolbarRole\(\.editor\)/.test(text)).map(({ path }) => path)).toEqual([]);
    expect(sources.filter(({ text }) => /navigationBarBackButtonHidden/.test(text)).map(({ path }) => path)).toEqual([]);
    // Every stack that pushes a screen gives it the same button.
    const pushes = sources.flatMap(({ path, text }) => [...text.matchAll(/^([ \t]*)\.navigationDestination\(for: \w+\.self\) \{[\s\S]*?\n\1\}/gm)]
      .filter((m) => !m[0].includes(".glassBack()")).map((m) => `${path}: ${m[0].trim().split("\n")[0]}`));
    expect(pushes).toEqual([]);
  });

  it("fades a session's foot from its card, not from over the chips", () => {
    // The foot's bar holds the chips and the dock over the composer; an edge taken from the bar's whole
    // height dimmed and blurred the transcript above them, and with the keyboard up all of it.
    const session = sources.find(({ path }) => path.endsWith("SessionView.swift"))!.text;
    expect(session).toContain(".softEdges(.top, ground: Ground.transcript)");
    const foot = session.match(/private struct SessionFoot: View \{[\s\S]*?\n}\n/)![0];
    expect(foot).toMatch(/ComposerView\(sessionId: sessionId, focused: composing\)\s*\.softFoot\(/);
    expect(foot).toMatch(/WaitingDock\([^\n]*\)\n(\s*\.[^\n]*\n)*?\s*\.softFoot\(/);
  });

  it("says nothing of whether a session is working, and heads no reply with its agent", () => {
    // The owner, 12-29: "we don't need an indicator saying if it's working or not", and "just show the text".
    const text = (name: string) => sources.find(({ path }) => path === name)!.text;
    expect(text("Views/TodayView.swift")).not.toContain("progress.indicator");
    const dock = text("Views/CurrentStep.swift").match(/struct WorkDock: View \{[\s\S]*?\n}\n/)![0];
    expect(dock).not.toContain("progress.indicator");
    // The owner, 12-30: the card that named the tool a turn was calling is gone; the transcript says it.
    expect(dock).not.toContain("CurrentStep.of");
    expect(text("Views/TeamViews.swift")).not.toContain("restingPulse");
    const tile = text("Views/HomeView.swift").match(/private struct RowTile: View \{[\s\S]*?\n}\n/)![0];
    expect(tile).not.toContain("restingPulse");
    const session = text("Views/SessionView.swift");
    expect(session).not.toContain(`"Working"`);
    expect(session).toContain("[.waiting, .error, .ended].contains(status)");
    expect(sources.filter(({ text }) => /\b(SpeakerLabel|TeammateSpeaker)\b/.test(text)).map(({ path }) => path)).toEqual([]);
  });

  it("keeps one running card over the composer, and no sub-agents chip", () => {
    // The owner, 12-30: what runs (a simulator, a terminal) and the working sub-agents are one small
    // glass card just over the prompter, as wide as it, never a chip among the others.
    const text = (name: string) => sources.find(({ path }) => path === name)!.text;
    const foot = text("Views/SessionView.swift").match(/private struct SessionFoot: View \{[\s\S]*?\n}\n/)![0];
    expect(foot).toMatch(/RunningDock\(sessionId: sessionId\)\s*ComposerView\(/);
    expect(text("Views/SessionView.swift")).not.toContain("SubagentsChip");
    const dock = text("Views/RunningDock.swift").match(/struct RunningDock: View \{[\s\S]*?\n}\n/)![0];
    expect(dock).toContain(".glassEffect(.regular, in: RoundedRectangle(cornerRadius: Radius.composer");
    expect(dock).toMatch(/\.glassEffect\([^\n]*\)\s*\.padding\(\.horizontal, 12\)/);
    expect(dock).toContain("if !work.isEmpty");
  });

  it("keeps what is pinned over the list on the ground, so no row reads through it", () => {
    const text = (name: string) => sources.find(({ path }) => path.endsWith(name))!.text;
    expect(text("HomeChips.swift")).toMatch(/\.background\(Ground\.transcript\)/);
    const head = text("HomeView.swift").match(/struct SectionHead<[\s\S]*?\n}\n/)![0];
    expect(head).toContain(".pinnedOnGround()");
    // Beside another view in a stack, a head takes the list's header insets and its ground stops short.
    const stacked = sources.filter(({ text }) => /HStack[^{]*\{\s*SectionHead\(/.test(text)).map(({ path }) => path);
    expect(stacked).toEqual([]);
  });
});

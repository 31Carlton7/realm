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
      // New chat floats over the tabs as a glass circle, and the selected tab sits in a glass lens.
      "Views/MainTabs.swift",
      "Views/NewSessionSheet.swift",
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

  it("draws the tabs on the blur with only the selected one marked, and no platter under them", () => {
    // The owner, 12-29: "I see there's a background on it. We should remove that." and "We just want the
    // blurred design, and then we just show which one is currently selected". The system's tab bar draws
    // a glass platter round all four tabs, appearance or not, so it stays hidden and `TabStrip` draws them.
    const tabs = sources.find(({ path }) => path === "Views/MainTabs.swift")!.text;
    expect(sources.filter(({ text }) => /UITabBar(Appearance|\.appearance)|UITabBarItem\.appearance/.test(text)).map(({ path }) => path)).toEqual([]);
    const content = tabs.match(/func inMainTab\(\) -> some View \{[\s\S]*?\n    }\n/)![0];
    expect(content).toContain(".toolbarVisibility(.hidden, for: .tabBar)");
    // A bar of the tab's own: the list's scroll edge blur reaches up behind a bar, not behind an overlay
    // (a clear bar of the same height under one shared strip lost the blur).
    expect(content).toMatch(/\.safeAreaBar\(edge: \.bottom[^{]*\{\s*TabStrip\(\)\s*\}/);
    expect(tabs.match(/\.inMainTab\(\)/g)).toHaveLength(4);
    expect(tabs.match(/TabStrip\(\)/g)).toHaveLength(1);
    const strip = tabs.match(/struct TabStrip: View \{[\s\S]*?\n}\n/)![0];
    // One glass lens. A strip coming in with its tab draws it on the tab just left for its first frame,
    // then slides it to the selected one on the app's spring, which under Reduce Motion is no animation at
    // all. No fill or material under the row.
    expect(strip.match(/glassEffect\(/g)).toHaveLength(1);
    expect(strip).not.toMatch(/if tab == selection \{\s*Color\.clear\.glassEffect\(/);
    expect(strip).toMatch(/\.background \{\s*Color\.clear\s*\.glassEffect\([^\n]*\)\s*\.matchedGeometryEffect\(id: arrived \? selection : model\.tabBefore, in: slots, isSource: false\)\s*\.animation\(Motion\.animation\(reduceMotion\), value: arrived\)/);
    expect(strip).toContain(".onAppear { Task { arrived = true } }");
    expect(strip).toContain(".onDisappear { arrived = false }");
    const app = sources.find(({ path }) => path === "AppModel.swift")!.text;
    expect(app).toMatch(/var tab = MainTab\.home \{\s*didSet \{ if tab != oldValue \{ tabBefore = oldValue \} \}/);
    expect(strip).toMatch(/\.matchedGeometryEffect\(id: tab, in: slots\)/);
    expect(strip).toContain("@Environment(\\.accessibilityReduceMotion) private var reduceMotion");
    const motion = sources.find(({ path }) => path === "Theme/Motion.swift")!.text;
    expect(motion).toMatch(/static func animation\(_ reduceMotion: Bool\) -> Animation\? \{\s*reduceMotion \? nil : spring\s*\}/);
    // The keyboard covers the tabs, as it covers the system's tab bar: the strip folds away while it is up.
    expect(strip).toMatch(/if !keyboardShown \{\s*tabs\s*\}/);
    expect(strip).toContain("keyboardWillShowNotification)) { _ in keyboardShown = true }");
    expect(strip).toContain("keyboardWillHideNotification)) { _ in keyboardShown = false }");
    // VoiceOver reads each tab as "tab, 1 of 4".
    expect(strip).toMatch(/\.accessibilityElement\(children: \.contain\)\s*\.accessibilityAddTraits\(\.isTabBar\)/);
    expect(strip).not.toMatch(/Material\b|\.toolbarBackground\(/);
    expect(strip.match(/\.background\(/g)).toHaveLength(1);
    expect(strip).toContain(".background(Theme.needsYou, in: .capsule)");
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
      expect(root).not.toMatch(/\.tabEdges\(\.bottom\)/);
    }
  });

  it("draws the tabs' glyphs at the system tab bar's size, and new chat's to match", () => {
    // The owner, 12-30: the icons bigger, "not too big but make it look the same as other apps". At their
    // drawn 16 points they were well under a system app's tab glyphs.
    const tabs = sources.find(({ path }) => path === "Views/MainTabs.swift")!.text;
    expect(tabs).toContain("static let iconSize: CGFloat = 27");
    const sized = /\s*\.resizable\(\)\s*\.frame\(width: (Self|TabStrip)\.iconSize, height: (Self|TabStrip)\.iconSize\)\s*\.foregroundStyle/;
    const button = tabs.match(/struct NewChatButton: View \{[\s\S]*?\n}\n/)![0];
    expect(button).toMatch(new RegExp(/Image\("Icons\/edit"\)/.source + sized.source));
    expect(button).not.toContain("Hugeicon(");
    expect(tabs).toMatch(new RegExp(/Image\(tab\.icon\)/.source + sized.source));
    expect(tabs).toContain('case .home: "Icons/home"');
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
    expect(dock).toContain("[.working, .thinking].contains($0) && plan?.activeWords == nil ? nil : $0");
    expect(text("Views/TeamViews.swift")).not.toContain("restingPulse");
    const tile = text("Views/HomeView.swift").match(/private struct RowTile: View \{[\s\S]*?\n}\n/)![0];
    expect(tile).not.toContain("restingPulse");
    const session = text("Views/SessionView.swift");
    expect(session).not.toContain(`"Working"`);
    expect(session).toContain("[.waiting, .error, .ended].contains(status)");
    expect(sources.filter(({ text }) => /\b(SpeakerLabel|TeammateSpeaker)\b/.test(text)).map(({ path }) => path)).toEqual([]);
  });

  it("paints no fill behind a pinned head, so the bar's blur is all that sits behind the bar", () => {
    const text = (name: string) => sources.find(({ path }) => path.endsWith(name))!.text;
    expect(text("HomeChips.swift")).toMatch(/\.background\(Ground\.transcript\)/);
    const head = text("HomeView.swift").match(/struct SectionHead<[\s\S]*?\n}\n/)![0];
    expect(head).not.toMatch(/\.background|pinnedOnGround/);
    expect(sources.filter(({ text }) => text.includes("pinnedOnGround")).map(({ path }) => path)).toEqual([]);
    expect(text("LibraryView.swift")).not.toContain("HomeDither");
    const label = text("RealmMenu.swift").match(/struct BarMenuLabel: View \{[\s\S]*?\n}\n/)![0];
    expect(label).not.toContain(".frame(");
    // Beside another view in a stack, a head takes the list's header insets and its ground stops short.
    const stacked = sources.filter(({ text }) => /HStack[^{]*\{\s*SectionHead\(/.test(text)).map(({ path }) => path);
    expect(stacked).toEqual([]);
  });
});

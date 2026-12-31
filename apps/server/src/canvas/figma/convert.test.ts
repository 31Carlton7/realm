import { describe, expect, it } from "vitest";
import { parseFragment } from "parse5";
import { LibraryFileSchema } from "@realm/contracts";
import { tokensCss } from "../library";
import { convertFigma, islandsOf, type ConvertInput } from "./convert";
import { instanceOf } from "./figma-fixture";
import type { FigmaBox, FigmaNode, FigmaNodes, FigmaPaint } from "./types";

/*
 * A made-up kit, written by hand: every node here is invented for one rule. Boxes are absolute, as
 * Figma gives them.
 */

const box = (x: number, y: number, width: number, height: number): FigmaBox => ({ x, y, width, height });
const solid = (r: number, g: number, b: number, a = 1): FigmaPaint => ({ type: "SOLID", color: { r, g, b, a } });
const INK = solid(0.1, 0.1, 0.1);
const FONTS = new Set(["Plain Sans"]);

const frame = (id: string, name: string, b: FigmaBox, extra: Partial<FigmaNode> = {}): FigmaNode =>
  ({ id, name, type: "FRAME", absoluteBoundingBox: b, fills: [], strokes: [], effects: [], ...extra });
const text = (id: string, name: string, characters: string, b: FigmaBox, extra: Partial<FigmaNode> = {}): FigmaNode => ({
  id, name, type: "TEXT", characters, absoluteBoundingBox: b, fills: [INK],
  style: { fontFamily: "Plain Sans", fontWeight: 500, fontSize: 14, lineHeightPx: 22.4, lineHeightUnit: "PIXELS", textAutoResize: "WIDTH_AND_HEIGHT" },
  ...extra,
});

const one = (doc: FigmaNode, more: Omit<NonNullable<FigmaNodes[string]>, "document"> = {}): FigmaNodes => ({ [doc.id]: { document: doc, ...more } });

function convert(nodes: FigmaNodes, extra: Partial<ConvertInput> = {}) {
  return convertFigma({ nodes, fonts: FONTS, library: { id: "made-up", name: "Made up" }, ...extra });
}

const file = (r: ReturnType<typeof convert>, path: string): string => {
  const f = r.files.get(path);
  if (typeof f !== "string") throw new Error(`no ${path} in ${[...r.files.keys()].join(", ")}`);
  return f;
};
const body = (r: ReturnType<typeof convert>, i = 0, v = 0): string => file(r, r.library.components[i]!.variants[v]!.file);
const css = (r: ReturnType<typeof convert>): string => file(r, "styles.css");
/** The declarations of the first rule whose selector is exactly `selector`. */
const rule = (sheet: string, selector: string): string => {
  const at = sheet.split("\n").find((l) => l.startsWith(`${selector} {`));
  if (!at) throw new Error(`no rule ${selector} in\n${sheet}`);
  return at;
};
const classOf = (html: string, startsWith: string): string => {
  const m = new RegExp(`class="(${startsWith}[^" ]*)`).exec(html);
  if (!m) throw new Error(`no class ${startsWith} in ${html}`);
  return m[1]!;
};

const button = (id: string, name: string, x: number, label: string, fill: FigmaPaint, extra: Partial<FigmaNode> = {}): FigmaNode =>
  frame(id, name, box(x, 0, 120, 40), {
    type: "COMPONENT", layoutMode: "HORIZONTAL", primaryAxisAlignItems: "CENTER", counterAxisAlignItems: "CENTER",
    paddingLeft: 16, paddingRight: 16, layoutSizingHorizontal: "FIXED", layoutSizingVertical: "FIXED", fills: [fill], cornerRadius: 8,
    children: [text(`${id}t`, "Label", label, box(x + 40, 9, 40, 22), { componentPropertyReferences: { characters: "Label#1:0" } })],
    ...extra,
  });

const buttonSet = (): FigmaNode => ({
  id: "1:1", name: "1.0 Push Button", type: "COMPONENT_SET", absoluteBoundingBox: box(0, 0, 400, 40),
  componentPropertyDefinitions: {
    State: { type: "VARIANT", variantOptions: ["Rest", "Pressed"] },
    "Label#1:0": { type: "TEXT", defaultValue: "Go" },
  },
  children: [button("1:2", "State=Rest", 0, "Go", solid(0, 0.4, 1)), button("1:3", "State=Pressed", 200, "Go", solid(0, 0.2, 0.6))],
});

describe("a component set", () => {
  it("starts with the variant Figma shows by default, wherever the set lists it", () => {
    const set = buttonSet();
    const first = (value?: string | boolean) => {
      set.componentPropertyDefinitions!.State!.defaultValue = value;
      const [c] = convert(one(set)).library.components;
      return [c!.properties.State, c!.variants.map((v) => v.props.State)];
    };
    expect(first("Pressed")).toEqual([["Pressed", "Rest"], ["Pressed", "Rest"]]);
    expect(first("Rest")).toEqual([["Rest", "Pressed"], ["Rest", "Pressed"]]);
    expect(first("Gone")).toEqual([["Rest", "Pressed"], ["Rest", "Pressed"]]);
    expect(first(undefined)).toEqual([["Rest", "Pressed"], ["Rest", "Pressed"]]);
  });

  it("becomes one file per variant, its axes as properties, under the library's format", () => {
    const r = convert(one(buttonSet()));
    expect(LibraryFileSchema.parse(JSON.parse(file(r, "library.json")))).toEqual(r.library);
    const [c] = r.library.components;
    expect(c!.name).toBe("PushButton");
    expect(c!.properties).toEqual({ State: ["Rest", "Pressed"] });
    expect(c!.variants.map((v) => [v.props, v.file])).toEqual([
      [{ State: "Rest" }, "c/1-0-push-button-rest.html"],
      [{ State: "Pressed" }, "c/1-0-push-button-pressed.html"],
    ]);
    expect(r.library.source.kind).toBe("figma");
  });

  it("keeps Figma's node and key on each component and variant, so a later import updates it in place", () => {
    const nodes = one(buttonSet(), { componentSets: { "1:1": { key: "set-key", name: "1.0 Push Button" } }, components: { "1:2": { key: "rest-key", name: "State=Rest", componentSetId: "1:1" } } });
    const [c] = convert(nodes).library.components;
    expect(c).toMatchObject({ figma: { node: "1:1", key: "set-key" } });
    expect(c!.variants[0]).toMatchObject({ figma: { node: "1:2", key: "rest-key" } });
  });

  it("puts what the variants share under the element's class and what differs under the variant's", () => {
    const r = convert(one(buttonSet()));
    const sheet = css(r);
    const base = "made-up-1-0-push-button";
    expect(rule(sheet, `.${base}`)).toContain("border-radius: 8px;");
    expect(rule(sheet, `.${base}`)).not.toContain("background-color");
    expect(rule(sheet, `.${base}--rest`)).toContain("background-color: rgb(0 102 255);");
    expect(rule(sheet, `.${base}--pressed`)).toContain("background-color: rgb(0 51 153);");
    // No inline styles in the bodies: the look is all in styles.css.
    expect(body(r)).not.toContain("style=");
  });

  it("makes a text property a named slot whose default is Figma's text", () => {
    const r = convert(one(buttonSet()));
    expect(body(r)).toContain('<slot name="label">Go</slot>');
  });

  it("groups loose variants of one set, and names a component that is not in a set by itself", () => {
    const set = buttonSet();
    const loose: FigmaNodes = {
      "1:2": { document: set.children![0]!, components: { "1:2": { componentSetId: "1:1" } }, componentSets: { "1:1": { name: "Push Button" } } },
      "1:3": { document: set.children![1]!, components: { "1:3": { componentSetId: "1:1" } } },
      "2:1": { document: { ...button("2:1", "Chip", 0, "Chip", INK), name: "Chip" } },
    };
    const r = convert(loose);
    expect(r.library.components.map((c) => [c.name, c.variants.length, c.properties])).toEqual([
      ["PushButton", 2, { State: ["Rest", "Pressed"] }],
      ["Chip", 1, {}],
    ]);
  });
});

describe("an import of the same file again", () => {
  const nodes = () => one(buttonSet(), {
    componentSets: { "1:1": { key: "set-key", name: "1.0 Push Button" } },
    components: { "1:2": { key: "rest-key", componentSetId: "1:1" }, "1:3": { key: "pressed-key", componentSetId: "1:1" } },
  });

  it("keeps each component's name, its variants' files and its slots, by Figma's keys", () => {
    const r = convert(nodes(), { previous: { "set-key": { name: "OldButton", files: { "rest-key": "c/old-rest.html" }, props: { "Label#1:0": "caption" } } } });
    const [c] = r.library.components;
    expect(c!.name).toBe("OldButton");
    expect(c!.variants.map((v) => v.file)).toEqual(["c/old-rest.html", "c/1-0-push-button-pressed.html"]);
    expect(body(r)).toContain('<slot name="caption">Go</slot>');
    expect(c).toMatchObject({ figma: { key: "set-key", props: { "Label#1:0": "caption" } } });
  });

  it("never gives a new component a name or a file an earlier import used", () => {
    const r = convert(nodes(), { previous: { "gone-key": { name: "PushButton", files: { x: "c/1-0-push-button-rest.html" }, props: {} } } });
    const [c] = r.library.components;
    expect(c!.name).toBe("PushButton2");
    expect(c!.variants[0]!.file).toBe("c/1-0-push-button-rest-2.html");
  });

  it("gives two names that clean to one class a class each, and an earlier import's class stays its component's", () => {
    const tag = (id: string, name: string, key: string) => ({ document: frame(id, name, box(0, 0, 40, 20), { type: "COMPONENT", fills: [INK] }), components: { [id]: { key, name } } });
    const first = convert({ "5:1": tag("5:1", "Tag!", "tag-a"), "5:2": tag("5:2", "tag", "tag-b") });
    const classes = (r: ReturnType<typeof convert>) => Object.fromEntries(r.library.components.map((c) => [(c as { figma?: { key?: string } }).figma!.key!, (c as { figma?: { cls?: string } }).figma!.cls!]));
    expect(classes(first)).toEqual({ "tag-a": "made-up-tag", "tag-b": "made-up-tag-2" });
    expect(body(first, 1)).toContain('class="made-up-tag-2 ');
    expect(css(first)).toMatch(/^\.made-up-tag-2 \{/m);

    // Again, in the other order: each keeps its class, so no instance on a board changes its look.
    const previous = Object.fromEntries(first.library.components.map((c) => {
      const ref = (c as unknown as { figma: { key: string; cls: string } }).figma;
      return [ref.key, { name: c.name, files: {}, props: {}, cls: ref.cls }];
    }));
    const again = convert({ "5:2": tag("5:2", "tag", "tag-b"), "5:1": tag("5:1", "Tag!", "tag-a") }, { previous });
    expect(classes(again)).toEqual({ "tag-a": "made-up-tag", "tag-b": "made-up-tag-2" });

    // A new component never takes the class of one this import does not bring again.
    const third = convert({ "5:3": tag("5:3", "TAG", "tag-c") }, { taken: { components: [], files: [], classes: ["made-up-tag", "made-up-tag-2"] } });
    expect(classes(third)).toEqual({ "tag-c": "made-up-tag-3" });
  });

  it("takes no earlier file name that is not one the converter makes", () => {
    const r = convert(nodes(), { previous: { "set-key": { name: "PushButton", files: { "rest-key": "../../escape.html" }, props: {} } } });
    expect(r.library.components[0]!.variants[0]!.file).toBe("c/1-0-push-button-rest.html");
  });
});

describe("boolean properties", () => {
  const withIcon = (shown: boolean): FigmaNode => button("3:1", "Icon button", 0, "Go", INK, {
    children: [
      frame("3:2", "Icon", box(10, 10, 20, 20), { fills: [solid(1, 0, 0)], visible: shown, componentPropertyReferences: { visible: "Show icon#3:9" } }),
      text("3:3", "Label", "Go", box(40, 9, 40, 22)),
    ],
  });

  it("show or hide their layer from the instance, and a layer hidden by default is still there to show", () => {
    const r = convert(one(withIcon(false)));
    expect(body(r)).toMatch(/data-show="show-icon" data-off="show-icon"/);
    expect(css(r)).toContain('@scope ([data-rc="made-up/IconButton"]) to (:scope [data-rc] > *)');
    expect(css(r)).toContain(':scope[data-prop-show-icon="false" i] [data-show="show-icon"]');
    expect(css(r)).toContain(':scope:not([data-prop-show-icon="true" i]) [data-off="show-icon"]');
  });

  it("are not marked off when the layer shows by default", () => {
    expect(body(convert(one(withIcon(true))))).not.toContain("data-off");
  });

  it("leave out a hidden layer no property can show", () => {
    const node = withIcon(false);
    delete node.children![0]!.componentPropertyReferences;
    expect(body(convert(one(node)))).not.toContain("Icon");
  });
});

describe("instances", () => {
  const card = (instance: FigmaNode): FigmaNode => frame("5:1", "Card", box(0, 100, 300, 200), {
    type: "COMPONENT", fills: [solid(1, 1, 1)], layoutMode: "VERTICAL", paddingTop: 10, children: [instance],
  });
  /** The pressed button with its own label, as the card holds it. */
  const send = (extra: Partial<FigmaNode> = {}, label: Partial<FigmaNode> = {}): FigmaNode => {
    const node = instanceOf(buttonSet().children![1]!, "5:2", box(0, 110, 120, 40), {
      name: "Push Button",
      componentProperties: { State: { type: "VARIANT", value: "Pressed" }, "Label#1:0": { type: "TEXT", value: "Send <now>" } },
      ...extra,
    });
    Object.assign(node.children![0]!, { characters: "Send <now>" }, label);
    return node;
  };

  it("of a component in the same import become Realm instances with their variant and texts", () => {
    const nodes: FigmaNodes = { ...one(buttonSet()), ...one(card(send())) };
    const r = convert(nodes);
    const html = file(r, r.library.components.find((c) => c.name === "Card")!.variants[0]!.file);
    expect(html).toContain('data-rc="made-up/PushButton" data-variant="State=Pressed" data-prop-label="Send &lt;now&gt;"');
    // The instance's own drawing comes from the component, not from the copy Figma gives.
    expect(html).not.toContain("<slot");
    expect(r.reports.find((x) => x.name === "Card")!.drawnOut).toEqual([]);
    // The instance has its own size, and the component's root fills it.
    expect(css(r)).toMatch(/\.made-up-card__push-button > \.made-up-1-0-push-button \{ width: 100%; height: 100%; \}/);
  });

  it("whose overrides a data-rc cannot carry are drawn out in place, with the reason in the report", () => {
    const recoloured = send({ overrides: [{ id: "I5:2;1:3t", overriddenFields: ["fills", "characters"] }] }, { fills: [solid(1, 0, 0)] });
    const r = convert({ ...one(buttonSet()), ...one(card(recoloured)) });
    const html = file(r, r.library.components.find((c) => c.name === "Card")!.variants[0]!.file);
    expect(html).not.toContain("data-rc");
    expect(html).toContain("Send &lt;now&gt;");
    const report = r.reports.find((x) => x.name === "Card")!;
    expect(report.unlinked).toEqual([{ node: "5:2", name: "Push Button", reason: expect.stringContaining("changes fills beyond its properties") }]);
    expect(report.drawnOut).toEqual([]);
  });

  it("that only move, resize themselves or set their texts and variant stay linked", () => {
    const placed = send({ overrides: [{ id: "5:2", overriddenFields: ["width", "height", "layoutSizingHorizontal"] }, { id: "I5:2;1:3t", overriddenFields: ["characters"] }] });
    const r = convert({ ...one(buttonSet()), ...one(card(placed)) });
    expect(file(r, r.library.components.find((c) => c.name === "Card")!.variants[0]!.file)).toContain('data-rc="made-up/PushButton"');
    expect(r.reports.find((x) => x.name === "Card")!.unlinked).toEqual([]);
  });

  const inCard = (instance: FigmaNode, set: FigmaNode = buttonSet()) => {
    const r = convert({ ...one(set), ...one(card(instance)) });
    return { html: file(r, r.library.components.find((c) => c.name === "Card")!.variants[0]!.file), why: r.reports.find((x) => x.name === "Card")!.unlinked.map((u) => u.reason) };
  };

  it("are drawn out when they look different and Figma's list of overrides does not say so", () => {
    const red = solid(1, 0, 0);
    // The component around it recoloured the label: nothing is listed on the instance.
    expect(inCard(send({}, { fills: [red] }))).toEqual({ html: expect.not.stringContaining("data-rc"), why: [expect.stringContaining("It changes fills beyond")] });
    // A new fill style is listed by its style alone.
    expect(inCard(send({ fills: [red], overrides: [{ id: "5:2", overriddenFields: ["inheritFillStyleId"] }] })).why).toEqual([expect.stringContaining("changes fills beyond")]);
    expect(inCard(send({ cornerRadius: 20, paddingLeft: 4 })).why).toEqual([expect.stringContaining("changes cornerRadius, paddingLeft beyond")]);
    expect(inCard(send({}, { visible: false })).why).toEqual([expect.stringContaining("changes visible beyond")]);
    const extra = send();
    extra.children!.push(text("I5:2;9:9", "New", "New", box(0, 110, 20, 20)));
    expect(inCard(extra).why).toEqual([expect.stringContaining("changes children beyond")]);
  });

  it("stay linked when they only list a change, or look the same from another variable", () => {
    const listed = send({ overrides: [{ id: "5:2", overriddenFields: ["fills", "inheritFillStyleId", "strokes"] }] });
    expect(inCard(listed)).toEqual({ html: expect.stringContaining("data-rc"), why: [] });
    const blue = { ...solid(0, 0.2, 0.60000001), boundVariables: { color: { type: "VARIABLE_ALIAS", id: "VariableID:1:1" } } };
    expect(inCard(send({ fills: [blue] })).why).toEqual([]);
    // What a hidden layer would look like is not drawn.
    const set = buttonSet();
    set.children![1]!.children!.push(frame("1:9", "Badge", box(300, 0, 8, 8), { visible: false, fills: [INK] }));
    const node = instanceOf(set.children![1]!, "5:2", box(0, 110, 120, 40), { componentProperties: send().componentProperties });
    node.children![1]!.fills = [solid(1, 0, 0)];
    expect(inCard(node, set).why).toEqual([]);
  });

  it("are drawn out when a text or a component inside changed that no property of theirs sets", () => {
    const set = buttonSet();
    const pressed = set.children![1]!;
    pressed.children!.push(text("1:8", "Hint", "Fixed", box(300, 0, 20, 20)), frame("1:9", "Glyph", box(320, 0, 8, 8), { type: "INSTANCE", componentId: "7:1" }));
    const node = (hint: string, glyph: string) => {
      const n = instanceOf(pressed, "5:2", box(0, 110, 120, 40), { componentProperties: send().componentProperties });
      n.children![1]!.characters = hint;
      n.children![2]!.componentId = glyph;
      return n;
    };
    expect(inCard(node("Fixed", "7:1"), set).why).toEqual([]);
    expect(inCard(node("Changed", "7:1"), set).why).toEqual([expect.stringContaining("changes characters beyond")]);
    expect(inCard(node("Fixed", "7:2"), set).why).toEqual([expect.stringContaining("changes mainComponent beyond")]);
  });

  it("of any other component are drawn out in place, and the report says so", () => {
    const r = convert({ ...one(card(send({ componentId: "9:9" }))) }, {});
    expect(body(r)).not.toContain("data-rc");
    expect(body(r)).toContain("Send &lt;now&gt;");
    expect(r.reports[0]!.drawnOut).toEqual(["Push Button"]);
  });

  it("of a component an earlier import wrote stay linked to it, by its key", () => {
    const meta = { components: { "1:3": { key: "pressed-key", componentSetId: "1:1" } }, componentSets: { "1:1": { key: "set-key", name: "1.0 Push Button" } } };
    const earlier = { name: "MyButton", cls: "made-up-button", files: { "pressed-key": "c/my-button-pressed.html" }, props: { "Label#1:0": "caption" }, variants: { "pressed-key": { props: { State: "Down" }, swaps: {} } } };
    const r = convert(one(card(send()), meta), { previous: { "set-key": earlier } });
    expect(body(r)).toContain('data-rc="made-up/MyButton" data-variant="State=Down" data-prop-caption="Send &lt;now&gt;"></div>');
    expect(css(r)).toContain(".made-up-card__push-button > .made-up-button { width: 100%; height: 100%; }");
    expect(r.reports[0]!.drawnOut).toEqual([]);

    // There is no variant to compare with, so a listed style counts as a change.
    const restyled = convert(one(card(send({ overrides: [{ id: "5:2", overriddenFields: ["inheritFillStyleId"] }] })), meta), { previous: { "set-key": earlier } });
    expect(body(restyled)).not.toContain("data-rc");

    // Brought again without that variant, the component no longer has it to link to.
    const rest = { ...one(button("1:2", "State=Rest", 0, "Go", INK), { ...meta, components: { ...meta.components, "1:2": { key: "rest-key", componentSetId: "1:1" } } }), ...one(card(send()), meta) };
    const again = convert(rest, { previous: { "set-key": earlier } });
    expect(file(again, again.library.components.find((c) => c.name === "Card")!.variants[0]!.file)).not.toContain("data-rc");
  });

  it("of a component an earlier import wrote carry a swap only when it is not what the component holds", () => {
    const glyph = (componentId: string) => frame("I5:2;6:2", "Glyph", box(5, 115, 16, 16), { type: "INSTANCE", componentId, componentPropertyReferences: { mainComponent: "Icon#6:9" }, fills: [INK] });
    const tag = (icon: string) => frame("5:2", "Tag", box(0, 110, 60, 24), {
      type: "INSTANCE", componentId: "6:1", componentProperties: { "Icon#6:9": { type: "INSTANCE_SWAP", value: icon } }, children: [glyph(icon)],
    });
    const meta = { components: { "6:1": { key: "tag-key", name: "Tag" } } };
    const first = convert(one(button("6:1", "Tag", 0, "Tag", INK, { children: [{ ...glyph("7:1"), id: "6:2" }] }), meta));
    const ref = first.library.components[0]!.variants[0] as unknown as { figma: { swaps: Record<string, string> } };
    expect(ref.figma.swaps).toEqual({ "Icon#6:9": "7:1" });

    const previous = { "tag-key": { name: "Tag", cls: "made-up-tag", files: {}, props: { "Icon#6:9": "icon" }, variants: { "tag-key": { props: {}, swaps: ref.figma.swaps } } } };
    expect(body(convert(one(card(tag("7:1")), meta), { previous }))).toMatch(/data-rc="made-up\/Tag"><\/div>/);
    expect(body(convert(one(card(tag("7:2")), meta), { previous }))).toMatch(/data-rc="made-up\/Tag"><div slot="icon"/);
  });

  it("swapped by a property sit in a slot of that name", () => {
    const icon = frame("6:2", "Glyph", box(5, 5, 16, 16), { type: "INSTANCE", componentId: "7:1", componentPropertyReferences: { mainComponent: "Icon#6:9" }, fills: [INK] });
    const r = convert(one(button("6:1", "Tag", 0, "Tag", INK, { children: [icon] })));
    expect(body(r)).toMatch(/^<div[^>]*><slot name="icon"><div class="made-up-tag__glyph"><\/div><\/slot>/);
  });
});

describe("a frame", () => {
  it("becomes a screen card at the frame's size, with its own styles and instances of the import's components", () => {
    const screen = frame("8:1", "Home", box(0, 500, 390, 844), {
      fills: [solid(1, 1, 1)], clipsContent: true,
      children: [instanceOf(buttonSet().children![0]!, "8:2", box(20, 600, 120, 40), { name: "Go", constraints: { horizontal: "LEFT", vertical: "TOP" } })],
    });
    const r = convert({ ...one(buttonSet()), ...one(screen) });
    const [s] = r.screens;
    expect(s).toMatchObject({ node: "8:1", title: "Home", width: 390, height: 844 });
    expect(s!.html).toMatch(/^<style>\n/);
    expect(s!.html).toContain("width: 390px; height: 844px;");
    // Edge to edge in its card: a page's own margin would show round it and make it scroll.
    expect(s!.html).toContain("html, body { margin: 0; }");
    expect(s!.html).toContain("overflow: hidden;");
    expect(s!.html).toContain('data-rc="made-up/PushButton" data-variant="State=Rest"');
    expect(s!.html).toContain("left: 20px; width: 120px; top: 100px; height: 40px;");
    expect(r.reports.map((x) => x.kind)).toEqual(["component", "screen"]);
  });
});

describe("styles become tokens", () => {
  it("colour, text and effect styles go into tokens.json and the CSS refers to them", () => {
    const shadow = { type: "DROP_SHADOW", color: { r: 0, g: 0, b: 0, a: 0.25 }, offset: { x: 0, y: 2 }, radius: 4 };
    const node = button("9:1", "Pill", 0, "Go", solid(0, 0.4, 1), {
      styles: { fill: "s:brand", effect: "s:lift" }, effects: [shadow],
      children: [text("9:2", "Label", "Go", box(40, 9, 40, 22), { styles: { text: "s:body", fill: "s:ink" } })],
    });
    const styles = {
      "s:brand": { name: "🔅 Brand/500", styleType: "FILL" }, "s:ink": { name: "Ink", styleType: "FILL" },
      "s:body": { name: "Body/Medium", styleType: "TEXT" }, "s:lift": { name: "Lift", styleType: "EFFECT" },
    };
    const r = convert(one(node, { styles }));
    const tokens = JSON.parse(file(r, "tokens.json"));
    expect(tokens.color).toEqual({ "brand-500": "rgb(0 102 255)", ink: "rgb(26 26 26)" });
    expect(tokens.type["body-medium"]).toEqual({ family: "'Plain Sans', sans-serif", size: 14, weight: 500, "line-height": 22 });
    expect(tokens.shadow).toEqual({ lift: "0px 2px 4px 0px rgb(0 0 0 / 0.25)" });
    const sheet = css(r);
    expect(sheet).toContain("background-color: var(--color-brand-500, rgb(0 102 255));");
    expect(sheet).toContain("color: var(--color-ink, rgb(26 26 26));");
    expect(sheet).toContain("font-size: var(--type-body-medium-size, 14px);");
    expect(sheet).toContain("box-shadow: var(--shadow-lift, 0px 2px 4px 0px rgb(0 0 0 / 0.25));");
    // The names the CSS uses are the ones Realm's tokens give the page.
    const page = tokensCss(tokens);
    for (const name of ["--color-brand-500", "--color-ink", "--type-body-medium-size", "--type-body-medium-family", "--shadow-lift"]) expect(page).toContain(`${name}:`);
  });

  it("a node that overrides its style's value keeps its own", () => {
    const styles = { "s:brand": { name: "Brand", styleType: "FILL" } };
    const nodes = {
      ...one(button("9:1", "A", 0, "Go", solid(0, 0.4, 1), { styles: { fill: "s:brand" } }), { styles }),
      ...one(button("9:5", "B", 200, "Go", solid(1, 0, 0), { styles: { fill: "s:brand" } })),
    };
    const sheet = css(convert(nodes));
    expect(sheet).toContain("background-color: var(--color-brand, rgb(0 102 255));");
    expect(sheet).toContain("background-color: rgb(255 0 0);");
  });
});

describe("X5's nine rules", () => {
  it("1. a stroke on a node with children is painted above them, its outside part as a shadow", () => {
    const node = button("10:1", "Boxed", 0, "Go", INK, { strokes: [solid(0, 1, 0)], strokeWeight: 2, strokeAlign: "CENTER" });
    const r = convert(one(node));
    const html = body(r);
    // The overlay comes after the children, so it paints over them.
    expect(html).toMatch(/<\/div><div class="made-up-boxed__stroke"><\/div><\/div>$/m);
    const sheet = css(r);
    expect(rule(sheet, ".made-up-boxed__stroke")).toContain("padding: 1px 1px 1px 1px;");
    expect(rule(sheet, ".made-up-boxed")).toContain("box-shadow: 0 0 0 1px rgb(0 255 0);");
    expect(rule(sheet, ".made-up-boxed")).not.toContain("inset");
  });

  it("1b. a stroke on a node with nothing in it is an inset shadow", () => {
    const leaf = frame("10:5", "Dot", box(0, 0, 10, 10), { type: "COMPONENT", fills: [INK], strokes: [solid(0, 1, 0)], strokeWeight: 1 });
    expect(rule(css(convert(one(leaf))), ".made-up-dot")).toContain("box-shadow: inset 0 0 0 1px rgb(0 255 0);");
  });

  it("2. a gradient runs along all three of its handles, not an angle", () => {
    // A 4 by 154 bar whose gradient runs across it: p0 to p1 is across, p2 along.
    const paint: FigmaPaint = {
      type: "GRADIENT_LINEAR", gradientHandlePositions: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }, { x: 0, y: 1 }],
      gradientStops: [{ color: { r: 1, g: 0, b: 0, a: 1 }, position: 0 }, { color: { r: 0, g: 0, b: 1, a: 1 }, position: 1 }],
    };
    const bar = frame("11:1", "Bar", box(0, 0, 4, 154), { type: "COMPONENT", fills: [paint] });
    expect(rule(css(convert(one(bar))), ".made-up-bar")).toContain("background-image: linear-gradient(90deg, rgb(255 0 0) 0%, rgb(0 0 255) 100%);");
  });

  it("3. line heights are whole pixels, and text that grows keeps Figma's width as a floor", () => {
    const row = frame("12:1", "Row", box(0, 0, 200, 22), { type: "COMPONENT", layoutMode: "HORIZONTAL", children: [text("12:2", "Word", "Hi", box(0, 0, 17, 22))] });
    const sheet = css(convert(one(row)));
    expect(rule(sheet, ".made-up-row__word")).toContain("line-height: 22px;");
    expect(rule(sheet, ".made-up-row__word")).toContain("min-width: 17px;");
  });

  it("4. a gradient stroke is a gradient masked down to a ring, keeping the corners", () => {
    const paint: FigmaPaint = {
      type: "GRADIENT_LINEAR", gradientHandlePositions: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }],
      gradientStops: [{ color: { r: 1, g: 1, b: 1, a: 1 }, position: 0 }, { color: { r: 0, g: 0, b: 0, a: 1 }, position: 1 }],
    };
    const leaf = frame("13:1", "Ring", box(0, 0, 40, 40), { type: "COMPONENT", fills: [INK], cornerRadius: 6, strokes: [paint], strokeWeight: 2 });
    const r = convert(one(leaf));
    const ring = rule(css(r), ".made-up-ring__stroke");
    expect(ring).toContain("mask-composite: exclude;");
    expect(ring).toContain("border-radius: inherit;");
    expect(ring).toContain("background-image: linear-gradient(");
  });

  it("5. text in a font this Mac lacks is a picture island", () => {
    const glyph = text("14:2", "Icon", "\uf004", box(0, 0, 16, 16), { style: { fontFamily: "Icon Font", fontSize: 16 } });
    const nodes = one(frame("14:1", "Like", box(0, 0, 16, 16), { type: "COMPONENT", children: [glyph] }));
    expect(islandsOf(nodes, FONTS)).toEqual(["14:2"]);
    const r = convert(nodes);
    expect(r.reports[0]!.islands).toEqual([{ node: "14:2", name: "Icon", reason: "font not on this Mac: Icon Font" }]);
    expect(r.reports[0]!.fontsMissing).toEqual(["Icon Font"]);
  });

  it("6. an island is sized from its SVG, centred on the box when it is bigger", () => {
    const vector: FigmaNode = { id: "15:2", name: "Notch", type: "VECTOR", absoluteBoundingBox: box(0, 0, 20, 10) };
    const svg = '<svg width="22" height="12" viewBox="0 0 22 12" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M1 1h20" stroke="black" stroke-width="2"/></svg>';
    const r = convert(one(frame("15:1", "Bar", box(0, 0, 20, 10), { type: "COMPONENT", children: [vector] })), { svgs: { "15:2": svg } });
    expect(rule(css(r), ".made-up-bar__notch-picture")).toContain("left: -1px; top: -1px; width: 22px; height: 12px;");
    const path = /src="(assets\/[0-9a-f]{16}\.svg)"/.exec(body(r))![1]!;
    expect(file(r, path)).toContain("<path");
  });

  it("6b. a text's SVG, which Figma scales up to a whole pixel, is drawn at the text's own size and place", () => {
    const place = (rendered: FigmaBox | null, svg: string) => {
      const glyph = text("14:2", "Icon", "\uf004", box(0, 0, 20, 20), { style: { fontFamily: "Icon Font", fontSize: 16 }, absoluteRenderBounds: rendered });
      const r = convert(one(frame("14:1", "Like", box(0, 0, 20, 20), { type: "COMPONENT", children: [glyph] })), { svgs: { "14:2": svg } });
      return rule(css(r), ".made-up-like__icon-picture");
    };
    const svg = (w: number, h: number) => `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg"><path d="M0 0h9v9z"/></svg>`;
    expect(place(box(2.25, 3, 12.5, 10), svg(15, 12))).toContain("left: 2.25px; top: 3px; width: 12.5px; height: 10px;");
    expect(place(box(2.25, 3, 10, 12.5), svg(12, 15))).toContain("left: 2.25px; top: 3px; width: 10px; height: 12.5px;");
    // An SVG of another shape is not the text's ink scaled, so it keeps its own size.
    expect(place(box(2, 3, 10, 10), svg(20, 12))).toContain("width: 20px; height: 12px;");
    expect(place(null, svg(12, 12))).toContain("left: 4px; top: 4px; width: 12px; height: 12px;");
  });

  it("6c. a slice of an ellipse or a ring is a picture island, a whole one is not", () => {
    const arc = (startingAngle: number, endingAngle: number, innerRadius: number): FigmaNode =>
      frame("15:2", "Spinner", box(0, 0, 20, 20), { type: "ELLIPSE", fills: [INK], arcData: { startingAngle, endingAngle, innerRadius } });
    const islands = (node: FigmaNode) => convert(one(frame("15:1", "Bar", box(0, 0, 20, 20), { type: "COMPONENT", children: [node] }))).reports[0]!.islands.map((i) => i.reason);
    expect(islands(arc(0, 2 * Math.PI, 0))).toEqual([]);
    expect(islands(arc(-Math.PI, Math.PI, 0))).toEqual([]);
    expect(islands(arc(0, 2 * Math.PI, 0.8))).toEqual(["arc"]);
    expect(islands(arc(0, 1.5, 0))).toEqual(["arc"]);
  });

  it("6d. a clip that cuts nothing does not cut the frame's own outside gradient stroke", () => {
    const paint = (extra: Partial<FigmaPaint> = {}): FigmaPaint => ({
      type: "GRADIENT_LINEAR", gradientHandlePositions: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }],
      gradientStops: [{ color: { r: 1, g: 1, b: 1, a: 1 }, position: 0 }, { color: { r: 0, g: 0, b: 0, a: 1 }, position: 1 }], ...extra,
    });
    const clipped = (dot: FigmaBox, extra: Partial<FigmaNode> = {}) => rule(css(convert(one(frame("13:1", "Ring", box(0, 0, 40, 40), {
      type: "COMPONENT", clipsContent: true, cornerRadius: 8, strokes: [paint()], strokeWeight: 2, strokeAlign: "OUTSIDE",
      children: [frame("13:2", "Dot", dot, { fills: [INK] })], ...extra,
    })))), ".made-up-ring");
    expect(clipped(box(10, 10, 10, 10))).not.toContain("overflow");
    expect(clipped(box(35, 10, 10, 10))).toContain("overflow: hidden;");
    // In the corner the box holds it and the rounding would cut it.
    expect(clipped(box(0, 0, 10, 10))).toContain("overflow: hidden;");
    expect(clipped(box(10, 10, 10, 10), { strokeAlign: "INSIDE" })).toContain("overflow: hidden;");
    expect(clipped(box(10, 10, 10, 10), { strokes: [INK] })).toContain("overflow: hidden;");
  });

  it("6e. a stroke on some sides only is drawn where Figma puts it", () => {
    const line = (strokeAlign: string) => rule(css(convert(one(frame("13:1", "Tab", box(0, 0, 40, 40), {
      type: "COMPONENT", fills: [INK], strokes: [solid(0, 0, 0)], strokeAlign, individualStrokeWeights: { top: 0, right: 0, bottom: 2, left: 4 },
    })))), ".made-up-tab");
    expect(line("INSIDE")).toContain("box-shadow: inset 0 -2px 0 0 rgb(0 0 0), inset 4px 0 0 0 rgb(0 0 0);");
    expect(line("OUTSIDE")).toContain("box-shadow: 0 2px 0 0 rgb(0 0 0), -4px 0 0 0 rgb(0 0 0);");
    expect(line("CENTER")).toContain("box-shadow: inset 0 -1px 0 0 rgb(0 0 0), inset 2px 0 0 0 rgb(0 0 0), 0 1px 0 0 rgb(0 0 0), -2px 0 0 0 rgb(0 0 0);");
  });

  it("6f. a component and a screen smooth their text as Figma does, and what is inside inherits it", () => {
    const smooth = "-webkit-font-smoothing: antialiased; text-rendering: geometricPrecision;";
    const label = text("19:2", "Label", "Hi", box(0, 0, 20, 20));
    const sheet = css(convert(one(frame("19:1", "Note", box(0, 0, 20, 20), { type: "COMPONENT", children: [label] }))));
    expect(rule(sheet, ".made-up-note")).toContain(smooth);
    expect(rule(sheet, ".made-up-note__label")).not.toContain("smoothing");
    expect(convert(one(frame("19:1", "Page", box(0, 0, 20, 20), { children: [label] }))).screens[0]!.html).toContain(smooth);
  });

  it("7. quotes in a font name or a feature tag cannot end an attribute or a rule", () => {
    const quoted = text("16:2", 'Say "hi"', "hi", box(0, 0, 20, 20), {
      style: { fontFamily: 'Plain Sans"; color: red; x:"', fontSize: 12, opentypeFlags: { 'LIGA"': 0, SS01: 1 } },
    });
    const r = convert(one(frame("16:1", "Q", box(0, 0, 20, 20), { type: "COMPONENT", children: [quoted] })), { fonts: new Set([quoted.style!.fontFamily!]) });
    const sheet = css(r);
    expect(sheet).toContain("font-family: 'Plain Sans color red x', sans-serif;");
    expect(sheet).toContain("font-feature-settings: 'ss01' 1;");
    expect(sheet).not.toContain('"');
  });

  it("8. a node with no paint of its own casts its shadow with drop-shadow", () => {
    const shadow = { type: "DROP_SHADOW", color: { r: 0, g: 0, b: 0, a: 0.5 }, offset: { x: 0, y: 4 }, radius: 8 };
    const bare = frame("17:1", "Float", box(0, 0, 40, 40), { type: "COMPONENT", effects: [shadow], children: [frame("17:2", "Dot", box(0, 0, 10, 10), { fills: [INK] })] });
    expect(rule(css(convert(one(bare))), ".made-up-float")).toContain("filter: drop-shadow(0px 4px 4px rgb(0 0 0 / 0.5));");
  });

  it("9. negative spacing is a negative margin on each item after the first", () => {
    const dots = [0, 1, 2].map((i) => frame(`18:${i + 2}`, "Avatar", box(i * 20, 0, 24, 24), { fills: [INK] }));
    const row = frame("18:1", "Stack", box(0, 0, 64, 24), { type: "COMPONENT", layoutMode: "HORIZONTAL", itemSpacing: -4, children: dots });
    const sheet = css(convert(one(row)));
    expect(rule(sheet, ".made-up-stack__avatar")).not.toContain("margin");
    expect(rule(sheet, ".made-up-stack__avatar-2")).toContain("margin-left: -4px;");
    expect(rule(sheet, ".made-up-stack")).not.toContain("gap");
  });
});

describe("what X5's ten did not have", () => {
  const component = (children: FigmaNode[], extra: Partial<FigmaNode> = {}) =>
    one(frame("20:1", "Thing", box(0, 0, 200, 100), { type: "COMPONENT", children, ...extra }));

  it("wrap is flex-wrap with its own row gap", () => {
    const sheet = css(convert(component([], { layoutMode: "HORIZONTAL", layoutWrap: "WRAP", itemSpacing: 8, counterAxisSpacing: 12 })));
    expect(rule(sheet, ".made-up-thing")).toMatch(/flex-wrap: wrap; row-gap: 12px; align-content: flex-start; column-gap: 8px;/);
  });

  it("GRID is a CSS grid, its children placed by their anchors and spans", () => {
    const cell = frame("20:2", "Cell", box(0, 0, 50, 50), { gridRowAnchorIndex: 1, gridColumnAnchorIndex: 0, gridColumnSpan: 2, layoutSizingHorizontal: "FILL" });
    const sheet = css(convert(component([cell], { layoutMode: "GRID", gridColumnCount: 3, gridRowCount: 2, gridColumnGap: 4, gridRowGap: 6 })));
    expect(rule(sheet, ".made-up-thing")).toContain("display: grid; padding: 0px 0px 0px 0px; grid-template-columns: repeat(3, minmax(0, 1fr)); grid-template-rows: repeat(2, minmax(0, 1fr)); column-gap: 4px; row-gap: 6px;");
    expect(rule(sheet, ".made-up-thing__cell")).toContain("grid-row: 2 / span 1; grid-column: 1 / span 2;");
    expect(rule(sheet, ".made-up-thing__cell")).not.toContain(" width:");
  });

  it("a mask is a picture island of the frame that holds it", () => {
    const mask = frame("20:3", "Mask", box(0, 0, 20, 20), { isMask: true, fills: [INK] });
    const holder = frame("20:2", "Masked", box(0, 0, 20, 20), { children: [mask, frame("20:4", "Photo", box(0, 0, 20, 20))] });
    expect(islandsOf(component([holder]), FONTS)).toEqual(["20:2"]);
  });

  it("a turned leaf is drawn at its own size and turned; a turned frame with paint is a picture", () => {
    const angle = Math.PI / 6;
    const w = 40;
    const h = 10;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const turned = frame("20:2", "Tilt", box(10, 10, w * c + h * s, w * s + h * c), { rotation: angle, fills: [INK] });
    const sheet = css(convert(component([turned])));
    const tilt = rule(sheet, ".made-up-thing__tilt");
    expect(tilt).toContain("width: 40px;");
    expect(tilt).toContain("height: 10px;");
    // Figma's REST API turns clockwise for a positive rotation, as CSS does.
    expect(tilt).toContain(`transform: rotate(${+angle.toFixed(5)}rad);`);
  });

  it("a turned frame is drawn flat: its paint a turned layer under its children, its clip the turned rectangle", () => {
    const angle = Math.PI / 6;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const tilted = frame("20:3", "Card", box(0, 0, 40 * c + 20 * s, 40 * s + 20 * c), {
      rotation: angle, fills: [INK], clipsContent: true,
      children: [frame("20:4", "Chip", box(10, 10, 12 * c + 6 * s, 12 * s + 6 * c), { rotation: 0, fills: [solid(1, 0, 0)] })],
    });
    const r = convert(component([tilted]));
    const sheet = css(r);
    expect(body(r)).toContain('<div class="made-up-thing__card"><div class="made-up-thing__card-paint"></div><div class="made-up-thing__chip">');
    const paint = rule(sheet, ".made-up-thing__card-paint");
    expect(paint).toContain("width: 40px; height: 20px;");
    expect(paint).toContain("background-color: rgb(26 26 26);");
    // Turned clockwise, the card's top right corner meets the right side of its box, 20 px down.
    const corners = /clip-path: polygon\(([^)]*)\)/.exec(rule(sheet, ".made-up-thing__card"))![1]!.split(", ").map((p) => p.split(" ").map(parseFloat));
    expect(corners[1]![0]).toBeCloseTo(40 * c + 20 * s, 1);
    expect(corners[1]![1]).toBeCloseTo(20, 1);
    expect(rule(sheet, ".made-up-thing__card")).not.toContain("background");
    // What it holds turns with it: the chip's own turn is relative to the card.
    expect(rule(sheet, ".made-up-thing__chip")).toMatch(/width: 12px; .*height: 6px;/);
    expect(rule(sheet, ".made-up-thing__chip")).toContain(`rotate(${+angle.toFixed(5)}rad)`);
  });

  it("a turned auto-layout frame, or one turned 45 degrees, is a picture", () => {
    const row = frame("20:3", "Row", box(0, 0, 60, 60), { rotation: 0.3, layoutMode: "HORIZONTAL", children: [frame("20:4", "In", box(0, 0, 5, 5))] });
    const diamond = frame("20:5", "Diamond", box(0, 0, 14, 14), { rotation: Math.PI / 4, fills: [INK] });
    expect(islandsOf(component([row, diamond]), FONTS)).toEqual(["20:3", "20:5"]);
  });

  it("per-corner radii keep each corner", () => {
    expect(rule(css(convert(component([], { rectangleCornerRadii: [1, 2, 3, 4] }))), ".made-up-thing")).toContain("border-radius: 1px 2px 3px 4px;");
  });

  it("a cropped image fill is drawn larger and moved by the crop's offset", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const fill: FigmaPaint = { type: "IMAGE", imageRef: "abc", scaleMode: "STRETCH", imageTransform: [[0.5, 0, 0.25], [0, 0.5, 0.1]] };
    const r = convert(component([], { fills: [fill] }), { images: { abc: png } });
    const thing = rule(css(r), ".made-up-thing");
    expect(thing).toContain("background-size: 400px 200px;");
    expect(thing).toContain("background-position: -100px -20px;");
    expect(thing).toMatch(/url\(assets\/[0-9a-f]{16}\.png\)/);
  });

  it("an image fill that is not a picture is left out and reported", () => {
    const r = convert(component([], { fills: [{ type: "IMAGE", imageRef: "x", scaleMode: "FILL" }] }), { images: { x: new TextEncoder().encode("<html>") } });
    expect(css(r)).not.toContain("url(");
    expect(r.reports[0]!.leftOut).toContain("The picture filling Thing is not a PNG, JPEG, GIF or WebP.");
  });

  it("constraints place a child of a plain frame from the edges they pin", () => {
    const pinned = frame("20:2", "Corner", box(150, 70, 40, 20), { constraints: { horizontal: "RIGHT", vertical: "BOTTOM" } });
    const stretched = frame("20:3", "Wide", box(10, 0, 180, 10), { constraints: { horizontal: "LEFT_RIGHT", vertical: "CENTER" } });
    const scaled = frame("20:4", "Half", box(50, 0, 100, 10), { constraints: { horizontal: "SCALE", vertical: "TOP" } });
    const sheet = css(convert(component([pinned, stretched, scaled])));
    expect(rule(sheet, ".made-up-thing__corner")).toContain("right: 10px; width: 40px; bottom: 10px; height: 20px;");
    expect(rule(sheet, ".made-up-thing__wide")).toContain("left: 10px; right: 10px; top: calc(50% + -50px); height: 10px;");
    expect(rule(sheet, ".made-up-thing__half")).toContain("left: 25%; width: 50%;");
  });

  it("min and max sizes are kept", () => {
    const sheet = css(convert(component([], { minWidth: 80, maxWidth: 320, minHeight: 20 })));
    expect(rule(sheet, ".made-up-thing")).toContain("min-width: 80px; max-width: 320px; min-height: 20px;");
  });

  it("text decoration and case", () => {
    const t = text("20:2", "Caps", "hi", box(0, 0, 20, 20), { style: { fontFamily: "Plain Sans", textDecoration: "UNDERLINE", textCase: "UPPER" } });
    const small = text("20:3", "Small", "hi", box(0, 0, 20, 20), { style: { fontFamily: "Plain Sans", textDecoration: "STRIKETHROUGH", textCase: "SMALL_CAPS" } });
    const sheet = css(convert(component([t, small])));
    expect(rule(sheet, ".made-up-thing__caps")).toContain("text-transform: uppercase; text-decoration: underline;");
    expect(rule(sheet, ".made-up-thing__small")).toContain("font-variant-caps: small-caps; text-decoration: line-through;");
  });

  it("lists become ul and ol, the lines around them stay text", () => {
    const t = text("20:2", "Notes", "Intro\nOne\nTwo\nFirst\nEnd", box(0, 0, 100, 100), { lineTypes: ["NONE", "UNORDERED", "UNORDERED", "ORDERED", "NONE"], lineIndentations: [0, 1, 1, 1, 0] });
    const html = body(convert(component([t])));
    expect(html).toContain('Intro<ul class="made-up-thing__notes-list"><li>One</li><li>Two</li></ul><ol class="made-up-thing__notes-list"><li>First</li></ol>End');
  });

  it("links are kept when they are http, https or mailto, and left as text otherwise", () => {
    const ok = text("20:2", "Site", "Docs", box(0, 0, 40, 20), { style: { fontFamily: "Plain Sans", hyperlink: { type: "URL", url: "https://example.com/a?b=1&c=\"2\"" } } });
    const bad = text("20:3", "Bad", "Run", box(0, 0, 40, 20), { style: { fontFamily: "Plain Sans", hyperlink: { type: "URL", url: "javascript:alert(1)" } } });
    const r = convert(component([ok, bad]));
    expect(body(r)).toContain('<a class="made-up-thing__link" href="https://example.com/a?b=1&amp;c=%222%22">Docs</a>');
    expect(body(r)).not.toContain("javascript");
    expect(r.reports[0]!.leftOut).toContain("A link that is not http, https or mailto is left as plain text.");
  });

  it("styled runs in one text become spans of their own class", () => {
    const t = text("20:2", "Mixed", "ab", box(0, 0, 40, 20), { characterStyleOverrides: [0, 7], styleOverrideTable: { 7: { fontWeight: 700 } } });
    const r = convert(component([t]));
    expect(body(r)).toContain('a<span class="made-up-thing__mixed-run">b</span>');
    expect(rule(css(r), ".made-up-thing__mixed-run")).toContain("font-weight: 700;");
  });
});

describe("safety", () => {
  it("names that try to leave the folder or break markup become plain file, class, slot and component names", () => {
    const evil = '../../../etc/passwd"><script>alert(1)</script>';
    const node = button("30:1", evil, 0, "Go", INK, {
      children: [text("30:2", evil, "</div><script>x()</script>", box(0, 0, 40, 20), { componentPropertyReferences: { characters: `${evil}#1:1` } })],
    });
    const r = convert(one(node));
    for (const path of r.files.keys()) expect(path).toMatch(/^(library\.json|styles\.css|tokens\.json|c\/[a-z0-9-]+\.html|assets\/[0-9a-f]{16}\.(svg|png|jpg|gif|webp))$/);
    const html = body(r);
    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;/div&gt;&lt;script&gt;x()&lt;/script&gt;");
    expect(r.library.components[0]!.name).toMatch(/^[A-Z][A-Za-z0-9]*$/);
    expect(html).toMatch(/<slot name="[a-z0-9-]+">/);
    const parsed = parseFragment(html.trim());
    expect(parsed.childNodes).toHaveLength(1);
  });

  it("a variant name with commas and equals signs stays one axis value data-variant can carry", () => {
    const set = buttonSet();
    set.componentPropertyDefinitions = { "Size, big=yes": { type: "VARIANT" } };
    set.children![0]!.name = "Size, big=yes=a,b";
    set.children![1]!.name = "Size, big=yes=c";
    const r = convert(one(set));
    const props = r.library.components[0]!.properties;
    for (const [axis, values] of Object.entries(props)) for (const t of [axis, ...values]) expect(t).not.toMatch(/[,=]/);
  });

  it("refuses a library id that is not a plain slug", () => {
    expect(() => convertFigma({ nodes: one(buttonSet()), fonts: FONTS, library: { id: "../x", name: "x" } })).toThrow();
  });

  it("an instance's text is escaped in its data-prop", () => {
    const html = convert({ ...one(buttonSet()), ...one(frame("31:1", "S", box(0, 0, 100, 100), {
      children: [instanceOf(buttonSet().children![0]!, "31:2", box(0, 0, 120, 40), { name: "B", componentProperties: { "Label#1:0": { type: "TEXT", value: '"><img src=x onerror=alert(1)>' } } })],
    })) }).screens[0]!.html;
    expect(html).toContain('data-prop-label="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;"');
  });
});

describe("speed", () => {
  it("converts a file of 5,000 nodes in well under a second", () => {
    const rows = Array.from({ length: 1000 }, (_, i) => frame(`40:${i}`, `Row ${i}`, box(0, i * 40, 300, 40), {
      layoutMode: "HORIZONTAL", fills: [solid(1, 1, 1)], strokes: [solid(0, 0, 0, 0.1)], strokeWeight: 1,
      children: [
        text(`41:${i}`, "Title", `Item ${i}`, box(10, i * 40 + 9, 100, 22)),
        text(`42:${i}`, "Detail", "Detail", box(120, i * 40 + 9, 100, 22)),
        frame(`43:${i}`, "Badge", box(240, i * 40 + 10, 20, 20), { cornerRadius: 10, fills: [solid(1, 0, 0)], children: [frame(`44:${i}`, "Dot", box(245, i * 40 + 15, 10, 10), { fills: [INK] })] }),
      ],
    }));
    const big = frame("39:1", "Long list", box(0, 0, 300, 40000), { type: "COMPONENT", children: rows });
    const started = performance.now();
    const r = convert(one(big));
    const ms = performance.now() - started;
    expect(body(r).length).toBeGreaterThan(100_000);
    expect(ms).toBeLessThan(1000);
  });
});

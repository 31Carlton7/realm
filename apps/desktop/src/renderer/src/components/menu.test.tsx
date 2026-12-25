import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Menu, type MenuItem } from "./Menu";
import { useAnchoredPopover } from "./use-anchored-popover";
import { StoreContext, createAppStore } from "../state/store";
import { fakeApi } from "../state/store.test-fakes";
import { exited } from "./popover-exit.test-fakes";

function mount(items: MenuItem[], over: Partial<Parameters<typeof Menu>[0]> = {}) {
  const onClose = vi.fn();
  const r = render(<Menu items={items} onClose={onClose} label="Test menu" {...over} />);
  return { onClose, ...r };
}

const plain = (label: string, onSelect = () => {}): MenuItem => ({ label, onSelect });

describe("Menu placement", () => {
  const rect = (top: number, height: number, left = 100, width = 50) =>
    ({ top, bottom: top + height, left, right: left + width, width, height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

  /** jsdom has no layout, so BOTH rects have to be faked: the anchor's (own property, per element)
   *  and the menu's own (prototype spy, since the element is created inside the portal). A 0-height
   *  menu would make `top = a.top - height - 4` indistinguishable from `top = a.top - 4` — i.e. it
   *  would not test up-placement at all. */
  const MENU_H = 120;
  const anchor = (top = 500, left = 100) => {
    const el = document.createElement("button");
    el.getBoundingClientRect = () => rect(top, 20, left);
    document.body.appendChild(el);
    return { current: el };
  };
  const withMenuHeight = () => {
    const orig = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.classList.contains("menu") ? rect(0, MENU_H, 0, 160) : orig.call(this);
    });
  };
  afterEach(() => vi.restoreAllMocks());

  it("default placement opens below the anchor", () => {
    withMenuHeight();
    mount([plain("A")], { anchorRef: anchor() });
    expect(screen.getByRole("menu").style.top).toBe("524px"); // anchor.bottom + 4
  });

  it("places by its laid-out size, not the smaller one its entrance's scale paints", () => {
    /* THE BUG: a surface measures itself while its scale-in (.97) is still running, and a rect read
       through the transform is 3% small — the model picker opened 15px down over its own chip and
       jumped back under the pointer the next time its content changed size. */
    const orig = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.classList.contains("menu") ? rect(0, MENU_H * 0.97, 0, 160 * 0.97) : orig.call(this);
    });
    const saved = ["offsetHeight", "offsetWidth"].map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)!] as const);
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return (this as HTMLElement).classList.contains("menu") ? MENU_H : 0; } });
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get() { return (this as HTMLElement).classList.contains("menu") ? 160 : 0; } });
    try {
      mount([plain("A")], { anchorRef: anchor(), placement: "up" });
      expect(screen.getByRole("menu").style.top).toBe("376px"); // 500 - 120 - 4, not 500 - 116.4 - 4
    } finally {
      for (const [k, d] of saved) Object.defineProperty(HTMLElement.prototype, k, d);
    }
  });

  it("placement='up' subtracts the menu's own height so it clears the trigger", () => {
    withMenuHeight();
    mount([plain("A")], { anchorRef: anchor(), placement: "up" });
    // 500 - 120 - 4: the menu's BOTTOM sits 4px above the trigger's top. Forgetting the height term
    // yields 496 and the menu covers its own chip.
    expect(screen.getByRole("menu").style.top).toBe("376px");
  });

  /** W2 (Plan 11): the same placement, with browser view rects to avoid. The store carries the
   *  rects; the MENU's own rect is mocked non-zero (a 0×0 menu would make every position "clear"
   *  and the tests hollow — the exact failure a past review caught). jsdom window: 1024×768. */
  describe("browser-rect avoidance (no-overlay)", () => {
    const withRects = (rects: { x: number; y: number; width: number; height: number }[]) => {
      const store = createAppStore(fakeApi());
      rects.forEach((r2, i) => store.getState().setBrowserRect(`b${i}`, r2));
      return store;
    };
    const mountAvoiding = (rects: { x: number; y: number; width: number; height: number }[], over: Partial<Parameters<typeof Menu>[0]>) => {
      render(
        <StoreContext.Provider value={withRects(rects)}>
          <Menu items={[plain("A")]} onClose={() => {}} label="Avoiding menu" {...over} />
        </StoreContext.Provider>);
    };

    it("a menu whose normal below-placement lands in a view flips above instead", () => {
      withMenuHeight();
      mountAvoiding([{ x: 0, y: 330, width: 1024, height: 400 }], { anchorRef: anchor(300) });
      const m = screen.getByRole("menu");
      expect(m.style.top).toBe("176px"); // 300 - 120 - 4: rect-driven flip, not window-driven
      expect(m.style.left).toBe("100px");
      expect(m.style.transformOrigin).toBe("bottom left");
    });

    it("MUTANT: near the bottom edge it must not flip INTO the view above — it slides along the edge", () => {
      withMenuHeight();
      // No room below (window 768); the view covers x0–600 over the whole flip zone. The pre-W2
      // rule would put the menu at (100, 576) — inside the view. It must slide clear instead.
      const view = { x: 0, y: 200, width: 600, height: 560 };
      mountAvoiding([view], { anchorRef: anchor(700) });
      const m = screen.getByRole("menu");
      expect(m.style.left).toBe("606px"); // just past the view's right edge (600 + 6)
      expect(m.style.top).toBe("576px"); // still on the preferred (flipped-up) side of the anchor
      // The placed rect really is clear of the view.
      const left = parseFloat(m.style.left), top = parseFloat(m.style.top);
      const overlaps = left < view.x + view.width && view.x < left + 160 && top < view.y + view.height && view.y < top + 120;
      expect(overlaps).toBe(false);
    });

    it("TWO views: the seam between them is not treated as clear (union, not per-rect)", () => {
      withMenuHeight();
      // Two views tile 200–1024; the only clear column is 0–200. A per-rect slide could land at
      // 446 (right of view 1, "clear" of it) — inside view 2.
      mountAvoiding(
        [{ x: 200, y: 0, width: 400, height: 768 }, { x: 600, y: 0, width: 424, height: 768 }],
        { anchorRef: anchor(300, 400) });
      const m = screen.getByRole("menu");
      expect(m.style.left).toBe("34px"); // 200 - 160 - 6: left of the whole union
    });
  });

  /** §6 wants the 140ms scale-in "origin-aware": the menu has to grow out of the corner it is
   *  anchored to, which means the origin has to follow both `align` and whichever way it flipped. */
  describe("transform-origin follows where the menu actually landed", () => {
    const origin = () => screen.getByRole("menu").style.transformOrigin;

    it("below a left-aligned trigger: grows down from its top-left", () => {
      withMenuHeight();
      mount([plain("A")], { anchorRef: anchor() });
      expect(origin()).toBe("top left");
    });

    it("right-aligned: grows from the right edge, where the trigger is", () => {
      withMenuHeight();
      mount([plain("A")], { anchorRef: anchor(), align: "right" });
      expect(origin()).toBe("top right");
    });

    it("opening upward: grows from the BOTTOM edge — the corner nearest the trigger", () => {
      withMenuHeight();
      mount([plain("A")], { anchorRef: anchor(), placement: "up" });
      expect(origin()).toBe("bottom left");
    });

  });

  /** Appearance's Import menu: a list of installed themes, then "Choose a theme file…" and
   *  "Describe a theme…". The stylesheet's 60vh cap scrolled it while the window had room for every
   *  row, and its last row sat under the dissolve. jsdom window: 1024×768. */
  describe("an anchored menu fits the roomier side of its control", () => {
    it("is capped at the room on the roomier side, not the stylesheet's 60vh", () => {
      withMenuHeight();
      mount([plain("A")], { anchorRef: anchor(500) });
      // Above: 500 - 4 gap - 6 margin = 490. Below: 768 - 6 - 520 - 4 = 238.
      expect(screen.getByRole("menu").style.maxHeight).toBe("490px");
    });

    it("a menu taller than the room below opens whole above, its last row inside the window", () => {
      const TALL = 470; // past 60vh (460.8) and past the 238 below, inside the 490 above
      const orig = Element.prototype.getBoundingClientRect;
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        return this.classList.contains("menu") ? rect(0, TALL, 0, 160) : orig.call(this);
      });
      mount([plain("Choose a theme file…"), plain("Describe a theme…")], { anchorRef: anchor(500) });
      const menu = screen.getByRole("menu");
      const top = parseFloat(menu.style.top);
      expect(top).toBe(500 - TALL - 4);
      expect(top + TALL).toBeLessThanOrEqual(768 - 6);
      expect(TALL).toBeLessThanOrEqual(parseFloat(menu.style.maxHeight));
    });

    it("a menu placed at a point keeps the stylesheet's cap", () => {
      withMenuHeight();
      mount([plain("A")], { at: { x: 40, y: 40 } });
      expect(screen.getByRole("menu").style.maxHeight).toBe("");
    });
  });
});

describe("Menu dismissal by its own trigger (I6)", () => {
  /** The regression: Menu's window pointerdown handler fires on the trigger — which lives outside the
   *  portal — closing the menu just before the trigger's own click reopens it. Net effect for the user:
   *  the menu never dismisses, it flickers and focus ping-pongs. Reproduced as the real event sequence. */
  function Harness() {
    const btn = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    return (
      <>
        <button ref={btn} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>Trigger</button>
        {open && <Menu items={[plain("A")]} onClose={() => setOpen(false)} anchorRef={btn} label="Harness menu" />}
      </>
    );
  }
  /** What a real pointer does: pointerdown (which Menu listens for on window) then click. */
  const press = (el: HTMLElement) => { fireEvent.pointerDown(el); fireEvent.click(el); };
  /** Menu attaches its outside-pointerdown listener on a 0ms timeout (so the opening click doesn't
   *  immediately close it). Without flushing that, this test would pass with the bug still present. */
  const armed = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

  it("a second press on the trigger closes the menu instead of reopening it", async () => {
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Trigger" });
    press(trigger);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await armed();
    press(trigger);
    expect(screen.queryByRole("menu")).toBeNull();
    press(trigger); // and it still opens again afterwards — not stuck closed
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("a pointerdown anywhere else still closes it", async () => {
    render(<Harness />);
    press(screen.getByRole("button", { name: "Trigger" }));
    await armed();
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    // The exit holds it for a beat, so "closed" is asserted on the mark rather than on absence…
    expect(screen.getByRole("menu")).toHaveClass("leave");
    await exited();
    expect(screen.queryByRole("menu")).toBeNull(); // …and then it is really gone
  });
});

/** §6's popover exit. React unmounts a `{open && <Menu/>}` child the instant its parent says so, so
 *  the surface holds ITSELF for the length of the animation and tells the parent afterwards. The
 *  failure mode is a leaked popover — invisible in a screenshot, fatal to the app behind it — so
 *  everything here is about the surface really going away, and about it being harmless while it
 *  has not. */
describe("popover exit (§6)", () => {
  afterEach(() => vi.restoreAllMocks());
  function Harness({ onClose }: { onClose?: () => void } = {}) {
    const btn = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    return (
      <>
        <button ref={btn} onClick={() => setOpen((v) => !v)}>Trigger</button>
        {open && <Menu items={[plain("A")]} onClose={() => { setOpen(false); onClose?.(); }} anchorRef={btn} label="Exit menu" />}
      </>
    );
  }
  /** Opened the way a pointer opens it, because the hook captures its focus-restore target at mount:
   *  a menu that was already open on the first render has nowhere to hand focus back to. */
  /** The hook arms its outside-pointerdown listener on a 0ms timeout, so the opening click cannot
   *  immediately close what it opened. Nothing below reaches that listener until this has run. */
  const listening = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const open = async () => {
    const trigger = screen.getByRole("button", { name: "Trigger" });
    trigger.focus(); fireEvent.click(trigger);
    await listening();
    return trigger;
  };
  /** Select the focused item — the commonest way a menu closes. */
  const select = () => fireEvent.keyDown(screen.getByRole("menu"), { key: "Enter" });

  it("holds the menu for the exit, then removes it — and it is inert and pointer-dead in between", async () => {
    render(<Harness />);
    const trigger = await open();
    select();
    const menu = screen.getByRole("menu");
    expect(menu).toHaveClass("leave");
    // `inert` is what stops a fading menu from being tabbed into, read out, or clicked. Without it
    // the exit would trade a visual nicety for a surface the app behind cannot get past.
    expect(menu).toHaveAttribute("inert");
    // Focus goes home with the gesture, not with the unmount: a keystroke landing on <body> for the
    // length of the exit is exactly the "in the way" this must not be.
    expect(trigger).toHaveFocus();
    await exited();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("leaves nothing behind when it is opened and closed faster than the exit runs", async () => {
    render(<Harness />);
    const trigger = await open();
    for (let i = 0; i < 6; i++) {
      select();
      // A real press is pointerdown then click: the first commits the exit that is still running,
      // the second reopens. Two menus overlapping here — one fading, one arriving — is the leak.
      fireEvent.pointerDown(trigger);
      fireEvent.click(trigger);
      expect(document.querySelectorAll(".menu")).toHaveLength(1);
      await listening();
    }
    select();
    await exited();
    expect(document.querySelectorAll(".menu")).toHaveLength(0);
  });

  it("does not call onClose after the parent has already unmounted it mid-exit", async () => {
    const onClose = vi.fn();
    const { unmount } = render(<Harness onClose={onClose} />);
    await open();
    onClose.mockClear(); // the open itself does not close anything; only what follows counts
    select();
    unmount();
    await exited();
    // The armed timer has to die with the surface; firing it would drive a parent that has moved on.
    expect(onClose).not.toHaveBeenCalled();
  });

  it("under prefers-reduced-motion there is no exit to skip — the menu is gone the same tick", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation((q) =>
      ({ matches: q.includes("prefers-reduced-motion"), media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
    render(<Harness />);
    await open();
    select();
    // Not "instant but still mounted": the global `animation: none` would leave a fully painted,
    // inert menu sitting there for 120ms, which is the opposite of what the preference asks for.
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("one lit row (MN-04)", () => {
  it("a menu a press opened lights no row until the pointer moves; the arrows still start at the first", () => {
    // THE MUTANT: no resting state — the first row lit beside the row under a pointer that never moved.
    fireEvent.pointerDown(document.body);
    mount([plain("Rename"), plain("Archive"), plain("Delete")]);
    const menu = screen.getByRole("menu");
    expect(menu).toHaveAttribute("data-resting");
    expect(screen.getByRole("menuitem", { name: "Rename" })).toHaveFocus();
    fireEvent.pointerMove(screen.getByRole("menuitem", { name: "Delete" }));
    expect(menu).not.toHaveAttribute("data-resting");
    expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveFocus();
  });

  it("a key wakes a resting menu", () => {
    fireEvent.pointerDown(document.body);
    mount([plain("Rename"), plain("Delete")]);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowDown" });
    expect(screen.getByRole("menu")).not.toHaveAttribute("data-resting");
    expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveFocus();
  });

  it("a menu the keyboard opened lights its first row at once", () => {
    fireEvent.keyDown(document.body, { key: "Enter" });
    mount([plain("Rename"), plain("Delete")]);
    expect(screen.getByRole("menu")).not.toHaveAttribute("data-resting");
    expect(screen.getByRole("menuitem", { name: "Rename" })).toHaveFocus();
  });
});

describe("Menu keyboard (U-M10/A-H3)", () => {
  it("focuses the first enabled item on open; ArrowDown/Up cycle with wrap, skipping disabled items", () => {
    mount([
      { label: "First", onSelect: () => {}, disabled: true },
      plain("Second"), plain("Third"),
    ]);
    expect(screen.getByRole("menuitem", { name: "Second" })).toHaveFocus(); // first *enabled*
    fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: "Third" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowDown" }); // wraps past the disabled head
    expect(screen.getByRole("menuitem", { name: "Second" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowUp" }); // wraps backwards
    expect(screen.getByRole("menuitem", { name: "Third" })).toHaveFocus();
  });

  /* A browser gives no focus to an element that is `visibility: hidden`, which is what the menu is
     until it has been placed — and jsdom focuses anything, so this test has to say so itself. THE
     mutant is a focus at mount, before placement: in the app it silently left focus on the trigger,
     and the arrow keys went nowhere. */
  it("moves focus in once it has been placed, which is the first moment it can take focus", () => {
    const realFocus = HTMLElement.prototype.focus;
    const focus = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement, opts?: FocusOptions) {
      for (let el: HTMLElement | null = this; el; el = el.parentElement) if (el.style.visibility === "hidden") return;
      realFocus.call(this, opts);
    });
    try {
      mount([plain("First"), plain("Second")]);
      expect(screen.getByRole("menuitem", { name: "First" })).toHaveFocus();
    } finally { focus.mockRestore(); }
  });

  it("Home/End jump to the first/last enabled item", () => {
    mount([plain("A"), plain("B"), plain("C")]);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "End" });
    expect(screen.getByRole("menuitem", { name: "C" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Home" });
    expect(screen.getByRole("menuitem", { name: "A" })).toHaveFocus();
  });

  it("Enter and Space select the focused item and close the menu", async () => {
    const picked: string[] = [];
    const { onClose } = mount([plain("A", () => picked.push("A")), plain("B", () => picked.push("B"))]);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Enter" });
    expect(picked).toEqual(["B"]);
    await exited(); // the parent is told once the exit has run, not on the keystroke
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowUp" });
    fireEvent.keyDown(screen.getByRole("menu"), { key: " " });
    expect(picked).toEqual(["B", "A"]);
  });

  it("restores focus to the element focused at mount (the trigger) when it closes", () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();
    const { unmount } = mount([plain("A")]);
    expect(screen.getByRole("menuitem", { name: "A" })).toHaveFocus(); // focus moved in
    unmount();
    expect(trigger).toHaveFocus();
    trigger.remove();
  });

  it("returnFocusRef wins over the captured element", () => {
    const other = document.createElement("button");
    document.body.appendChild(other);
    const { unmount } = mount([plain("A")], { returnFocusRef: { current: other } });
    unmount();
    expect(other).toHaveFocus();
    other.remove();
  });

  it("checked items are menuitemcheckbox with aria-checked and an icon check (no ✓ glyph)", () => {
    mount([
      { label: "Dark", checked: true, onSelect: () => {} },
      { label: "Light", checked: false, onSelect: () => {} },
      plain("Plain"),
    ]);
    expect(screen.getByRole("menuitemcheckbox", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("menuitemcheckbox", { name: "Light" })).toHaveAttribute("aria-checked", "false");
    const plainItem = screen.getByRole("menuitem", { name: "Plain" });
    expect(plainItem).not.toHaveAttribute("aria-checked");
    expect(screen.getByRole("menuitemcheckbox", { name: "Dark" }).querySelector("svg")).toBeInTheDocument();
    expect(screen.getByRole("menuitemcheckbox", { name: "Light" }).querySelector("svg")).toBeNull();
  });

});

/**
 * A surface placed at mount against the height it had at mount goes stale the moment its CONTENT
 * changes height — which the icon picker does by ~300px every time you switch its tab, walking the
 * popover off the bottom of the window. `useAnchoredPopover` observes its own box and re-places, so
 * the flip/clamp decision is retaken rather than frozen. Driven through Menu because that is the
 * hook's other consumer: if the primitive regresses, both surfaces do.
 */
describe("a menu with sections", () => {
  const items: MenuItem[] = [
    { kind: "header", label: "Add" },
    { label: "Files…", detail: "Attach to this message", kbd: "⌘U", onSelect: () => {} },
    { label: "Folder…", onSelect: () => {} },
    { kind: "header", label: "Mode" },
    { label: "Build", checked: true, onSelect: () => {} },
    { label: "Plan", checked: false, onSelect: () => {} },
  ];

  it("names a group for each head, from the rows after it to the next head", () => {
    mount(items);
    const groups = screen.getAllByRole("group");
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual(["Add", "Mode"]);
    expect(within(groups[0]!).getAllByRole("menuitem").map((b) => b.querySelector(".menu-label")!.textContent)).toEqual(["Files…", "Folder…"]);
    expect(within(groups[1]!).getAllByRole("menuitemcheckbox")).toHaveLength(2);
  });

  it("is not a stop for the arrows — they walk the rows as one list, across the heads", () => {
    mount(items);
    expect(document.activeElement).toHaveTextContent("Files…");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toHaveAccessibleName("Build");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement).toHaveAccessibleName("Folder…");
  });

  it("gives a row's detail to its description, not its name", () => {
    mount(items);
    const files = screen.getByRole("menuitem", { name: /^Files…/ });
    expect(files).toHaveAccessibleDescription("Attach to this message");
    expect(files).not.toHaveAccessibleName(/Attach/);
  });

  it("lets the pointer move the one highlight the keys move", () => {
    mount(items);
    fireEvent.pointerMove(screen.getByRole("menuitemcheckbox", { name: "Plan" }));
    expect(document.activeElement).toHaveAccessibleName("Plan");
  });
});

describe("anchored surfaces re-place when their own height changes", () => {
  const rect = (top: number, height: number, left = 100, width = 50) =>
    ({ top, bottom: top + height, left, right: left + width, width, height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("re-runs placement on its own resize, flipping above once it no longer fits below", () => {
    let menuH = 100;
    const fire: (() => void)[] = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(cb: () => void) { fire.push(cb); }
      observe() {} unobserve() {} disconnect() {}
    });
    const orig = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.classList.contains("menu") ? rect(0, menuH, 0, 160) : orig.call(this);
    });
    const el = document.createElement("button");
    el.getBoundingClientRect = () => rect(600, 20, 100); // bottom 620, in a 768-tall window
    document.body.appendChild(el);

    mount([plain("A")], { anchorRef: { current: el } });
    expect(screen.getByRole("menu").style.top).toBe("624px"); // 620 + 4: 100px tall still fits below

    // The tab-switch: same surface, three times the content. 624 + 400 runs off the window, and
    // above (600 - 400 - 4) clears — so a re-placement must move it. Frozen placement stays at 624.
    menuH = 400;
    act(() => { for (const cb of fire) cb(); });
    expect(screen.getByRole("menu").style.top).toBe("196px");
  });
});

describe("a surface opened from inside another", () => {
  /** A popover holding a control that opens a menu, as Code review's instructions hold the model
   *  picker: the menu is portalled out of the popover, and anchored to a control inside it. */
  function Popover({ anchorRef, onClose, children }: { anchorRef: RefObject<HTMLElement | null>; onClose: () => void; children: ReactNode }) {
    const ref = useRef<HTMLDivElement>(null);
    useAnchoredPopover({ ref, anchorRef, onClose });
    return createPortal(<div ref={ref} role="dialog" aria-label="Outer popover">{children}</div>, document.body);
  }
  function Nested() {
    const outerBtn = useRef<HTMLButtonElement>(null);
    const innerBtn = useRef<HTMLButtonElement>(null);
    const [outer, setOuter] = useState(false);
    const [inner, setInner] = useState(false);
    return (
      <>
        <button ref={outerBtn} onClick={() => setOuter((o) => !o)}>Outer</button>
        {outer && (
          <Popover anchorRef={outerBtn} onClose={() => setOuter(false)}>
            <button ref={innerBtn} onClick={() => setInner((o) => !o)}>Inner</button>
            {inner && <Menu items={[plain("A"), plain("B")]} anchorRef={innerBtn} onClose={() => setInner(false)} label="Inner menu" />}
          </Popover>
        )}
      </>
    );
  }
  /** Each surface arms its listeners on a 0ms timeout, so the press that opened it cannot close it. */
  const listening = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const openBoth = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Outer" }));
    await listening();
    fireEvent.click(screen.getByRole("button", { name: "Inner" }));
    await listening();
  };

  it("takes a press in the inner surface as a press inside the outer one", async () => {
    // THE MUTANT: only the hook's own element counts as inside — the popover closes under its menu.
    render(<Nested />);
    await openBoth();
    fireEvent.pointerDown(within(screen.getByRole("menu", { name: "Inner menu" })).getByRole("menuitem", { name: "B" }));
    expect(screen.getByRole("dialog", { name: "Outer popover" })).toBeInTheDocument();
    // …and a press outside both still closes both.
    fireEvent.pointerDown(document.body);
    await exited();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("gives Escape to the newest surface, then to the one under it", async () => {
    // THE MUTANT: every surface answering it — in mount order, so the outer went first and took the
    // menu on top of it along.
    render(<Nested />);
    await openBoth();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await exited();
    expect(screen.queryByRole("menu", { name: "Inner menu" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Outer popover" })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Outer popover" })).toBeNull();
  });
});

describe("a row that opens a submenu", () => {
  const grouping = (pick = vi.fn(), other = vi.fn()): MenuItem[] => [
    { kind: "submenu", label: "Group sessions by", value: "Project", items: [
      { label: "Project", checked: true, onSelect: () => {} },
      { label: "Teammate", checked: false, onSelect: pick },
    ] },
    { kind: "separator" },
    plain("New session", other),
  ];
  const submenu = () => screen.queryByRole("menu", { name: "Group sessions by" });

  it("names the choice in force at its end, and says it opens a menu", () => {
    // THE MUTANT: the value left off, so the menu cannot say what the column is grouped by.
    mount(grouping());
    const row = screen.getByRole("menuitem", { name: /^Group sessions by/ });
    expect(row).toHaveAttribute("aria-haspopup", "menu");
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(row.querySelector(".menu-value")).toHaveTextContent("Project");
  });

  it("opens beside it under the pointer, and goes when the pointer moves on to another row", async () => {
    // THE MUTANTS: a submenu only a click opens; one that stays up beside a row it does not belong to.
    mount(grouping());
    const row = screen.getByRole("menuitem", { name: /^Group sessions by/ });
    fireEvent.pointerMove(row);
    expect(submenu()).toBeInTheDocument();
    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(row).toHaveAttribute("data-active");
    // Opened by the pointer, the keyboard stays on the row it opened from.
    expect(row).toHaveFocus();
    fireEvent.pointerMove(screen.getByRole("menuitem", { name: "New session" }));
    expect(submenu()).toBeNull();
    expect(screen.getByRole("menuitem", { name: "New session" })).toHaveFocus();
  });

  it("is a pick in the menu it opened from: the row's action runs and both menus go", async () => {
    // THE MUTANT: the submenu closing alone, leaving the menu it came from up after the choice.
    const pick = vi.fn();
    const { onClose } = mount(grouping(pick));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Group sessions by/ }));
    fireEvent.click(within(submenu()!).getByRole("menuitemcheckbox", { name: "Teammate" }));
    expect(pick).toHaveBeenCalledOnce();
    expect(submenu()).toBeNull();
    await exited();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("takes ArrowRight in and ArrowLeft and Escape back out to its row, leaving the first menu up", async () => {
    // THE MUTANTS: no way into it from the keys; Escape closing both menus at once.
    const { onClose } = mount(grouping());
    const row = screen.getByRole("menuitem", { name: /^Group sessions by/ });
    expect(row).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("menu", { name: "Test menu" }), { key: "ArrowRight" });
    expect(within(submenu()!).getByRole("menuitemcheckbox", { name: "Project" })).toHaveFocus();
    fireEvent.keyDown(submenu()!, { key: "ArrowLeft" });
    await exited();
    expect(submenu()).toBeNull();
    expect(row).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("menu", { name: "Test menu" }), { key: "Enter" });
    expect(submenu()).toBeInTheDocument();
    // A surface listens for Escape from the moment it opens.
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await exited();
    expect(submenu()).toBeNull();
    expect(screen.getByRole("menu", { name: "Test menu" })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("one submenu after another", () => {
  const two = (rows: MenuItem[]): MenuItem[] => [
    { kind: "submenu", label: "Device size", items: rows },
    { kind: "submenu", label: "History", items: [{ label: "Fixture", onSelect: () => {}, disabled: true }] },
  ];
  const menu = (name: string) => screen.queryByRole("menu", { name });
  const open = (name: string) => fireEvent.click(screen.getByRole("menuitem", { name }));

  it.each(["History", "Device size"])("keeps %s up when it opens while Device size is still fading", async (next) => {
    // THE MUTANTS: no key on the submenu, or its row's index for one. React keeps the fading one for the
    // new opening, and its timer then closes what the person just opened.
    mount(two([plain("iPhone")]));
    open("Device size");
    fireEvent.keyDown(menu("Device size")!, { key: "ArrowLeft" });
    open(next);
    await exited();
    expect(menu(next)).toBeInTheDocument();
    expect(menu(next)!.inert).not.toBe(true);
  });

  it("goes back with ArrowLeft from a submenu whose rows are all off, and one Escape then closes the menu", async () => {
    // THE MUTANTS: ArrowLeft asking for a row to be on, in the submenu or in the menu it came from.
    // The submenu stayed, and the next Escape closed it and left the menu up.
    const { onClose } = mount(two([plain("iPhone")]));
    open("History");
    fireEvent.keyDown(menu("History")!, { key: "ArrowLeft" });
    await exited();
    expect(menu("History")).toBeNull();
    open("History");
    fireEvent.keyDown(menu("Test menu")!, { key: "ArrowLeft" });
    await exited();
    expect(menu("History")).toBeNull();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await exited();
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("typing a letter in a menu", () => {
  const type = (key: string) => fireEvent.keyDown(screen.getByRole("menu"), { key });
  afterEach(() => vi.useRealTimers());

  it("jumps to the next row starting with it, cycling and skipping disabled rows", () => {
    // THE MUTANTS: no type-ahead at all; a search that lands on a disabled row; one that never cycles.
    mount([plain("Archive"), { label: "Branch", onSelect: () => {}, disabled: true }, plain("Back"), plain("Copy"), plain("Banner")]);
    expect(screen.getByRole("menuitem", { name: "Archive" })).toHaveFocus();
    type("b");
    expect(screen.getByRole("menuitem", { name: "Back" })).toHaveFocus();
    vi.useFakeTimers();
    vi.advanceTimersByTime(1100);
    type("B");
    expect(screen.getByRole("menuitem", { name: "Banner" })).toHaveFocus();
    vi.advanceTimersByTime(1100);
    type("b");
    expect(screen.getByRole("menuitem", { name: "Back" })).toHaveFocus();
  });

  it("reads letters typed quickly as one prefix, and Space as part of it while typing", () => {
    vi.useFakeTimers();
    const picked: string[] = [];
    mount([plain("Copy path"), plain("Copy link", () => picked.push("link")), plain("Close")]);
    for (const key of ["c", "o", "p", "y", " ", "l"]) type(key);
    expect(screen.getByRole("menuitem", { name: "Copy link" })).toHaveFocus();
    expect(picked).toEqual([]);
    vi.advanceTimersByTime(1100);
    type(" ");
    expect(picked).toEqual(["link"]);
  });
});

describe("rows only the person may press", () => {
  it("carries data-no-agent on noAgent rows and danger rows, and nowhere else", () => {
    // THE MUTANT: the danger default dropped, so an agent could press Delete through app_act.
    mount([
      plain("Rename"),
      { label: "Grant access", onSelect: () => {}, noAgent: "grant" },
      { label: "Delete", onSelect: () => {}, danger: true },
    ]);
    expect(screen.getByRole("menuitem", { name: "Rename" })).not.toHaveAttribute("data-no-agent");
    expect(screen.getByRole("menuitem", { name: "Grant access" })).toHaveAttribute("data-no-agent", "grant");
    expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveAttribute("data-no-agent");
  });

  it("marks rows inside a submenu, which is portalled away from the row that opened it", () => {
    mount([{ kind: "submenu", label: "Share with", items: [
      { label: "School", onSelect: () => {}, noAgent: "share" },
      plain("Nobody"),
    ] }]);
    fireEvent.click(screen.getByRole("menuitem", { name: /^Share with/ }));
    const sub = screen.getByRole("menu", { name: "Share with" });
    expect(within(sub).getByRole("menuitem", { name: "School" })).toHaveAttribute("data-no-agent", "share");
    expect(within(sub).getByRole("menuitem", { name: "Nobody" })).not.toHaveAttribute("data-no-agent");
  });

  it("leaves focus on the mark when a typed letter lands there, so a key press is refused too", () => {
    mount([plain("Rename"), { label: "Delete", onSelect: () => {}, danger: true }]);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "d" });
    expect(document.activeElement?.closest("[data-no-agent]")).not.toBeNull();
  });
});

describe("a menu when the window loses focus", () => {
  it("closes, as a click into a web page or another app takes focus from the window", async () => {
    const { onClose } = mount([plain("A")]);
    act(() => { window.dispatchEvent(new Event("blur")); });
    await exited();
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("a press in a browser pane's page", () => {
  it("closes the menu, as a press anywhere outside it does: the window's page never hears it, main says so", async () => {
    // THE MUTANT: listen only for presses in the window's page. A click into the site leaves the menu up.
    const pressed = new Set<() => void>();
    vi.stubGlobal("realm", { ...window.realm, onPagePressed: (cb: () => void) => { pressed.add(cb); return () => pressed.delete(cb); } });
    const { onClose, unmount } = mount([plain("Copy")]);
    expect(pressed.size).toBe(1);
    act(() => { for (const cb of pressed) cb(); });
    await exited();
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();
    expect(pressed.size).toBe(0);
    vi.unstubAllGlobals();
  });
});

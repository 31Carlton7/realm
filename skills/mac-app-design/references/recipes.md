# Recipes

Each block is the rule as it stands in the app this system was worked out on. The class names
are that app's; rename them, keep the values. Every value named
`--something` is in `theme/mac.css`.

## 1. The window (Electron main process)

```ts
new BrowserWindow({
  width: 1280, height: 820, minWidth: 900, minHeight: 600,
  // The lights are 14px across (measured on macOS 27), so y:23 puts their middle 30px down: the
  // middle of the panel's 44px head row, which starts 8px down. x:20 is where the sidebar's icons
  // start (12px of list, 8px of row).
  titleBarStyle: "hiddenInset", trafficLightPosition: { x: 20, y: 23 },
  vibrancy: "sidebar", backgroundColor: "#00000000",
});
```

The page stays transparent (`html`, `body`, the app root) so the material shows through the sidebar.
What is read sits on one panel, inset from the window's top, right and bottom:

```css
.app { display: flex; height: 100%; background: transparent; overflow: clip; }
.sidebar { width: var(--sidebar-w); flex: none; display: flex; flex-direction: column; min-height: 0;
  background: var(--sidebar-ground); -webkit-app-region: drag; }
.sidebar button, .sidebar input, .sidebar a { -webkit-app-region: no-drag; }
.sb-head, .col-head { flex: none; height: 44px; -webkit-app-region: drag; }
.sb-head { height: 52px; }
.main { flex: 1; min-width: 0; display: flex; margin: var(--panel-inset) var(--panel-inset) var(--panel-inset) 0; overflow: clip;
  border-radius: var(--r-panel); corner-shape: squircle; background: var(--rl-panel); box-shadow: var(--panel-ring), var(--panel-shadow); }
.col { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.col-list { width: 340px; flex: none; }
.col-reader { flex: 1; background: var(--rl-raised); border-left: var(--hairline-w) solid var(--divider); }
.col-reader { outline: none; }
```

## 2. A head drags the window, so its controls are named out of the drag

The window takes every press inside a part that drags it before the page sees it. A scripted click
(`el.click()`, CDP) never meets that, so tests pass while the real button is dead. One rule, and a
check that asks which controls on screen still lie in a drag region (`checks.md`).

```css
*, ::before, ::after { -webkit-app-region: initial; }
.col-head :is(button, select, input, textarea, label, a) { -webkit-app-region: no-drag; }
```

## 3. Glass that really blurs

In the page's shell, once:

```html
<svg width="0" height="0" aria-hidden="true" style="position: absolute">
  <filter id="glass-solid" color-interpolation-filters="sRGB" x="0" y="0" width="1" height="1">
    <feComponentTransfer><feFuncA type="linear" slope="4" /></feComponentTransfer>
  </filter>
</svg>
```

Why: the panel under a control is partly see-through (66%), so a plain `backdrop-filter: blur()` of
it is see-through too, and it is laid over the sharp words instead of replacing them. The words stay
readable. The filter makes the blurred copy solid wherever the page drew anything, and leaves it
clear where the page is clear, so the window's material still shows there. On an opaque ground (a
web page) leave the `url()` step out: Safari may drop a backdrop-filter that names an SVG filter.

The tokens (dark; the light face and the reduced-transparency and more-contrast forms are in
`theme/mac.css`):

```css
--glass-tint: rgb(84 84 92 / 0.42);
--glass-tint-hover: rgb(108 108 118 / 0.5);
--glass-tint-press: rgb(130 130 140 / 0.58);
--glass-blur: blur(24px) url(#glass-solid) saturate(190%) brightness(1.12);
--glass-sheen: linear-gradient(to bottom, rgb(255 255 255 / 0.16), rgb(255 255 255 / 0.02) 46%, rgb(255 255 255 / 0.07));
--glass-edge: inset 0 0.5px 0 rgb(255 255 255 / 0.42), inset 0 -0.5px 0 rgb(255 255 255 / 0.14), inset 0 0 0 0.5px rgb(255 255 255 / 0.1), inset 0 -3px 5px -3px rgb(0 0 0 / 0.3);
--glass-shadow: 0 0 0 0.5px rgb(0 0 0 / 0.36), 0 1px 2px rgb(0 0 0 / 0.22), 0 6px 16px rgb(0 0 0 / 0.2);
```

The rule: every button in a column's head, the segmented control, and (below) the search field.

```css
.seg, .col-head :is(.btn, .icon-btn) {
  --fill: var(--glass-tint); background: var(--glass-sheen), var(--fill);
  backdrop-filter: var(--glass-blur); box-shadow: var(--glass-edge), var(--glass-shadow); }
.col-head .icon-btn, .col-head .btn:not(.primary, .destructive) { color: var(--rl-text-bright); }
.col-head .icon-btn:hover:not(:disabled), .col-head .btn:not(.primary, .destructive):hover:not(:disabled) { --fill: var(--glass-tint-hover); }
.col-head .icon-btn:active:not(:disabled), .col-head .btn:not(.primary, .destructive):active:not(:disabled) { --fill: var(--glass-tint-press); background: var(--glass-sheen), var(--fill); }
.col-head .icon-btn:disabled { color: var(--rl-text-faint); }
.col-head .btn.primary:not(:disabled) { --fill: var(--rl-accent-fill); }
.col-head .btn.primary:hover:not(:disabled) { --fill: var(--rl-accent-fill-hover); }
.col-head .btn.primary:active:not(:disabled) { --fill: var(--rl-accent-press); }
.col-head .btn.primary:disabled { --fill: var(--glass-tint); box-shadow: var(--glass-edge), var(--glass-shadow); }
.col-head .btn.primary:disabled[aria-busy="true"] { --fill: var(--rl-accent-fill); }
:is(.sheet, .toast, .rev-reading) .seg { background: var(--fill-3); backdrop-filter: none; box-shadow: none; }
```

A search or filter field is the same glass, a true capsule, with its glyph above the glass layer:

```css
.search-field {
  --search-h: 30px;
  width: 100%; min-width: 0; height: var(--search-h); padding: 0 12px;
  border: none; border-radius: calc(var(--search-h) * var(--sq-ratio-ctl)); corner-shape: squircle;
  background: var(--field); color: var(--rl-text-bright); font: inherit; font-size: 13px; outline: none;
}
.search-field::placeholder { color: var(--rl-text-faint); }
.search-field:focus { box-shadow: var(--focus-ring-field); }
.lib-search { flex: none; position: relative; display: block; padding: 4px 10px; }
.lib-search > svg { position: absolute; z-index: 1; left: 22px; top: 50%; translate: 0 -50%; color: var(--rl-text-faint); pointer-events: none; }
.lib-search > .search-field { padding-left: 34px; }
.lib-search > .search-field { border-radius: var(--r-pill); corner-shape: round; background: var(--glass-sheen), var(--glass-tint); backdrop-filter: var(--glass-blur);
  box-shadow: var(--glass-edge), var(--glass-shadow); }
.lib-search > .search-field:focus { box-shadow: var(--glass-edge), var(--glass-shadow), var(--focus-ring-field); }
```

## 4. A card's glass, and the chosen row

No blur: nothing passes behind a card, and a blurred layer per card is hundreds of layers in a long
grid. The face, the edge and the lift only, much fainter than a control's.

```css
--card-glass: linear-gradient(to bottom, rgb(255 255 255 / 0.075), rgb(255 255 255 / 0.03) 60%, rgb(255 255 255 / 0.045));
--card-glass-hover: linear-gradient(to bottom, rgb(255 255 255 / 0.11), rgb(255 255 255 / 0.055) 60%, rgb(255 255 255 / 0.07));
--card-glass-edge: inset 0 0.5px 0 rgb(255 255 255 / 0.2), inset 0 -0.5px 0 rgb(255 255 255 / 0.06), inset 0 0 0 0.5px rgb(255 255 255 / 0.06);
--card-glass-shadow: 0 0 0 0.5px rgb(0 0 0 / 0.28), 0 1px 2px rgb(0 0 0 / 0.14), 0 5px 14px rgb(0 0 0 / 0.12);
--card-glass-shadow-hover: 0 0 0 0.5px rgb(0 0 0 / 0.3), 0 2px 4px rgb(0 0 0 / 0.16), 0 12px 24px rgb(0 0 0 / 0.2);
```

```css
.lib-cards { flex: 1; min-height: 0; overflow-y: auto; list-style: none; margin: 0; padding: 4px 16px 24px;
  display: grid; grid-template-columns: repeat(auto-fill, minmax(224px, 1fr)); align-content: start; gap: 12px;
  --fade-top-h: 12px; --fade-h: 34px; scroll-padding-block: 12px 34px; }
.lib-cards > li { display: flex; min-width: 0; }
.lib-card { flex: 1; min-width: 0; display: flex; flex-direction: column; padding: 16px; text-align: left;
  border-radius: var(--r-card); corner-shape: squircle; background: var(--card-glass); box-shadow: var(--card-glass-edge), var(--card-glass-shadow);
  transition: translate var(--dur-move) var(--spring), box-shadow var(--dur-hover) ease, scale var(--dur-press) var(--ease-out-strong); }
.lib-card:hover { background: var(--card-glass-hover); translate: 0 -1px; box-shadow: var(--card-glass-edge), var(--card-glass-shadow-hover); }
.lib-card:active { scale: 0.98; translate: none; box-shadow: var(--card-glass-edge), var(--card-glass-shadow); }
```

The chosen row of a list is that card in the accent's tint. The tint is laid as a one-colour picture,
because only the last layer of a background may be a colour:

```css
.lib-rows { flex: 1; min-height: 0; overflow-y: auto; list-style: none; margin: 0; padding: 4px 10px 24px;
  display: flex; flex-direction: column; gap: 4px; outline: none; --fade-top-h: 12px; --fade-h: 34px; scroll-padding-block: 12px 34px; }
.lib-row { flex: none; display: flex; flex-direction: column; gap: 2px; padding: 11px 12px 12px; border-radius: var(--r-row); corner-shape: squircle;
  transition: background-color var(--dur-hover) ease; }
.lib-row:hover:not([data-selected]) { background: var(--rl-hover); }
.lib-row[data-selected] { background: linear-gradient(var(--row-selected), var(--row-selected)), var(--card-glass); box-shadow: var(--card-glass-edge), var(--card-glass-shadow); }
.lib-rows:focus-visible .lib-row[data-selected] { box-shadow: inset 0 0 0 2px var(--rl-accent), var(--card-glass-shadow); }
.lib-row-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
.lib-row-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 13px; line-height: 18px; font-weight: var(--fw-title); color: var(--rl-text-bright); }
.lib-row-line { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; line-height: 16px; color: var(--rl-text-dim); }
.lib-row-foot { display: flex; align-items: center; gap: 6px; min-width: 0; margin-top: 4px; font-size: 11px; line-height: 14px; color: var(--rl-text-faint); font-variant-numeric: tabular-nums; }
```

## 5. Buttons, and the press

Capsules 28px tall; an icon button is a 28px circle; both give under a press on the way down.

```css
.icon-btn { position: relative; display: grid; place-items: center; width: 28px; --btn-h: 28px; height: var(--btn-h); border-radius: 50%; color: var(--rl-text-dim); }
.icon-btn::after { content: ""; position: absolute; inset: -6px; }
.btn { position: relative; --btn-h: 28px; height: var(--btn-h); padding: 0 13px; border-radius: var(--r-pill); border: none; font-size: 13px; font-weight: var(--fw-medium);
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  flex-shrink: 0; white-space: nowrap;
  --fill: var(--fill-3); background: var(--fill); }
.btn::after { content: ""; position: absolute; inset: -5px 0; }
.btn.primary { --fill: var(--rl-accent-fill); color: var(--rl-accent-contrast); box-shadow: var(--fill-bevel); }
.btn, .icon-btn { transition: background-color var(--dur-hover) ease, color var(--dur-hover) ease, scale var(--dur-press) var(--ease-out-strong); }
:is(.btn, .icon-btn):active:not(:disabled) { scale: 0.97; }
```

## 6. The segmented control: one thumb that slides

```css
.seg { position: relative; display: inline-grid; grid-auto-flow: column; grid-auto-columns: 1fr; margin: 0; padding: 2px; border: none;
  border-radius: var(--r-pill); --n: 2; --at: 0; }
.seg:has(.seg-opt:nth-child(3)) { --n: 3; }
.seg:has(.seg-opt:nth-child(2)[data-selected]) { --at: 1; }
.seg:has(.seg-opt:nth-child(3)[data-selected]) { --at: 2; }
.seg::before { content: ""; position: absolute; top: 2px; bottom: 2px; left: 2px; width: calc((100% - 4px) / var(--n));
  border-radius: var(--r-pill); background: var(--seg-thumb); box-shadow: var(--seg-thumb-shadow);
  translate: calc(var(--at) * 100%) 0; transition: translate var(--dur-move) var(--spring), scale var(--dur-press) var(--ease-out-strong); }
.seg:has(.seg-opt:active)::before { scale: 0.96; }
.seg-opt { position: relative; padding: 4px 12px; font-size: 12px; line-height: 16px; font-weight: var(--fw-medium); color: var(--rl-text-dim);
  white-space: nowrap; text-align: center; cursor: pointer; transition: color var(--dur-hover) ease; }
.seg-opt::after { content: ""; position: absolute; inset: -2px 0; }
.seg-opt input { position: absolute; opacity: 0; pointer-events: none; }
.seg-opt:hover, .seg-opt[data-selected] { color: var(--rl-text-bright); }
.seg-opt:has(input:focus-visible) { outline: 1.5px solid var(--rl-accent); outline-offset: -1.5px; border-radius: var(--r-pill); }
```

```html
<div class="seg" role="radiogroup" aria-label="Show">
  <label class="seg-opt" data-selected><input type="radio" name="view" checked>Transcript</label>
  <label class="seg-opt"><input type="radio" name="view">Context</label>
</div>
```

A choice between tools is the same control with each tool's own mark in its segment;
a native `<select>` cannot draw a mark in an option.

## 7. The switch

```css
.switch {
  appearance: none; flex: none; position: relative; width: 38px; height: 22px; margin: 0; border-radius: var(--r-pill);
  background: var(--switch-off); box-shadow: inset 0 0 0 0.5px rgb(0 0 0 / 0.06), inset 0 1px 2px rgb(0 0 0 / 0.08);
  transition: background-color 220ms var(--ease-out-strong);
}
.switch::after {
  content: ""; position: absolute; top: 2px; left: 2px; width: 18px; height: 18px; border-radius: var(--r-pill);
  background: #fff; box-shadow: var(--knob-shadow);
  transition: translate 340ms var(--spring-throw), width 180ms var(--ease-out-strong);
}
.switch:checked { background: var(--rl-accent); }
.switch:checked::after { translate: 16px 0; }
.switch:active:not(:disabled)::after { width: 22px; }
.switch:checked:active:not(:disabled)::after { translate: 12px 0; }
.switch:focus-visible { outline: 3px solid color-mix(in srgb, var(--rl-accent) 45%, transparent); outline-offset: 1px; }
.switch:disabled { opacity: .45; cursor: default; }
```

## 8. Motion

```css
--spring-smooth: linear(0, 0.01 2%, 0.036 4%, 0.074 6%, 0.12 8%, 0.171 10%, 0.252 13%, 0.333 16%, 0.437 20%, 0.532 24%, 0.615 28%, 0.703 33%, 0.773 38%, 0.838 44%, 0.885 50%, 0.924 57%, 0.953 65%, 0.973 74%, 0.987 85%, 1);
--spring: var(--spring-smooth);          /* things that move: no overshoot */
--spring-throw: /* in mac.css */;        /* only what a press throws: the switch's knob */
--dur-hover: 180ms; --dur-press: 120ms; --dur-move: 320ms;
--ease-out-strong: cubic-bezier(0.23, 1, 0.32, 1);

@keyframes mac-rise { from { opacity: 0; translate: 0 6px; } }
@keyframes mac-row { from { opacity: 0; translate: 0 4px; } }
/* Glass does not fade in: it comes into focus, growing the last of the way as it does. */
@keyframes glass-arrive { from { opacity: 0; scale: 0.9; filter: blur(6px); } }
/* `backwards`, never `both`, on anything glass sits over or is: an arrival held after it ends keeps a
   layer of its own, and glass over that layer blurs nothing of it. */
:is(.seg, .col-head :is(.btn, .icon-btn)) { animation: glass-arrive 260ms var(--spring) backwards; }
```

The first twelve rows or cards arrive 16ms apart, once; all arrivals are off under
`prefers-reduced-motion`.

## 9. The accent follows the Mac

Main process: `systemPreferences.getAccentColor()` at start, and the system's own notification for a
change (Electron's `accent-color-changed` is not sent on a Mac):

```ts
const systemAccent = (): string => `#${systemPreferences.getAccentColor().slice(0, 6)}`;
systemPreferences.subscribeNotification("AppleColorPreferencesChangedNotification", () => {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send("appearance:system-accent", systemAccent());
});
```

The page sets that one colour as `--accent-base` on the root (`theme/useTheme.ts`), and every
shade is derived in CSS (`theme/mac.css`): the ink is brought up on dark and down on light, a
fill is deepened until white reads on it, and a pale colour (yellow) keeps itself and takes a dark
label.

```css
--accent-is-pale: clamp(0, (l - 0.8) * 1000, 1);
--accent-fill: oklch(from var(--accent-base) calc(min(l, 0.62) + var(--accent-is-pale) * (l - min(l, 0.62))) c h);
--on-accent: oklch(from var(--accent-base) calc(1 - var(--accent-is-pale) * 0.76) 0 0);
--accent-ink: oklch(from var(--accent-base) max(l, 0.74) c h);   /* dark; min(l, 0.52) on light */
--accent-tint: rgb(from var(--accent-base) r g b / 0.22);        /* dark; 0.14 on light */
--row-selected: rgb(from var(--accent-base) r g b / 0.24);       /* dark; 0.14 on light */
```

## 10. A settings card and its rows; a card that says something

```css
.look-card { display: flex; flex-direction: column; border-radius: var(--r-card); corner-shape: squircle; background: var(--rl-card); }
.look-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 52px; padding: 10px 16px; }
.look-row + .look-row { border-top: var(--hairline-w) solid var(--rl-line); }
.look-name { font-size: 13px; line-height: 18px; color: var(--rl-text-bright); }
.look-swatches { display: flex; align-items: center; gap: 8px; }
.look-swatch { position: relative; flex: none; display: grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; cursor: pointer;
  background: var(--swatch); box-shadow: inset 0 0 0 0.5px rgb(0 0 0 / 0.14);
  transition: scale var(--dur-press) var(--ease-out-strong); }
.look-swatch::after { content: ""; position: absolute; inset: -4px; border-radius: 50%; }
.look-swatch[data-selected]::after, .look-swatch:has(input:focus-visible)::after { border: 2px solid var(--accent); }
```

The swatch's ring is set off by a whole 4px. At 4.5px it rounded to one side on a display with one
pixel to the point and looked off centre.

```css
.rev-reading { flex: none; display: flex; flex-direction: column; gap: 12px; margin: 4px 10px 10px; padding: 14px 16px; border-radius: var(--r-card); corner-shape: squircle;
  background: linear-gradient(to bottom right, var(--accent-tint), transparent 140%), var(--rl-card); }
.rev-reading-text { display: flex; flex-direction: column; gap: 2px; }
.rev-reading-title { margin: 0; font-size: 13px; line-height: 18px; font-weight: var(--fw-title); color: var(--rl-text-bright); }
.rev-reading-line { margin: 0; font-size: 12px; line-height: 16px; color: var(--rl-text-dim); text-wrap: pretty; font-variant-numeric: tabular-nums; }
.rev-reading-acts { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
.rev-reading-acts > .runner-picker { margin-right: auto; }
.runner-picker > .seg-opt { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
```

## 11. The landing page

The parts that are easy to get wrong:

```css
/* Centred by its margins, not by `left: 50%`: that holds a fixed bar to half the window's width,
   and its words run out of it on anything narrower than twice the bar. */
.nav { position: fixed; z-index: 10; top: 14px; inset-inline: 0; width: max-content; max-width: calc(100% - 24px); margin-inline: auto; }

/* A picture of the window: the capture is of the page alone, so the frame is drawn here and its
   measures scale with the picture (1280 points wide). */
.window-wrap { container-type: inline-size; }
.window { --pt: calc(100cqw / 1280); position: relative; overflow: hidden; border-radius: calc(18 * var(--pt)); corner-shape: squircle; }
.lights { position: absolute; top: calc(24 * var(--pt)); left: calc(20 * var(--pt)); display: flex; gap: calc(8 * var(--pt)); }

/* On a phone a whole window is too small to read: show it nearly twice the size from its left edge
   and let the body clip the rest. */
@media (max-width: 600px) { .window { --pt: calc(185cqw / 1280); width: 185%; } }
```

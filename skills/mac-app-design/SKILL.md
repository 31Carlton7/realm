---
name: mac-app-design
description: A macOS app design system for apps built in web tech (Electron, Tauri) and their landing pages. The window's own material with one inset panel, the system's type and colours, an accent that follows the Mac, squircles, one spring, CSS Liquid Glass that really blurs (controls, search fields, light glass cards and the chosen row), logos wherever a source is named, alignment to the point, and the hidden-window checks that catch what pictures and scripted clicks miss. Use when building, restyling or reviewing a Mac app's interface or its landing page, when asked to make something feel macOS native, Apple designed or liquid glass, and when glass does not blur, something is a pixel off, or a button in a title bar does nothing.
---

# The Mac app design system

A Mac app drawn by a web page should be taken for a Mac app. This is a system that got there on a
shipped Electron app, with its values, its rules and the mistakes that cost time.

- `references/recipes.md`: each part as the rule that draws it, ready to lift.
- `references/checks.md`: how the look is proven.
- `references/theme/`: the values. `mac.css` holds every one; `tokens.css`, `accent.ts` and
  `useTheme.ts` are what feed it.
- `references/checks/`: the hidden-window harness (`live-app.mjs`) and the glass check
  (`glass-live.mjs`), written against that app's folders: change the paths at the top of each.

Use a name from `mac.css` before writing a number. Never write a radius, a colour or a duration as a
literal in a component.

## The bar

Expect to be judged by eye, on the real window, with screenshots sent back with a line drawn on
them. What came back while this system was built, in the reviewer's words where they are short:

- "this needs to all be aligned": a thing one point off another on the same line.
- "border radii on the cards needs to be increased", and padding "where everything feels clustered".
- "most buttons up there should be liquid glass", search and filter bars too.
- Glass that left the words under it sharp. It has to blur them past reading.
- Two cards side by side of different heights. Text wrapping in a narrow box beside a control.
- A square picker beside capsule buttons. A flat button beside a glass one.
- A plain name where a logo belongs: show the agent's, the model's or the server's own mark
  wherever one is named, in lists, headings, readers and pickers.
- Information in the wrong place: version and paths belong in Settings, not under the sidebar.

Feedback like this comes one spot at a time and means all of them: **when someone points at one
control, fix every control like it, and write the rule down.** Keep it light: glass on cards was
asked for "but keep it pretty light", and a star and its tile came off a card that had been asked
to have "more color".

## The window

- The whole window is the system's material (`vibrancy: "sidebar"`, a transparent page). The sidebar
  sits bare on it. What is read sits on one panel, 8px in from the top, right and bottom, with a
  16px continuous corner, 66% opaque on dark and 62% on light.
- Three columns: a 280px sidebar, a 340px list, the reader taking the rest, a hairline between list
  and reader. The sidebar's top rows choose the section; under a rule, that section's own rows.
- The top row is one line. The traffic lights' middle is the middle of the panel's 44px head (30px
  down: `trafficLightPosition { x: 20, y: 23 }` for the 14px lights of macOS 26 and later) and their
  left edge is the sidebar icons'. A list's title starts where its rows' words start (22px), and the
  last button of its head ends where the rows' ground ends (10px).
- A head drags the window, so every control in one is named out of the drag by one rule
  (recipes 2). This is the bug that makes a title-bar button do nothing.
- Nothing translucent is stacked on something translucent of the same weight. A sheet, a menu and a
  toast are a thicker material of their own.

## Type

The system face at the Mac's sizes: 13px for chrome and rows, 11 to 12px for a row's second and
third lines, 14px for prose, 26px bold for a page's title. No tracking added except -0.02em on a
page title. Weight makes the hierarchy before size does. Monospace is the system's, for paths,
commands and code. Tabular numbers wherever numbers line up.

## Colour

- Text is the system's label colours (`--ink`, `--ink-2`, `--ink-3`), part see-through on purpose.
  A control or a card is drawn with a system fill (`--fill-1` to `--fill-4`), never a border.
- **The accent is the Mac's own** until the person picks one of its eight or their own. The app
  hands the stylesheet one colour, `--accent-base`, and every shade is derived from it in CSS
  (recipes 9), so any colour works: ink brought up on dark and down on light, a fill deepened until
  white reads on it, a pale colour keeping itself under a dark label.
- The accent is for state and action only: a primary button, the chosen row, a link, a focus ring,
  a switch that is on, a count that wants attention. Never decoration.
- Green, orange and red mean fixed, needs a look and gone, whatever the accent is.
- Both faces are designed, and `prefers-reduced-transparency` and `prefers-contrast: more` each get
  their own values. Check light and dark before calling a screen done.

## Shape

- Every corner is a squircle (`corner-shape: squircle`): 11px a field, 14px a list row or a block
  of code, 18px a card, 16px the panel, 22px a sheet. A squircle reads tighter than a circle of the
  same radius, so these are a step larger than the round corner they stand for.
- A button, a chip, a search field and a segmented control are capsules. On a capsule say
  `corner-shape: round`: a squircle at a huge radius is not a capsule.
- An icon button is a 28px circle. A control is 28px tall and a sidebar row 30px: a pointer's sizes.
- A card groups a few lines on a ground of its own: 18px corner, at least 14px of padding, 16px at
  its sides. A list row: 14px corner, 11px 12px 12px padding, 4px between rows.
- Cards side by side are equal columns that reflow, 12px apart, the cards of a row one height
  (subgrid when their parts must share lines).

## Motion

- A press is answered on the way down: a button gives (`scale: 0.97`), a card `0.98`, a switch's
  knob stretches toward where it is going, a segment's thumb gives before it slides.
- One spring for what moves, critically damped; a second, with a little overshoot, only for what a
  press throws. A column, a page and the first twelve rows each arrive once, a short way. Nothing
  loops and nothing is waited for. Off under `prefers-reduced-motion`.
- Glass does not fade in. It comes into focus: blur and scale together.

## Glass

Native Liquid Glass cannot be placed per control in Electron (no API; as of November 2026), so the
page draws it. The recipe is a tint, a blur of what is behind, a sheen on the face, light on the
top and bottom edges, and a shadow that lifts it (recipes 3).

- **What is glass:** every button in a column's head, worded or not; the segmented control; a
  search or filter field. A reader's bar is a head the page scrolls under.
- **Make the blur solid before tinting it** (`url(#glass-solid)`) whenever the ground under it is
  see-through. Otherwise the blurred copy is see-through too and the sharp words show past it.
- **A card is glass lightly:** the face, the edge and a soft lift, much fainter, and **no blur**.
  Nothing passes behind a card, and a blur per card is hundreds of layers. The chosen row of a list
  is the same card in the accent's tint.
- Glass is never laid on glass, nor on a card: there a control goes back to a plain fill.
- A filled button in a head keeps its colour under the same sheen and edge.
- On a web page with an opaque ground, leave the `url()` step out and add
  `-webkit-backdrop-filter`. Glass must sit over something worth blurring: soft colour, never flat
  white.

## Controls and patterns

- **Segmented control:** a capsule with one thumb that slides to the chosen segment. Use it for a
  choice of two or three, and for a choice between tools with each tool's mark in its segment. A
  native select cannot draw a mark.
- **Switch:** the Mac's, 38 by 22, filling with the accent.
- **A picker of models or values** is filled from the source of truth (the tool's own list), keeps
  the value in use even if it is no longer listed, and falls back to a typed field when the list
  cannot be read.
- **Lists:** a title, then glass buttons, then a glass search capsule, then rows. A row is a name
  in semibold with the source's mark before it, one line of what it is, and a faint foot.
- **Grid:** the same things as light glass cards across the whole panel, chosen by a two-segment
  control in the head and remembered. Opening a card shows the reader with a glass Back.
- **Settings:** one destination whose sidebar lists its pages (Appearance, Models, What is sent,
  Activity, About), as System Settings does. Each page is a title, one sentence, and cards of rows.
  Words a person who has not read the code understands, in the order they decide things.
- **A card that asks for an action:** a title, the facts across its full width, then the choice and
  the button on a line of their own. Never a sentence squeezed beside its controls.
- **Star, Share, drag out:** anything in a list can be starred (the pack's star, filled with the
  accent when on; it holds its 16px in a row so nothing shifts, and is a glass icon button first in
  a reader's bar). Each section's sidebar has a Favorites row with a count, and Favorites is a
  section of its own. Share is a glass icon button after the star and opens the Mac's share sheet.
  A row or card drags out of the window as a copy of the real file; main decides what may leave,
  and a secret never does.
- **Marks and glyphs:** an agent's or a vendor's own mark, in its own colour, wherever it is named; a mark
  with no one colour is ink. Use the vendor's real artwork, never a
  stand-in: when a tool is in no icon set, look in the tool's own installed files for its logo
  (Hermes and OpenClaw ship theirs; draw a picture mark with a drawing for each face where there
  are two). Every other glyph is from one icon set, such as Hugeicons Stroke Rounded, at its own
  1.5 weight.

## The icon

Drawn in SVG on Apple's 1024 grid, the body a continuous-corner square in the middle 824 with the
Dock's margin round it: one colour as a top-to-bottom gradient
(`#8390FF` to `#4136C8`), a soft glow from above, the subject as a few white shapes stepping back
in opacity, a light on the top edge, one drop shadow. A dark and a tinted drawing beside it. From
the same drawing: `icon.png` and `icon.icns` for the app, and `logo.png` (512px, the body to the
edges with no margin or shadow) for anywhere that draws it small in a tile of its own. The gradient's
two colours are the brand's and carry to the landing page.

## The landing page

Apple's product page done correctly (a centred headline, stacked window pictures, text cards)
reads as "pretty basic". What worked better was a blend of amie.so/art (a painterly scene, puffy
objects floating, sentences with live pictures set inside them) and x.ai/bot (black and confident,
the mascot set inside the headline, the app window right under two capsule buttons):

- A scene, not a headline over a picture: the icon set inside the headline, the brand's indigo as
  the sky, the agents' marks as glass tiles floating round the window, which stands up as you scroll.
- A sentence in display type with each agent's mark set inside it, lighting word by word.
- Small working copies of the app that can be pressed: a finding approved and undone, a model
  switched on, duplicate memories collapsing, bars filling. Each is true to what the app does.
- A full-bleed graph the page draws itself and that can be dragged, labelled as made-up.
- Real captures of the app on made-up data still anchor it; privacy is a quiet numbered list.

Rules that held through both versions: only what is true today (no download yet means a quiet
"Coming soon" label, not a dead link); static files with nothing from another origin; light and
dark; a real phone layout; everything still under reduced motion; a script kept to remake the
app's pictures and one to picture the page and measure its bar.

## Proving it

Measure, do not eyeball, and say what was not checked (`references/checks.md`):

1. Picture the app in a window nobody can see, in both faces, and read the pictures.
2. Whether glass hides what is under it is measured on the page with nothing behind it.
3. Whether a real press reaches a control is asked of the page: a scripted click cannot tell.
4. Centres and heights are read from boxes, at one and two pixels to the point.
5. Then the real window is the person's to judge. Say so.

## What cost time

| What was seen | Why | What fixed it |
|---|---|---|
| Words sharp under a glass button | The ground was 66% opaque, so its blurred copy was see-through and laid over the sharp original | Make the blur solid first: `blur() url(#glass-solid)` |
| The same bug invisible in every capture | Captures stood the page on a solid colour, where a blur always covers | Measure on the page's own clear ground |
| Not a problem, Approve, Refresh did nothing | They lay in the head's drag region; scripted clicks bypass it | One rule naming every control in a head out of the drag, and a check for it |
| Glass that blurred nothing after an arrival | `animation-fill-mode: both` kept the layer | `backwards` |
| The glyph gone from a glass search field | Glass is a layer of its own and was drawn across it | `z-index: 1` on the glyph |
| A capsule that was a rounded rectangle | `corner-shape: squircle` with a huge radius | `corner-shape: round` on capsules |
| The chosen row lost its tint | A colour was not the last layer of a multi-layer background, which voids the declaration | Lay the tint as `linear-gradient(c, c)` |
| A ring off centre round a swatch | A 4.5px offset rounded to one side at one pixel to the point | Whole pixels |
| Traffic lights a point low | The lights are 14px from macOS 26, not 12 | Measure the person's screenshot, then `y: 23` |
| A fixed bar's words spilling out of it | `left: 50%` holds a fixed box to half the viewport's width | `inset-inline: 0; width: max-content; margin-inline: auto` |
| A whole window unreadable on a phone | It was scaled to the column | Show it at 185% from its left edge and clip the rest |
| A card's hover fill not fading | A gradient background does not transition | Change it at once; transition the shadow and the lift |

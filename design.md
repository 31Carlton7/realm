---
name: realm-design-guidelines
description: "Design, build, or substantially revise Realm product UI, documentation, or marketing surfaces. Use this for layout, typography, color, controls, panes, navigation, screenshots, motion, responsive behavior, and interface copy that must feel like Realm."
---

# Design interfaces like Realm

Realm is a local-first Mac workspace for running coding agents. Its interface should feel like a
quiet, capable desktop instrument: dense enough for real work, calm enough to keep open all day, and
clear about what is local, what is running, and what will change.

This file carries design judgment. Exact mechanics live in the product tokens and components. Do not
turn this file into a second stylesheet or copy values from it when the code already exposes a token.

## Start with the work

Before choosing components, identify:

- What is the person trying to run, inspect, compare, or hand off?
- Which object is primary: a session, terminal, browser, document, diff, setting, or space?
- What state could change the next action: running, waiting, blocked, dirty, saved, disconnected?
- What should remain visible while the primary work happens?
- What must be recoverable after a relaunch?

Put the working object first. Navigation, controls, context, and explanation support it. They do not
compete with it.

Use this priority when requirements conflict:

1. Preserve user work, state, and truthful system behavior.
2. Keep the next action and its consequence unambiguous.
3. Preserve the current workspace and pane context.
4. Reuse Realm tokens, primitives, interaction patterns, and language.
5. Refine composition, responsive behavior, and visual detail.

## Product character

Realm is:

- **Local and legible.** Show where work runs and where files live when that knowledge matters.
- **Spatial.** Spaces and panes are the mental model. Let adjacent work stay adjacent.
- **Agent-neutral.** Providers have identity, but the workspace is the product.
- **Quietly technical.** Use exact terms and useful state. Avoid theater about AI.
- **Durable.** Persisted layouts, transcripts, documents, and checkpoints should feel dependable.
- **Mac-native, not ornamental.** Respect platform geometry, focus, menus, and density without
  imitating Finder chrome. The window's translucency is platform material, not decoration: it is the
  same `NSVisualEffectView` a Finder or Notes window sits on, it answers Reduce Transparency, and it
  is bounded by what the text on it can survive. Glass laid over an app's own surfaces, unasked, is the thing
  to refuse.

The memorable Realm move is the workspace itself: several kinds of work share one pane grammar and
one saved spatial context.

## Source of truth

Inspect the existing implementation before designing.

- Product tokens: `apps/desktop/src/renderer/src/theme/tokens.css`
- Product component skin and layout: `apps/desktop/src/renderer/src/styles.css`
- Shared theme derivation: `packages/ui/src/theme.ts` and `packages/ui/src/themes.ts`
- Marketing tokens and prose styles: `site/app/globals.css`
- App icon: `resources/icon-src/`
- The mark is a cube lying on its side with a doorway cut through its right wall
  (`resources/icon-src/mark.mjs`): a space, and the way into it. It is flat, drawn two ways. Where the
  brand is the subject — the app icon, the boot mark, onboarding — it is three planes, the top
  `#9cc1ff`, the left wall `#4f8cf5`, the right wall `#2457c4`, with the doorway knocked out so what is
  behind the mark shows through. Everywhere small — a glyph, a loading state, the menu bar's template
  image — it is the silhouette in one ink (`mark-flat.svg`, `currentColor`; `RealmMark.tsx` in the
  renderer), because three tones blur into one at that size. A loading mark dims and a glint crosses
  it, the boot mark's sweep at the same tempo; under Reduce motion it is simply drawn. Every drawing of
  the mark is written from that one file.
- The app icon is the three-plane mark on a near-black body (`#15161a`), one look that holds in a
  light Dock and a dark one. It and its eight Dock alternates (the shaded mark in eight colourings)
  are one vector drawing (`resources/icon-src/icons.mjs`), rendered natively at every size. The body
  and its shadow are macOS's own, measured on the machine rather than recalled from a template
  (`shape.swift`): an app icon whose body is not the system's shape is shrunk onto a grey plate, which is how the last one
  sat in the Dock. The artwork carries no edge light of its own, because macOS lays its glass edge
  over every app icon it draws, and an icon lit twice is the shine the generated set was dropped for.
  A picture with no source can only be regenerated, never adjusted, which is why the colourings are
  data. A running Mac app can change only its own Dock tile — the Finder keeps the bundle's icon — and
  Settings says so rather than implying more.
- The landing page's field: `site/components/landing/` — one still WebGL2 pass for the hero's deep
  navy space behind centred copy and a new session from the app, then the sections set in the app's own
  pictures (`scripts/copy-worlds.mjs` copies them from the desktop gallery, with its credit lines),
  printed through the app's colour-kept dither

When the landing mark is presented as glass, derive its surface field from the approved vector rather
than inventing geometry around it. Refraction and edge highlights must respond to that field, and
light should converge and bend through the form rather than appearing as a decorative line laid over
it. Keep the illumination within Realm's neutral palette and blue accent.

Reuse the host surface's existing styling system. The desktop app uses its CSS tokens and classes;
the site uses Tailwind backed by Realm variables. Do not introduce a parallel component theme.

## Composition

Treat a Realm screen as a field of work, not a stack of cards.

- Give each view one dominant working object.
- Align pane bars, toolbars, lists, editors, and sidebars to shared edges and baselines.
- A head in a corner is spaced by its ink, not its box. A line box carries leading above the caps: a
  column's title 6px under the rim had its caps 14px down beside a first glyph 25px in, and read as
  cramped (the owner, 10-06). Every column's first row — the profile, a Back, a page's name — is one
  row at one depth, set where a name's caps stand as far down as its first glyph stands in, so going
  from Home to a page moves nothing.
- A row whose items compete for width needs a stated yielding ORDER, not proportional shrinking.
  Decide which item is user data of unbounded length, give that one the slack and take it back
  first, and reserve the fixed width of everything beside it explicitly. Left to the layout, the
  item with a cap takes its cap and its neighbours absorb the shortfall — which is how a
  four-letter space name ends up ellipsized to "L." beside a branch that had room to spare.
  Fixed BOILERPLATE in the same element as the unbounded item is the same failure wearing prose:
  "Made in " is eight characters that take their width before the session title gets any, and on a
  card that narrow it is the whole difference between a name and an ellipsis. Give the sentence to
  the accessible name and the tooltip, where a string that reads identically on every row belongs,
  and let the screen carry a glyph and the part that varies.
- Use the full useful width for work that benefits from it: diffs, terminals, documents, sheets,
  usage tables, and comparisons.
- Keep persistent navigation narrow and stable. Do not make the sidebar the loudest surface.
- A page's head names what it SHOWS — "Sign-ins", "Files" — not the area it belongs to. The pane bar
  and the column already say Settings or Library, and a third copy of that word was the one heading
  on the page that said nothing about what was under it. Each section in the column wears a glyph
  beside its name, as Codex's do, so eleven pages are found by shape before they are read.
- A page about ONE object is headed by that object, not by its section. A space's page is the space:
  its icon in its colour and its name at the title rung, and the section it shows on the line under
  it. Every section there is a part of that one space, and "General" over the fields that rename and
  recolour it named nothing the reader did not already see lit in the column. An area's page (Settings,
  the Library) keeps naming its section, because the area is already the bar's name. The space's
  General tab is the settings card at a size meant for editing: a label column of one width, then
  fields and buttons at 36px on the search field's and the button's own painted shapes, which are a
  proportion of their height, so a bigger control keeps the curve of the Documents search field and
  its New button. The card, the fields and the buttons thin with the pane by the prompter's number,
  and nothing on them casts a shadow (the owner, 11-18, on the old page: "very minimal and small",
  "maybe bigger inputs").
- A page's head scrolls away with its page: it is the first thing in the column, never a band pinned
  above it (the owner, 10-05: "the header shouldn't be sticky at all"). Pinned, a head is chrome the
  page keeps paying for at every scroll position to repeat a name the bar already holds. What stays
  put is what is used while the content moves — a page's rail, a sheet's title and its decision, a
  long table's column heads — and nothing else.
- Preserve source order as reading order. A visual split must still read sensibly when stacked.
- Use empty space to isolate a focal object, not to make sparse content look premium.
- Repetition is for true peers. If one object is decisive, give it different scale or placement.
- A panel is as tall as its content, capped at the space it is docked to, and scrolls only past that
  cap. Taking the container's height outright is not a layout decision, it is the absence of one:
  the session summary drew a column of empty surface the height of the window behind three short
  rows. Empty ground beside a small card reads as air; empty surface inside a card reads as a claim
  on room it had nothing to put in. The dissolve at the scroller's edge follows the same rule — it
  appears when something is genuinely under it, so a list that fits wears no band at all.

The first viewport of a page that EXPLAINS must show the product or its central working relationship.
Do not spend it on mood alone.

A page that only routes is not that page, and Realm's landing page was one: the mark, the name, the
download, and the two links out, showing no product because it made no argument a screenshot would
have to support. It makes one now — what the workspace holds, and what an agent is and is not handed
— so it carries what the rule demands: a single capture of a real space, large enough to read, and
captioned with the claim it is evidence for.

The mark went to the lockup when that happened. Two focal objects is the mosaic this section already
refuses, and between an abstract mark and the product, the product is the one that earns the page —
presence here comes from the visible workspace, not from mood. A mark contained to lockup size is
also not a place to run a shader: it draws a smudge, and the static vector reads.

It came back below the first viewport, at the scale of a section and with a job: it is what a realm
is made of. The mark is a cube drawn on an equilateral lattice — edges 20 units long, slanted ones at
60° and 120°, its near corner, the centre, a node — and it has six faces: the top, the two walls, and
the doorway's floor, jamb and lit back. The section assembles it face by face on that lattice beside
the six things a realm holds, one sentence per face, the walls first and the agent last, as the lit
doorway. The
geometry is the approved vector's, not invented around it; when it is lit, it is lit as glass by the
rule under Source of truth. Then the view pulls back and the realm is one cell in a hive of them,
because hexagons tile — the page's way of saying "one for every project" with the mark's own shape.

The page is a journey through dimensions, one field behind all of it, and each section's dimension
has its own geometry rather than its own colour: the hero is a perspective corridor of frames
receding behind the product, the mark's section is its isometric lattice, and the closing call to
action is a portal again, so the page ends where it opened. Different dimensions are different
SPACES — a palette change per section would be the card stack this section refuses, wearing colour.

After the pinned track the page is a SEQUENCE, not a grid: one claim per section, one large product
view each, sides alternating, ending in the questions a reader actually arrives with and one concrete
next action. Alternate with `flex-row-reverse` rather than by reordering the markup, so source order
stays claim-then-evidence and the stacked layout reads the right way round. A claim whose capture
does not exist takes the full measure and reads as prose — a picture of a different feature under a
sentence is worse than no picture, which is why the copy and the capture manifest are separate lists
that the page intersects rather than one list that assumes.

A caption describes what is IN the frame, not what the feature can do. The two drift apart without
anyone lying: the product gains a screen, the capture is retaken, and the sentence above it still
describes the screen from two releases ago. When a capture changes, re-read every word next to it —
"the runs it has already produced" over a picture of two schedules and no runs is a false caption
written by nobody. The same goes for the claim above the picture: state the limit as plainly as the
capability, because a page that only says yes is an advertisement with a different shape.

Crop out anything that is true of the capture harness rather than of Realm. Realm's captures are
staged with a scripted agent whose model chip reads "Fake", and a landing page arguing that you
bring the agent you already use cannot show that word. A crop is only a crop if the frame is
NARROWER than the source — a box set to the source's own aspect ratio crops nothing, and looks
exactly like a crop in the markup.

A picture ends where its subject does. A grid cut after one card alone on its last row, a heading
against the frame's top edge, or the top of the next row at its foot reads as a picture cut short,
however true it is (the owner, 10-13, on Connections' seven cards: "it looks cropped"). Compose the
crop on a full row, keep the margin round it the same on every side, and hide what would only show
as a sliver at its edge. The caption belongs to the picture: it hangs from the middle of the frame's
foot, not under it as a card of its own. A phone gets a capture laid out at a phone's width, never
the wide one drawn at a third of its size.

Crops shown together share one scale. Two components from the same window are drawn at the same
pixels per point, so their text reads at one size; when they do not fit side by side they stack or
the frame narrows them together, and neither is ever enlarged to balance the other (11-12, Team
access drawn half again larger than the Computer tab beside it). A component set in one of the
worlds leaves that world readable: it takes a corner and the picture shows above and beside it,
because a frame the component nearly fills shows only a coloured edge, not a place. The corner it
takes is the one away from the world's brightest part: a painting's horizon glow is its subject, and
a component over it leaves a dark picture with a lit rim (11-12, the Lead's chat over Twilight's
sunset). When the component at its own size cannot clear the subject, the frame grows round it
rather than the component shrinking.

A popover or the prompter is cut on its own corners: start the crop one device pixel inside its rim,
so no light edge comes with it, and carry its real corner (the picker's round 12, the prompter's
squircle) as alpha, with a shadow cast from that shape rather than a box of ours. A crop that hides
rows of a real list to fit says so in its caption.

A paragraph never ends on a word or two alone. Balance a short lede's lines, or narrow its measure,
and check it at every width it is laid out at; the words stay as written.

## Surfaces and depth

Realm uses ten neutral tokens: `--page`, `--canvas`, `--fill-1`, `--fill-2`,
`--fill-3`, `--line`, `--line-strong`, `--ink`, `--ink-2`, and `--ink-3`.
Fills and lines are ink alphas, so they take the colour of the page, pane, picture, or
glass beneath them. The same order holds in light and dark.

Use `--accent` for focus, selection, progress, links, and the primary action. Three state
colours carry meaning: green for done, added, or allowed; orange for needs you and warnings;
red for failure, removal, and destructive actions. Identity colours belong to the identity
they name. They do not stand in for state or become general decoration.

Engine colours are identity colours. Claude is orange. Codex uses ChatGPT teal. Neither
replaces the interface accent.

A card is its fill, with no border or shadow. The documents grid cards and Library tiles
keep their explicit lift. A line separates structure. Floating surfaces are not cards:
menus, popovers, sheets, the command palette, and toasts use the shared floating or sheet
treatment. A scrim dims what is behind a sheet; it is not a surface. Glass is off by default.
Use it where bending the backdrop helps; it should visibly change what is behind the surface.
Reading surfaces stay plain.

The frame owns the rim around the work areas. Panes and side panels sit within it; closing
a pane must not leave a strip that belonged to the pane behind. Native materials and menus
follow Realm's appearance setting, not the Mac's system appearance.

The prompter and the sender's message follow the pane's transparency. Over a picture they
carry its colour instead of laying a theme-grey slab over it. Under reduced transparency,
they become solid.

Only content that moves under fixed chrome dissolves or blurs at that edge. Fixed chrome
stays crisp. Put a control outside the scroller when it needs to remain legible as content
moves beneath it.

Quick chat is Realm's guest window: it opens over another app, takes the keyboard without
bringing the main window forward, and returns focus when dismissed. Escape gets it out of
the way without deleting a conversation. The compact bar grows into the answer or chat it
needs to hold, stays anchored to the bottom edge, and can begin another question from the
answered state. A waiting question opens the full chat. Unsaved chats have their own
identity; saving gives them the name they have in their space. Its material follows the
Plain or Glass choice, with a solid surface when transparency is reduced.

Wallpaper belongs behind the work. Full-page screens use the wallpaper in the theme canvas
hue, softened enough for reading. Session and space wallpapers are monochrome in that same
hue. Colour belongs only in an empty new session, before the first prompt. Dither stays
behind the surface stack. Its pattern never shows through the prompter, a document pane, or
a card.

The light face is authored in its own tokens, not made by inverting dark. Keep text
readable on every ground. Quiet text is still text, and colour alone never carries a
state.

## Elevation

The elevation order is card (none), selected tab, frame, prompter, popover, then sheet.
Cards stay flat. The selected tab, frame, and prompter use their own quiet lift tokens.
Popovers share the floating lift; sheets use the deeper sheet lift.

Icon buttons are flat at rest. They gain a surface only when hovered, pressed, selected, or
primary. A row of raised icon buttons reads as a row of boxes, so keep the lift for the
state that needs it.

## Shape

Realm uses five radius rungs and a pill: `--r-xs`, `--r-sm`, `--r-md`,
`--r-lg`, `--r-xl`, and `--r-pill`. Use the rung by role. The window frame is the
one off-ladder corner, `--r-frame`, on its two top corners.

Corners on the squircle rungs use 60 % smoothing. The curve softens controls and panels
consistently, with no per-component control ratio. Plain round corners stay plain where the
small mark calls for them; a pill is a true capsule.

Nested corners are concentric: the outer radius is the inner radius plus the space between
them. A component does not invent a radius to fit its size. Choose its rung and let the
painter keep the shape consistent.

The prompter, the band above it, and the strip below it read as one object and share one
corner. Keep their curves aligned in Plain and Glass, over a picture and without one.

Round the ground around content that paints its own pixels, such as a video or native view;
the fill painter cannot change the content's own edge. Keep enough inset that the content
does not reach the ground's corner.

A multi-line item is a card when people pause to read it. Give related lines room and a
shared surface; a divider alone makes them read as one block of prose.

## The type floor

`--t-micro` is the smallest interface text. 11 remains the floor. Use it for marks and
measurements, never for a sentence. Text that carries a label, instruction, or result stays
at or above the floor. A superscript may scale against its line; any exception is named in
`styles.test.ts`.

## Typography

Use the eight type tokens: `--t-micro`, `--t-meta`, `--t-small`, `--t-body`, `--t-read`,
`--t-title-s`, `--t-title`, and `--t-display`. Each has one job, from compact metadata to
the empty-session greeting. Transcript and document prose use the reading role; code,
paths, commands, branches, and model identifiers use JetBrains Mono.

Use three weights: body, label, and title. Tracking has three roles: title, body, and
micro. Do not add a size, weight, or tracking value for one component. If a role does not
fit, change the hierarchy or the copy.

Interface and reading text use Inter. JetBrains Mono is for code and operational data, not
for messages Realm writes. Use tabular numerals for cost, usage, time, progress, and aligned
comparisons. Headings balance, descriptions wrap cleanly, and reading copy stays near
a readable measure.

Marketing body text has generous size and leading. Display type may scale fluidly, with one
display statement per page.

## Text

- A paragraph is two lines at most at its column width. Rewrite or cut anything longer.
- An empty-state caption is two lines at most, beneath a short title.
- Put one idea on each line. A row pairs a label with its control; supporting text must add
  something those do not say.
- Cut secondary information first. If it is needed, tuck it into a tooltip, an info
  popover, or a fold.
- Use one pattern for each kind of message. A message has a short title, at most one line of
  body, and at most one action. Errors are status rows, not red paragraphs.
- Colour does not set prose hierarchy. State its consequence in body ink; reserve state
  colour for its mark and destructive colour for the destructive action.

## Spacing

Use the `--sp-*` scale for gaps and insets. Choose spacing by the relationship between
objects: tight joins for parts of one control, a regular gap between peers, and a larger
step between groups. Do not repair weak grouping with a one-off margin.

## Heights

The four height tokens are `--h-xs`, `--h-sm`, `--h-md`, and `--h-lg`. Use them
consistently for keycaps and badges, compact controls, default controls, and tall task
fields or primary sheet actions.

Fields have two heights. Compact fields use `--h-md` in sidebars, toolbars, and list heads,
including Settings search and the browser address field. Tall fields use `--h-lg` where
entering text is the task, such as forms, sheets, onboarding, scheduling, and new-space
creation. A field keeps the same role wherever it appears.

## Controls and interaction

- Desktop hit areas are at least 40 × 40 px; touch targets are at least 44 × 44 px. A control drawn
  smaller keeps its tile and reaches the floor through an overhang (`--hit-min`): the rail's 36px
  buttons press at 40, and the overhang stays inside the gap so two neighbours never share a press.
  Glyphs on one bar are drawn at one size; the rail had 18, 16 and 14 side by side, which read as
  three kinds of thing. A disc (the avatar, an update) holds a mark sized to the disc.
- Primary actions use the accent only when there is a clear primary action.
- Focus is always visible and uses the accent ring.
- Icon-only actions need an accessible name and a tooltip when the meaning is not universal.
- A tooltip is the control's `title`, shown by the app's own layer (`tooltips.ts`) a fifth of a second
  after the pointer arrives and at once on the next control — the system's took a second and a half,
  which is a sweep across a toolbar that tells you nothing. Write the title as a plain sentence and end
  it with the chord in brackets — "Search (⌘K)" — and the chord reads as a key. While a menu or
  popover is up, only what is inside it shows a tooltip: a control never names itself over its own menu.
  A row that shows its name has no tooltip. It gets one only when the column cuts the name short, and
  then the tooltip is the name alone, set beside the row (`data-tip="clipped"`). "TAC 368 TA — unread"
  under a row whose name was whole covered the heading below it to say what the bold already said
  (the owner, 11-10). The state stays in the row's accessible name.
  A tooltip never covers what it describes. A title on part of a control — the full command on a tool
  row's clipped one — clears the whole control, not only its line of text: placed under the text, it
  sat over the row it was explaining.
- A control that names a setting can be the value's mark and its name, with no chevron and no fill
  at rest — the prompter's permission control, as Codex draws its own. Each rung of a ladder takes
  its own mark from one family (a shield that asks, one that has said yes, one that warns), the
  menu's rows wear the same marks, and only the rung that removes a gate keeps a tone: on its ink,
  never as a resting fill, because a wash under a warning is a second warning about one setting.
- A session in a mode other than the ordinary one says so in words beside the permission control:
  "Plan", "Ask mode", "Goal", plain text at body weight in the row's own ink, no pill and no glyph,
  and nothing at all in Build: a quiet label, never a loud badge. Ask carries its
  noun because "Ask each time" is the word beside it. A word that has a way out already (Plan and Ask
  back to Build) takes the click; a goal's word does not, because its strip holds Pause and Drop one
  row up. On a narrow row these words yield before the model's name loses a letter, the goal's first,
  since the card's tint and the strip still say the rest. That tint is the whole of the card's part:
  the state's tone washed over its ground, held over a picture, and nothing drawn round it. A ring in
  the mode's colour round the prompter and its tabs was the loudest edge in the window, and the owner found it ugly
  (11-18); a word plus a wash already say the mode twice.
- A toggle names its state or carries `aria-pressed`, never both — "Unfocus Two, pressed" is a
  sentence at war with itself. Which one it takes is a fact about the accessible NAME, so it may not
  become a difference in the fill: "this control is on" gets ONE appearance across a bar, or the
  reader learns two of them.
- A notice about something that already HAPPENED — a failed action, a refused file, a receipt — is a
  toast at the window's foot that leaves on its own, waits while it is read, and never covers the
  prompter's send button. A bar across the top that stays until closed is a chore charged for news.
  What needs a DECISION — a permission, a sign-in, a server that has gone — is not a toast: it stays
  where it is until it is answered.
- A toast may carry ONE action, and only the one that takes back what it reports. Remove from Library
  asks nothing first, because its toast's Undo puts the file back exactly and a question would guard
  nothing; that toast outlasts a receipt and never folds into another that reads alike, since each is
  an offer still open. What it removes is named: Realm's own copy goes, the original never does.
- State the screen has stopped showing belongs on the control that changes it, not on a strip that
  reports it. A focused pane hides its siblings, and the answer to that was a banner across the top
  of the window reading "Focused: <title> | Unfocus" — a whole row of chrome, and a second place to
  look, to carry one bit. A lit toggle in the pane bar says it and undoes it in the same click. Ask
  what the banner is for before building it: if a control could wear the state instead, it should.
- Prefer a familiar symbol from Realm's icon set over a new illustration.
- A glyph holds the weight of the text beside it. The icon pack's stroke is in its 24-unit grid, so
  left alone it thins as the glyph shrinks — 0.75px at the 12 rung, a hairline that greyed out beside
  13px text and made every toolbar look faint. Small symbols are drawn relatively heavier, the way a
  Mac's are: `Icon` gives each rung an absolute stroke (`iconStroke`), floored at the small rungs and
  capped at 1.5px.
- A disabled control is still a control. Greying the label is the state; losing the shape is a
  different claim. A primary whose fill matches the sheet under it keeps the plain button's ring.
- An action with its options is ONE control with a second target on it, as Codex draws Review with
  Codex: the body is the button — its fill, ring and curve — and a chevron sits in its far end past a
  hairline seam, a small control whose own disc is all that lights under the pointer. Two halves each
  round on one side are not drawable (the painter has no per-corner input); a target laid on one
  surface is. A body that cannot act greys its words and keeps its shape, because the chevron on it
  still works, and stays live while the body waits: what it sets is for the next run. Narrow, the
  body keeps its verb — a mark, a name and a chevron is the picker's chip, and a press on it would
  start what a chip only chooses.
- An action that names how it will run says the level and the bolt as the picker's chip does, one
  rung quieter than the name — "Review with Opus 5.5 XHigh" — and starts exactly that. A level the
  pick holds from another model, or for a model that names none, is neither shown nor sent, and comes
  back with a model that takes it (the reviewer, 10-06). Narrow, the level and the bolt yield first.
- Align asymmetric icons optically. A mathematically centered arrow or play mark can still look wrong.
- A press is a fill, not a size. AppKit buttons darken on the mouse-down frame and never shrink;
  the shrink is a touch idiom, where a finger hides the control and scale is the only feedback left
  to see. Pressed is one rung past hover on the ladder, or for a filled control the accent fill's
  press step — darker under a white label, brighter under a dark one.
- A press TRACKS the pointer: drag off a held button and it lets go at once, drag back and it lights
  again, which is how a person sees that releasing out there will not click. Chromium drops `:active`
  for good when a held pointer leaves, so the press is marked up (`press-tracking.ts`), not inferred.
- Hover and press ARRIVE instantly and only a hover's release fades. A highlight that eases in is the
  window making the pointer wait, which no Mac control does; the fade on the way out is what keeps a
  sweep across a row of buttons from strobing.
- A row chosen from a list — a menu item, a palette result, a segment — changes instantly in both
  directions. The highlight is the current choice, and a choice is never half-made.
- A sidebar row does not light under a passing pointer. Finder's, Mail's and Xcode's do not; the
  pointer reveals a row's own controls, and a click is what lights it.
- The hand over everything a click acts on — a button, a row, a tab, a chip, a menu row, a
  disclosure, a label round a switch — from one rule by tag and role, so a control written tomorrow
  points without asking. That is the owner's call (10-05), and it gives up the Mac's arrow over
  controls on purpose. The arrow stays where a click does nothing: a control that is off, a row that
  only reports, the scrim round a sheet. A field keeps the I-beam, a drag handle grab, a divider its
  resize arrows. A `<div onClick>` is the one thing the rule cannot reach — it keeps the arrow, and
  the keyboard cannot reach it either — so a press lands on a real control or on an element with a role.
- A window-drag region takes every press that is not opted out of it, and a LABEL is a control: the
  sidebar's old Spaces | Recent segments, labels round hidden radios, answered only on the radio's 13px.
- Chrome is not text. Nothing in the window selects on a drag or a double-click until it is named as
  content — a message's prose and the user's own words, code and a tool's output, a diff, a document in
  its editor, a field. A header, a card's title, a status line or a page of settings is chrome without
  a rule of its own (the owner, 10-18), and a new surface of content says so with `data-selectable`
  rather than as one more name in the stylesheet. A toast's words are content and its buttons are not
  (the owner, 10-19): an error's wording is what gets pasted into a search or a bug report. Chrome's
  glyphs do not lift off as drag ghosts.
- A window that is not key greys its accent — selection, default button, checked boxes, lit
  switches — and keeps its LUMINANCE, so a label's contrast is unchanged under any theme. Build the
  grey where luminance is a channel (XYZ's Y), not from OKLCH's L, which is not luminance for a
  saturated hue. Link ink and code colour stay. The signal is the WINDOW's key state from main, not
  the page's focus: a click into a browser pane blurs the page while the window keeps the keyboard;
  and a window that opened behind another app asks for the state rather than waiting to be told.
- A key is drawn one way: the menus' filled chip in secondary ink. A card's chords, its number keys
  and its footer legend are the same kind of thing as a menu's shortcut, and the permission card's
  bare 11px glyphs at 2.5–3.4:1 read as decoration beside a menu that drew them as keys. One glyph
  per key across a surface, too — that card drew Return as ⏎, ↵ and ↩.
- The prompter's pickers — "+", the model list, `@` and `/` — are one surface opened from one row of
  controls, so they share one width and one row height (`--picker-w`, `--picker-row-h`). They had
  grown four widths, and the narrowest cut five of the `/` list's nine hints.
- A list typed into takes its highlight from the keyboard. The pointer only takes it once it MOVES,
  because a list that opens under a resting pointer is otherwise lit wherever the pointer happened
  to be.
- On the Mac, menus are the system's (the phone draws its own, under Agent sessions). `Menu` hands its
  rows to an OS menu — material, type-to-select, and the only surface that can open over a browser
  pane's native view — and draws its own only where there is no bridge (tests, and live scripts that set
  `REALM_HTML_MENUS`). A two-step confirm reopens the menu with its rebuilt rows, because an OS menu
  cannot change under the pointer.
- The exception is a menu whose rows have to explain themselves — section heads, and a line after
  each name saying what the row does — which an OS menu row cannot carry: the prompter's "+". It is
  drawn in the app (`inApp`), and it owes everything the OS menu gave: the arrows across its
  sections as one list, Return, Escape, focus home to its control, the pointer moving the one
  highlight the keys move, and placement clear of a browser pane's native view (the popover hook
  slides it along its anchor's edge). A description belongs to the row's description, never its
  name, so a row is still found by what it is called.
- A right-click in text gets what a Cocoa text view gives it: spelling guesses, Look Up, the link or
  image under the pointer, then the edit commands — and nothing at all where there is nothing to
  offer. Electron gives a page none of this on its own.
- Never use `transition: all`; list the properties that change.
- A control whose fill is DRAWN rather than declared still has to animate that fill. Naming
  `background-color` on a surface whose background is a paint worklet transitions nothing, and the
  control snaps while its plain neighbours fade — a difference nobody attributes to the corner
  treatment. Transition the property the painter reads, and register that property with a type, or
  it computes to a token stream and token streams do not interpolate.
- Disabled controls keep their label legible and explain the unavailable action when useful.
- A first-run screen is a decision, not an inventory. The onboarding sheet opened on twelve equal
  rows of agents with the one required field and its button below the fold; the inventory had
  buried the decision it was there to inform. Preselect what can be preselected, default what can
  be defaulted (the space's name from the folder's), fold what was merely detected behind one line,
  and keep the primary action outside the scroller so it is live from the first frame. Ask the
  question the user actually arrived with — where the code is — before the ones the product needs.
- For someone who has never opened a terminal, first run's decision is which assistant, signed in
  with which account — and a card that only REPORTS "Not installed" or "Signed out" hands them a
  problem with no way to solve it. The agents Realm carries end to end are cards that do what their
  state needs in place: Install, Sign in with Claude, Sign in with ChatGPT, a field for the code the
  sign-in page shows, Ready. No command to copy, no terminal, no space required first; Claude needs
  no install at all, because Realm carries the binary its sessions run. Where Realm cannot do the
  step (no npm on the Mac), the card says why and points at what provides it. The page takes the whole
  window: nothing in the rail or the sidebar works before a space exists, and a first launch should
  not open on controls that do nothing. What the page leads with is asked for on its own: the two
  cards are probed ahead of the agents behind the fold, because a card that says "Checking…" until
  every agent has answered is waiting on the slowest one to say nothing about it.
- A state on a settings card is its word, and the one amber dot joins it only where the card needs
  you or a check failed (Signed out, Couldn't check). Ready wore a green dot and every missing engine
  an orange stripe down its edge, so a page of twelve read as a dashboard of alarms over engines
  nobody had asked for. Not installed is an ordinary state on a plain card; its Install says the rest.
  A probe's failure is a sentence Realm writes ("Realm found no cursor-agent command on this Mac."),
  never Node's `spawn cursor-agent ENOENT`.
- A row is a label and its control. A sentence under it has to say something neither of them says:
  what else the switch does, why the control you expected is absent, what a click will execute on
  your machine. A description that restates the row's own state chip — "macOS reports the grant"
  beside a chip reading Granted — or that paraphrases the command printed directly under it is how a
  page of settings becomes an essay, and nine of them under nine switches is most of the reading on
  the page. Everything else is the control's `title`: kept, reachable, and off the screen.
- A page's explanations are a line each. Where the full sentences matter — what Realm cannot do
  with a secret — fold them under ONE row that names every limit, rather than leaving paragraphs at
  the foot of the page: Sign-ins read as three paragraphs of fine print under four controls, and
  now reads as four short cards with the sentences one click under the row that lists them. A
  sentence's contract to appear on a surface ("any surface that takes a credential shows where it
  goes") is met on the surface that takes it — the sheet with the password field — not the list.
- A document a person writes keeps itself. A pause in typing writes it, leaving the field writes it
  at once, and the head says Edited, Saving…, Saved — the one fact a Save button carried, without a
  control whose resting state is disabled. A limit is named and refused, never enforced by trimming,
  and the text stays exactly as typed. Preview renders what the agent is handed.
- A control that carries a REQUEST must show what actually happened when the two can differ. A
  switch reading only its own state keeps claiming a thing the system is not doing — and the
  reasons it is not are worth telling apart, because one may resolve itself and another never
  will. Say nothing in the ordinary cases: a note that appears every time is a note nobody
  reads by the third session.
- A thing reached through several routes is listed ONCE, under the route a click takes, and its
  other routes ride on its own row as one click each. The model picker first hid a second route
  (Fable through Claude was reachable only by picking it under Cursor and re-routing in a detail
  pane), then listed Fable under both headings, which read as two models and still chose the route
  in a second place. Deduplicate the object AND its placements; never make a route a second step.
- Offer a capability only where its OWNER has said it exists. A table in the app goes stale,
  and a control offered on a guess is one whose only outcome is a refusal. Where the owner has
  said nothing, show nothing — not a disabled control, which invites a user to work out how to
  enable something nobody has claimed. The one exception is a REQUEST Realm can make and the owner
  will answer: fast mode before a session's first turn is a bolt whose tooltip says the first turn
  checks it, because waiting for the answer made it unreachable for exactly the turn it was wanted
  on. Where the owner said no, say which of its models say yes.
- A setting shows the value in force, never a blank. Unset, the effort card names the model's own
  default and the chip wears it; the reset appears only once the level has moved, and it hands the
  choice back to the harness rather than writing the default down as though someone had picked it.
  The levels are the model's own list, a dot each — never a fixed five that one model takes and
  the next refuses.
- A link is shown as what it points AT. A pasted Slack permalink is ninety characters of nothing
  a person reads; its meaning is "this thread", and the chip says that: the app's mark, then a
  name (a thread's timestamp, an issue key, a page title). Only where Realm can name the link — a
  wrong name on a chip is worse than the URL, which at least says what it is. The agent is sent
  the link itself, as a markdown link, because its connection to that app is what opens it. The
  chip is the SAME chip as a mention, a picked element or the command opening a draft: a pill on
  the chip rung, a quiet tint of its kind's tone, its mark and its name — the accent for what
  reaches the agent, the success hue for a command that runs here, the warning tone for a skill that
  will go as plain text. Bare accent text with no shape of its own was what a click turned into the
  textarea's square selection; a chip with a shape is selected, hovered and removed as one thing —
  a selection that is exactly a chip is the chip's to draw, and under the pointer its mark becomes
  its ×. The icon says which kind of thing it is (a skill's spark, a picked element's target, an
  app's mark), drawn over the token's opening sigil, and the pill is a shadow outside the glyphs, so
  the painted run keeps every character's width. The sent message wears the same pill. Links in
  prose are colour and weight, no underline; hover restores it.
- A vendor that issues no client on the fly gets the user's own app, asked for BEFORE the sign-in
  and with the one fact nobody guesses right (the redirect URL) printed in the steps. A Connect that
  fails afterwards with "no client registered" is a door that opens onto a wall. Where the vendor
  also refuses a loopback redirect, the callback goes through the site's HTTPS relay — a closed
  bounce to this Mac, never a redirector — so the vendor sees one stable URL.
- The apps a space connects to are a front door, not a second system: a card per vendor's own
  remote server, one action (Connect), and from then on an ordinary server in the list below with
  the same tools policy and activity. A card names what the connection is FOR in the prompter.
- An object reached from two lists opens ONE way. The same file was a rich viewer from the file
  browser and a bare "hand it to the OS" modal from the session summary, and the difference was
  invisible until someone reached the same thing twice. Share the surface, not just the predicate:
  a list that knows more — where the file came from — adds a row to it, and a list that knows less
  draws that row not at all rather than half-filled.
- A surface anchored to a control opens whole on ONE side of it: capped at the roomier side, with
  its one flexible part (a list) giving way, or it lands on the control that opened it or runs off
  the window — the model picker did both from a mid-window prompter. And anything in it that changes
  with the highlight holds a fixed height: a surface that grows upward moves every row above a
  taller line, and the row under the pointer with them. The same goes for anything a press there can
  change — the fast-mode note holds its line open beside the bolt, empty or not, because the line
  arriving lifted the bolt out from under the pointer, and the press meant to switch it off landed on
  the effort track. And it is placed by its laid-out size, never one read mid-entrance: measured
  through its .97 scale-in, the picker sat 3% off its chip until its content next moved.
- A prompter's picker keeps to its pane: the pane's top is its ceiling, never the window's, because
  the `/` list opened from a new session's centred card rose over the bar's crumb. A list typed into
  keeps the side it opens on while that side holds a few rows and gives up rows rather than its side,
  so it rises from the prompter in a new session as it does under a chat; below that it takes the
  roomier side. Menus and everything else keep to the window.
- A picker that sets several things stays open while they are set. A pick in the model picker
  changes the model and leaves the card under it to set the level and the speed in the same visit;
  a click outside, the chip, or Escape put it away (the owner, 10-05). Picked, the list holds still —
  every row where it was and through the harness it showed, though the session may now run on
  another — and the box keeps its height, the list giving way to a card of another size. The keyboard
  stays in the search with its words selected, and ←/→ there step the level of the model just picked.
- A prompter with no session behind it yet holds everything its controls set, not only the model,
  and the first send starts the session that way. Code review's question box and the media viewer's
  held the model picked and dropped the rest, so the effort track and the fast-mode bolt were drawn,
  took the click and did nothing — a control that answers in one prompter answers in all of them.
- A surface that takes dropped files lights as a whole, its glow inset from its own edge as a pane's
  is — never round a column inside it, whose content runs to its edges: the Library's ring, drawn round
  its column of files, went through the page's title and its first tile.
- Two overlays that both answer Escape answer it in MOUNT order, not stacking order, because both
  listen on the window. The one underneath was registered first and wins, so `stopPropagation` from
  the top surface cannot save it: expanding a picture out of a sheet closed the sheet too. A full
  window overlay should REPLACE what it covers rather than sit on it — the thing underneath is
  invisible anyway, and unmounting it is what takes its key handler with it. Anchored popovers cannot
  replace what they open from — the picker opened from a popover's row sits on a popover still in
  use — so the popover hook keeps them in a stack: one opened from inside another is part of it, a
  press in it is not a press outside, and Escape is the newest one's (`use-anchored-popover.ts`).
- Escape is a way out, so it must never also be an answer. In the transcript a request card takes
  Escape as Deny or Skip, and that is the card's whole surface; carried onto a page or popover whose
  Escape means "leave", the same key denied a request the person had only looked at. A surface that
  hosts a card catches Escape before the card does and leaves; a field being typed in keeps its own.
- A control that starts keeping what a person does says so in words and asks first. Record for Laya
  was a ring among a pane bar's icons that recorded on the click; it is now "Record my use of this
  app…", and its sheet says what is kept and what is left out — read from the code that keeps it,
  not from what it is for — where it goes, how big it gets and how it ends, and only Start records.
  While it runs, its Stop is on the thing being recorded and at the foot of the rail, because a
  recording goes on while its pane is out of sight.
- Destructive actions must name their target and distinguish removing from a layout from deleting the
  underlying object.

Use native menus, fields, and disclosure behavior where they fit. Do not make a custom control for a
styling opportunity.

The menu bar is a Mac app's: Settings… under the app's name on ⌘,, then File, Edit, View, Go, Window
(which macOS completes with the window list) and Help (which macOS gives a search field). Every app
row is a keybinding-catalog command showing the person's OWN shortcut, so a rebinding in Settings ▸
Keys rebinds the menu bar too. The keystroke goes to the page, never through the menu — a menu
accelerator fires first and would skip the `when` clauses that keep ⌘B bold in a rich field — and the
system's chords (copy, paste, undo, quit, hide) stay the menu's. Reload and Developer Tools are for
development builds only: ⌘R must never reload the app out from under someone's work.

Realm has as many windows as you open, and a space is open in at most one of them: the same space in
two windows would show its panes twice. File ▸ New Window (⌘⇧N) opens one on the next space nobody is
looking at, after the front window's, and offers to make a space when every one is open. A space's
right-click and its "···" both offer Open in new window. Asking for a space another window shows —
a tile click, ⌃Tab, Open in new window — brings that window forward and leaves this one as it was.
Each window keeps its own rail selection and its own view; switching profile from the avatar changes
only the window it was done in, unless another window already shows that profile, which comes forward
instead.

Each window is titled by the space it shows, which is what the Window menu, Mission Control and the
Dock list it by. The profile's name follows only when a space in another profile has the same name, so
two Persona windows read "Persona — Work" and "Persona — Home". A notification for a session opens in
the window showing its space; when no window shows it, the window in front switches to it.

Every window comes back where it was left — on its space, with its view, at its size and place,
maximised or full screen — unless the display it was on is gone, in which case its size comes back
centred on the main display. A window closed while others stay open is forgotten; the last one closed
is kept, so reopening Realm lands where you were. A window whose space was deleted does not come back.
Coming back is not the same as being loaded. A window's page costs its renderer whether or not anyone
looks at its space, so with Unload idle windows on (Settings ▸ RAM, the default) only the three windows
used last open at launch, and the rest open, exactly as they were, the moment their space is asked for.
A window nobody has focused for four hours (sooner when memory is short) gives up its page and stays a
window; focused again, it loads on the space, panes, page and scroll it had, never a fresh boot. The one
in front, one an agent drives, one whose space has work under way and one with live audio stay loaded.
So do the window used last, minimised or hidden, since its page is what still posts "needs you" and
"done"; one someone may be looking at, on another display or with any part of it showing past the
windows over it, since an unloaded window draws an empty frame; and one holding anything kept only in
its page: a prompt or attachment not sent, a commit message, a review being written, a file edit not
on disk, an open sheet. Unloading never costs work, only a reload. A window whose space starts work
while it is unloaded loads at once, so the agent finds its panes there.

## Icons

Use Hugeicons Pro Stroke Rounded for interface icons everywhere and Solid Rounded for
filled marks. Brand marks keep the vendor's own logo. Play and pause are always filled. A
missing glyph is a build failure, never a reason to draw a substitute.

## Motion

Realm follows four motion rules: motion explains a change, feedback begins on pointer-down,
exits take less time than entrances, and surfaces arrive on a spring while fills respond
directly. The twelve primitives are `instant`, `press`, `hover`, `pop`, `toggle`, `swap`,
`insert`, `toast`, `pane`, `land`, `work`, and `charge`. Use the primitive that matches the
action. The rules and primitive definitions are in `plan/motion-3.0.md`; durations, easing,
springs, and travel live in `apps/desktop/src/renderer/src/theme/tokens.css`.

## Spaces, panes, and navigation

- A space represents one body of work. Its sessions, files, connections, memory, and pane groups
  should feel related.
- A pane is a location, not decoration. Pane bars stay compact and consistent across pane kinds.
- Splits expose relationships. Avoid a split when one side has no ongoing value.
- A split is the user's arrangement; an agent never makes one. What a session's agents open — a
  browser, a device, a document, a sub-agent the user asked to look at — arrives as a tab of the
  ONE side panel, never as a column of its own beside whatever had focus. A fan-out of six agents
  each opening a browser once filled a window with eight columns a fifth of it wide, every title an
  ellipsis and every page unreadable. In the panel's bar the tabs are the data of unbounded length,
  so they keep the width and the shown item's own actions go to its menu; its status gives way
  before any tab does (four tabs once read "Do…" and "Ag…" beside a "● not connected" at full width).
  Then each tab gives up its title down to its glyph before the strip scrolls: a scrolled strip puts
  its first tab under the dissolve as a bare "…". A hidden tab's close lies over its end and shows
  only under the pointer, so it takes none of the title's width; the tab showing keeps its close and
  the start of its name. The agents still working
  are chips over the session's prompter, and a click on one previews it; a tab dragged to an edge is
  how something becomes part of the user's own layout.
- A split holds as many panes as the person makes, split right or down and nested as they were made
  (the owner, 10-05: "allow opening as many as the user wants"). The limit is room, never a count: a
  pane is never drawn below the floor a session pane was measured to work at (`PANE_MIN`), so a split
  that would leave one there is not offered. Unavailable is not gone — the palette row and the pane's
  menu row stay, greyed, with the sentence that says what would make room, and the key and the menu
  bar, which cannot draw a row unavailable, say the same sentence in a toast; a drop edge with no room
  lights as refused, with the sentence across the pane. A count was the wrong question in both
  directions: two refused a third column a wide window had room for, and would have squeezed a second
  into one that had none.
- The side panel is the window's, not a pane of the split: the full height of the window at its right
  edge, never split per pane and never stacked under one, by default half the room right of the
  sidebar, and as wide as its edge was last dragged, remembered per window as a share of that room so
  it keeps its proportion as the window and the sidebar change. It gives way before any pane does —
  it narrows to its own floor, and past that it steps aside, still open with every tab live, and its
  toggle shows it in the panes' place rather than squeezing them. Pane focus fills the panes' place
  with the one pane and leaves the panel beside it; the panel's own full view takes both.
- The panel's tabs belong to their sessions, so the strip is every on-screen session's tabs in one
  row, a run per session in the order its pane is read and each session's tabs in its own order. A
  session joining the split brings its run in and leaving takes it out, to come back with it. While
  several share the strip it says whose a tab is quietly — a hairline between runs, the session in the
  tab's tooltip, a ring on the session's pane while the pointer is on its tab — and one session's strip
  wears none of it. A run never takes the panel by arriving, and an agent's tab comes to the front
  only from its own session, or two agents opening pages side by side pull the panel back and forth
  under the person reading it. A new tab is for the session the keyboard is working for; choosing a
  tab shows it and leaves the keyboard in the prompter it was in; a tab dropped into another session's
  run is that session's from then on.
- A session is on screen once. A second pane of the same conversation would be two prompters writing
  one draft and a strip that could not say whose its tabs were; opening a session that is on screen
  goes to it, and dropping it on an edge moves it.
- A pane's bar carries what is about the thing it heads; what is opened BESIDE it is launched from
  where it lands. A session's bar is its crumb, its status, one control for what it made — the
  summary and the files, told apart in the dock's own head — and its menu. Documents, its terminal,
  its agents, a page, a device and a machine are rows of the side panel's "+" and of a new tab's
  page, with their chords, and in the palette. Seven glyphs that each opened something somewhere
  else were the loudest thing at the top of the window and said nothing about the session (the
  owner, 10-05); a "+" is the one control a strip of tabs can spare, because every button beside it
  comes out of the tabs' width.
- What a pane SHOWS keeps its controls with it, not in the pane's bar, which in the side panel is the
  tab strip: the simulator's state and eight buttons there once left the tabs no width at all. A device
  wears a toolbar centred over it — its state and the presses used every minute, the rest one click
  away in an overflow that a narrow pane fills from the toolbar's end — and what is done WITH it
  (recording it for Laya) sits under it in the same pill, so the two read as one instrument.
- Work a clock starts is not work the person started. A scheduled run lands under its task on the
  Scheduled page, unread until its session is read, rather than opening a pane beside whatever the
  person is doing — and for it "never opened" is what unread means, where for a session somebody
  started it means nothing was missed.
- Pane focus, selection, zoom, navigation history, and group state must remain visibly distinct.
- Empty panes should offer the shortest honest path to useful work.
- Making a thing lands you IN it. Create on the New space sheet opens the space on a new session
  with the keyboard in the prompter; it used to open the space's Overview, a page of settings for
  something named a second earlier in order to work in it. Settings are where a thing is visited
  later, and the sheet that made it has already asked everything that had no default.
- What needs you is said where you already look — the session's own row, Needs you at the head of
  the sidebar, the bell's count — and not on a page of its own. An Agents page once ranked every
  session by what it needed and drew the live ones as a wall and an office; it said again what those
  rows said, from a second place you had to go to, and the owner removed it (10-05). A session
  finishing is told once its WORK is done, not at each turn on the way (the owner, 11-22: "I just
  wanna know when it's done"): while a sub-agent it started runs, its goal goes on or a message waits
  in its queue, it is not done, and a sub-agent's finish is its lead's news. A failure is told
  whenever it happens, and "After every turn" stays a choice for whoever wants each step. A relay beyond
  the Mac (a text, a Slack line) carries only those moments a person has to come back for, and one
  open condition is sent once. A sub-agent's request is said on its lead's row, as a count with the
  waiting dot, and answered on its card in the lead's Agents tab, because the person started the lead
  and not the child; one whose lead the window does not hold keeps a Needs you row of its own.
- Home is the way back to the work, not a page: it puts away whatever page is up and lands on the
  session that was in front, in its space — or on a fresh prompter when nothing was, as closing the
  last pane does. A control that only ever returns is not a toggle, so it is never lit and carries no
  count.
- The sidebar answers where the user is and what else is available. Keep primary destinations,
  spaces, open items, and contextual actions visually separate.
- A control under a space's list acts on that space. "Show all 10" under a space's Sessions opened
  Activity, every space's sessions by time, so the count named one list and the click showed another;
  it now lists the rest of the space's own sessions in place, and Activity keeps its own toggle. For
  the same reason a Needs you row drops the name of the space on screen — the column's head already
  says it, and the title needs the width — and keeps it in its accessible name.
- A long list of choices folds after three rows (the owner, 11-17, on Appearance's themes and
  backgrounds: "there's just so many lists of items and there's a lot to scroll through"). Under the
  rows a "Show all <n>" names the whole list's count, as the sidebar's does, and opens the rest IN
  PLACE, never in a sheet: the rows grow in on the disclosure's height and fade, and "Show fewer"
  folds them again. A row is a row of the grid at the width it has, not three items. While folded,
  the chosen one is always in those rows, taking the last place there when it was picked elsewhere
  (an import, the prompter), because a choice hidden behind a control reads as no choice; while
  open, the order holds still, so a pick never moves a tile out from under the pointer. A list's
  "Add…" tile is its first tile and outside the count, so the way to add is never folded away
  (`FoldedList.tsx`).
- A thing people already get done by asking the prompter is offered as a control that opens a new
  session with the request under way, not as a second, lesser path beside it (the owner, 11-17: "most
  of mine I just added by asking the prompter"). Import a theme lists first what needs no typing (the
  themes the editors on this Mac installed), then a file, then "describe one", which leaves its
  request in the prompter for the words only the person has; the agent's tool wears the result when
  it lands.
- One column of navigation at a time. A page with sections of its own — Settings, the Library, a
  profile's or a space's page — draws them IN the sidebar's column while it is up, rather than as a
  rail beside the sidebar: two side-by-side lists of places, the left one about somewhere else, read
  as two sidebars. The sections wear the column's own row anatomy, so it is the same sidebar listing
  something else, and the page they leave behind is a centred column. Where there is no column to
  take — the sidebar collapsed — the rail stays in the page, where it can still be reached
  (`components/page-nav.tsx`).
- A destination page is left the way it was reached — Home or the lit rail button, a session in the
  sidebar, the column's Back — or with Escape, which goes back to where you were. Its bar is its name
  and nothing else (the owner, 10-05): a × at the bar's far end was one more way out, away from the
  ones used to arrive. The same goes for the Back: it heads the column only where a MENU opened the
  page — Settings, a profile's or a space's settings — because nothing on the rail is lit to put that
  page away. A page the rail opened has the rail for that (the owner, 10-05: "I think it might only be
  necessary to keep it on the settings page"), and its column is headed by the page's name instead, the
  Library's as Scheduled's and Code review's are, where a Back or the profile would stand (10-06).
- Closing a pane should never imply deleting the object behind it. That rule is about objects that
  outlive their pane — a session's transcript, a diff's checkout — and a session goes further: it has
  no close at all (the owner, 10-05). It is reached from the sidebar and left the same way, and a ×
  on its bar was a way out to nowhere a click on another row does not go. ⌘W closes what the keyboard
  is IN: a tab leaves the side panel; a pane leaves the split it shares — its menu says Remove from
  split — and the pane beside it takes the keyboard, and beside an empty box the box goes instead; a
  session alone closes nothing, and the keyboard goes to its prompter rather than the key doing
  nothing anyone can see. One answer (`close-intent.ts`) feeds the key, the menu bar, the palette and the menu, so
  none of them can name one thing and do another.
- A × in a pane bar is right where an object outlives the pane and is not a session — a diff, a
  machine. It has no work to do where there is nothing underneath: a terminal, browser or documents
  pane is a thing opened at a moment and finished with (a destination page has no close at all —
  above). A × on those closes into a drift of rows in the space that nobody asked to keep, and the
  user reads it as the pane refusing to go away. Give those bars the trash instead, and leave the
  layout-only close on ⌘W and in the ⋯ menu, named so it says which of the two it is.
- A confirm step is owed by the OBJECT, not by the destructive-looking button. A pty, a live web
  view and a document workspace are each something a stray click would cost you, so those arm first;
  a page has nothing under it, and a second click that guards nothing is chrome charged for a
  reassurance it cannot give.

## Agent sessions

- The transcript is content; the composer is the action surface. Keep the transcript visually calm
  and the composer available without obscuring the last message.
- User messages, assistant prose, plans, tool calls, permissions, diffs, and attachments must have
  distinct shapes because they lead to different actions.
  Your own message's bubble keeps its shape in both faces: dark lays it on the raised fill, a step
  over the canvas and thinned with the pane as the prompter is, and light lays it on the hover step, because Codex light's raised fill and canvas
  are the same white and the bubble measured 1.01:1 against it.
- Running, waiting, stopped, and failed states must be readable without color alone.
- Provider, model, mode, workspace, and connector context belong near the composer because they
  change what the next send means.
- Keep raw logs and exhaustive tool detail available without making them compete with the result.
- Handing work to other models is a REQUEST to the session's own agent, in the user's words — not a
  side door that starts sub-agents behind it. The Agents tab's composer only makes the request
  well-formed: each model by the name the server resolves, the tools that do it named too. The agent
  stays the one who splits the work, reads the reports and answers for them, and the transcript holds
  the ask beside everything done about it.
- A sub-agent is the one door beside the agent, and the owner opened it (10-18): "+ → Add sub-agent…"
  takes a model from the prompter's own picker, a line of brief and a checkout, and starts the agent
  by the path the agent's own `agent_start` takes — its mode, its caps, its place in the Agents tab.
  It is the session's sub-agent rather than a second lead: the agent is told on its next message, by
  handle, and can wait on it, ask it and plan around it. The row said "Add teammate…" until a teammate
  became something else; one word means one thing. Who is working is said on the prompter's
  over-strip, a chip each with the sidebar's still dot, the one that needs you first and the rest
  folded past three; a person addresses one by its `@`, which passes it the message too.
- Who is working is said in that one place (the owner, 10-19). The same agents were also a count in
  the session's bar and a strip under the last message — three surfaces saying one thing, two of them
  in the corner of the eye while the person read the third. The transcript keeps each agent's own
  line where it was started, so the history still reads; what only the bar showed, a session that
  was merely asked a question, is a chip on the row while it answers, and opens as that session.
- A sub-agent in its lead's transcript is a line of its own — "Sub-agent finished · <task>", its model,
  its time — and is never folded into the ledger. A fan-out is two starts and a wait in a row, which
  is a run, and a settled run collapses to "Worked for 8s": the one thing a reader of a delegation
  came for, hidden behind the one line that says nothing about it.
- Every row a run holds — its head, a call, a sub-agent's line, a wait, a message to a teammate —
  stands on one edge with one lead column, inside the run or out of it. A lit row holds its glyph as
  far from the fill's side as from its top and foot, and the open run's rail stands left of every
  fill, never between a fill and its glyph: a step whose fill started past the rail held its terminal
  mark 4px from the fill's edge and 8 from its top, and read as clipped (the owner, 11-10). A new row
  kind leads with the shared slot and the row's three numbers, and `styles.test.ts` fails one that
  does not.
- The lead's Agents tab is where its sub-agents are run from, not only watched: a card each, saying
  where it stands, what it runs on, in which checkout and mode, and how much of its budget of working
  time is spent. A card waiting on a request is open with the request in it, answered there through
  the same call the transcript uses. What a sub-agent started of its own nests under it, never beside it.
- A sub-agent is looked at in ONE place, whichever surface it was clicked on — its line in the lead's
  transcript, its chip over the prompter, a card: the lead's Agents tab, on that
  sub-agent, beside the lead and never over it, with the keyboard left in the lead's prompter. Its
  siblings are tabs along the top with their state's mark; its head says the state in words, the
  clock, the model and the checkout; its report is pinned under the head once it has one, as tall as it
  is up to most of the viewer and never squeezed by the log under it; its log is
  its own transcript, streaming, with its requests answered there; and its foot is only what its owner
  supports — Stop, Open as session and a message for a delegated child, nothing for a harness's own
  agent. Escape goes back to all of them, and the tab remembers which one it was on.
- A strip of tabs over sub-agents stands in their cards' order: what waits on you, then what is
  working, then what has ended, so the row moves only when a state does. The ended ones (done, failed
  or stopped) fold behind one "Show all <n>" at its end that opens them in place; the one being read
  never folds, even when it ends under the reader (the owner, 11-17).
- A question is one card whichever agent or server asked it, and it says who is asking first —
  "Codex asks", "Linear's MCP server asks" — because the same question means something different from
  each. What a field offers comes from Realm's own sources (the model catalog, the checkout, the
  workspace), never from the asker, and every label is drawn as text. Answered, it stays where it was
  asked as the question and its answer, a masked answer only ever its mark.
- A view an MCP server ships is the vendor's drawing set in Realm's ground: named for its server,
  compact under the call that drew it, a tab when opened and never a split, and framed on an origin
  of its own so nothing of Realm's can be reached from inside it. What it asks to DO — run a tool,
  put words to the agent, open a page — waits on Realm's card, drawn outside the frame where the view
  can neither reach nor imitate it, and only a click answers.
- A closing line names the WORK, not the residue. "This session produced 1 file · 4 attached" is
  true and tells a reader coming back nothing; the ask, the files that changed, whether anything
  ran or failed, and then what came out is the shape of an answer. Derive it from the transcript
  — a fold is free and cannot lie — and say nothing at all for a session that only talked.
- The context an agent works with belongs in one place: folder, branch, model, permission, the
  memory files that actually reach it, the connections it can call. Each is already a chip or a
  pane somewhere; standing them together is what "show me this agent's context" asks for. Draw
  only facts the app holds — a "Branch —" for a folder nobody has asked git about is a claim.
- A note under the composer is for an outcome the user could not otherwise learn, such as a file
  the agent will silently drop. Do not narrate a handoff the agent completes itself; that belongs
  on the chip's tooltip. The note is one line: a short lead that counts the files ("Fake agent won't
  see these 3 attachments:") and then their names as the person picked them — never the stored
  copies' hashed names — with the names giving way first. The full sentence goes on the tooltip.
- An `@` names a thing, and naming it is consent to USE it — never a way round how it is used. A
  mentioned app gets computer use for that session and that app alone: its first action still asks,
  the session's mode still holds, and nothing outlives the session or becomes a space setting. A
  mentioned file is handed over as an attached one is, and the chip IS the file, so no tile repeats
  it. A bare `@` is a short tour of what can be named, under quiet heads; a typed word is one list
  ranked across every kind, where each row says what it is because the heads are gone.
- A control on what an agent did does exactly that, or is not drawn. A turn's edit counts come
  from git at its settle, not from what its tool calls claimed; Undo appears only when restoring
  takes back that turn and nothing after it, and says why when it cannot. A file named in prose
  becomes a link only once the disk says it is in this checkout, and opens beside the session.
- A long log gets a map, not a second scrollbar: a tick per prompt down its left edge, laid over the
  transcript's own padding so it never takes the column's width, and placed by where the prompt sits
  — at least a pitch below the last, so a log of short turns is simply evenly spaced and only a long
  turn opens a gap. The prompt being read is the one tick in ink; a turn that changed files carries a
  dot, said in words on the tick's card, never a colour. A click goes there and leaves the keyboard in
  the prompter, as a scrollbar's track does. A turn the reader saves — the bookmark at the card's
  corner, or S — takes the accent, the reader's own mark as a selection is, and its ribbon fills; ⌥↑
  and ⌥↓ step between saved turns. What is kept is the prompt's event, never a quote of it, and the
  Library lists every saved turn of the profile, because the Library holds what a person kept and the
  activity view is a log of what went by.
- A request a person must answer says who is asking before it says anything else — "Codex asks",
  or the teammate's name when the session is a teammate's, because in Needs you the card is read
  away from the transcript that would have said it. Then the question, then the thing asked about,
  ONCE: the permission card printed its command three times and said Waiting three times, and a
  card that repeats itself is one that has to be read twice to find the decision.
- Never invent human-like agent presence, mood, or certainty.
- On the phone, nothing floats over the reading while the Mac is there. A turn's state is the live
  line at the transcript's foot — "Working · 2m 14s" where its next words will come, as ChatGPT says
  "Thinking" — and what floats over the composer is only what wants a press: the link's trouble,
  the way back to the newest row. A "Working" capsule over the queue read as a button and said what
  the bar's subtitle already said (the owner, 10-26: "looks ugly in general").
- Over the phone's composer, what the turn is doing, the goal it serves and how far the agent's plan
  has got are one dock, never a card each (the owner, 11-04: three stacked cards read as clutter).
  Its first line is the plan's item under way, else the turn's step, with the clock; under it, in
  the quieter words, the goal and the plan's count over its hairline. Each part opens its own thing:
  the goal its sheet, the plan its items in place. Between turns it is only the goal and the plan,
  and its one colour is amber for Blocked; working is the spinner, in ink.
- On the phone amber is the only colour a state wears, and it comes from one place (`Tone.agentColor`;
  `status-colour.test.ts` holds every view to it). Connected, Allowed, Answered and a plan's done step
  are their words and glyphs in ink; a failed turn's card is amber, as Home's Failed row is, because a
  red triangle over a session the list called Failed in amber said one state in two colours. Two kinds
  of colour are not a state's and keep their hues: a diff's green and red — added and removed lines,
  their counts, a new or deleted file's mark — and identity: a teammate's or a profile's colour says
  who, so it never colours a status word, dot or hand, and status amber never colours an identity
  mark. A row says it once: the word and its hand, with no dot on its tile and no hand on its
  section's head, as the Mac's sidebar row says it with its one dot.
- On the phone, no Liquid Glass and no material, anywhere: not on a bar or its buttons, the
  composer or the chips over it, a sheet's bar or its Close, the search field, a toast. A bar over
  scrolling content draws the Photos edge instead — what passes under it blurs softly and fades into
  the ground toward the screen's edge (`softEdges`), so the bar's words stay legible and no band or
  line marks where the content stops. Every bar gets it: Home's top and its chips, a session's top
  and its foot, a space's page, the Team, a sheet's list, the search field. Buttons sit on Realm's
  own ground: a bar's glyph in ink with nothing round it, a control floating over the reading on a
  card lifted as the composer is (the owner, 11-04, of the glass bar and the blur behind the
  composer: "I want it to revert back to the old blur that we had before… similar to the Apple
  Photos").
- On the phone a menu is Realm's (the audit's first question, decided 11-12). iOS 26 draws every system
  menu as glass with the screen read through it — a chart's bars through Mode, the list through the
  profile switcher — so a tap that opens a menu opens `RealmMenu`: the card's solid surface with a
  floating menu's edge and lift, the desktop menu's rows, each section's head in the secondary ink and a
  hairline between sections. The chosen row's check is in the row's own ink, not the accent: it says
  "this one", and is not a status. It owes everything the system menu gave. VoiceOver reads it as a
  menu and stays in it, with Close menu outside it. Its words follow Dynamic Type, wrapping inside the screen and
  scrolling inside the card past the room. A tap or a swipe outside puts it away. It opens with a light
  haptic, whole and at once, and leaves on a short fade. It opens on one side of its control, never over
  it, and clear of the keyboard. A submenu opens in place under its row, since a card cannot open
  another beside itself. A control whose words are its menu's way in — the profile in Home's title — is
  the whole title, name and line, at 44 points tall. What stays iOS's is a long press on a row, whose
  lift and preview are the gesture, and a settings form's pickers (`menus.test.ts`, `RealmMenuTests`).
- The edge covers what the bar covers and stops there. It ends within a short feather (8 pt) of the bar's
  edge, so a line that has cleared the bar reads whole. A pinned head stands on its own ground and dims
  nothing past its edge. A foot whose bar is a card — a session's composer, or a request in its place —
  fades from the card's top down, not from the top of the chips and the dock floating over it: an
  edge taken from the whole bar's safe area climbed over the chips, and with the keyboard up dimmed the
  entire transcript (the owner, 11-12: "Fix the blurs on both of these parts").
- A phone's row never takes more width than it is offered. One work line set at its own width — a
  connector's full name, `mcp__realm__realm-agent__agent_start` — widened the column, and every row
  and the composer under them slid off the screen's left edge. The verb yields last but can still be
  cut, and the column holds each row to its width (`keepsToOfferedWidth`).
- At the accessibility sizes the phone's words grow with everything else and nothing is cut short. A
  row of chips wraps rather than scrolling or stopping at a size: capped below those sizes, the
  composer's chips still ran under Send at the largest, and a glyph alone hides the words the larger
  text was asked for. Where the chips share a toolbar with fixed buttons they take a row of their own
  above them, and a chip wider than its row wraps its words inside it. A pill whose words wrap keeps
  the corner it had on one line, since a capsule three lines tall rounds through its first and last
  line. A card asking for an answer that is taller than the room over the transcript scrolls inside
  its own edge instead of squeezing its words into ellipses (`LargeTextTests`).
- On the phone a state is said once and truthfully, in the desktop's words. A call held up by a
  permission reads "Waiting for you" with a still hand, never "Running" with a spinner over the card
  that asks: nothing runs until the answer. A sheet leaves one way, the X in its bar, whatever VoiceOver
  calls it, and commits with its word ("Save", "Create"), never a check alone. iOS's own prompts come
  after Realm has said what they are for: the notification prompt follows a Realm sheet that names
  what the notifications carry, and Not now there stops the asking (`sheets.test.ts`, `WordingTests`).
- A phone card keeps one inset on all four sides and one gap between its head, each hairline and
  each row, and everything in it starts on one left edge. A control keeps its 44-point target, but
  the card is laid out by what the control draws, and the target reaches out into the gap and the
  inset. Laid out by their targets, the queued card's buttons left 14 points of air beside their
  glyphs and pushed its words into a third of the row (the owner, 11-12: "Fix padding here, make it
  look cleaner"). A message gets the row's width, and its actions end its line only where the
  words fit beside them.
- A teammate is a permanent agent in a space that you message (the owner, 11-02: different teammates
  for different things, rather than a new session for everything). Its chat IS a session — its home
  session — so its page is that session's pane, headed by the teammate instead of a crumb: its icon,
  its name, the one line of what it does, and its own rows at the top of the menu. Everything a
  session does, the chat does — streaming, tool calls, questions, permissions — because it is the
  same pane. The first Teams assembled a chat out of run reports and drew none of that, and a page
  that imitates a conversation cannot hold one.
- A teammate's work happens in sessions it starts, titled `<handle> - <task>`, and they are listed
  under it — on its sidebar row's disclosure and on its computer — never hidden, and never loose in
  the space's session list as well: a thing reached two ways is listed once. Work handed to another
  teammate nests under the session that asked for it, counted with a ↳ on that session's row.
- A teammate's computer is a tab of its chat's side panel, and it is a report read from the top
  (the owner, 11-04: "you probably couldn't tell me what this is"). The head says in plain words what
  is live ("2 sessions working · 1 needs you"), what its sessions hold open on this Mac, and what today
  came to, and its Stop names what it stops ("Stop 2 sessions"). Now is the live work as a soft card:
  the session waiting on you first, with Answer, then each working session with its current step,
  how long it has run and the spinner. Done lists finished sessions by day, eight before Show all,
  hand-offs nested one step under the session that asked, and each row ends in a quiet outcome chip —
  a pull request opened or merged, a release shipped, or Failed with its reason — read only off what
  the session's log recorded; no chip is the answer when nothing was. On this Mac is a second soft
  card of the terminals, devices and browser tabs its sessions hold open, each with its state, Open,
  and Stop while there is anything to stop. Every row wears the icon of the teammate it runs on, so
  the `<handle> - ` prefix comes off its title. The signals are the sidebar's: bold is unread, the
  spinner is working, and amber is only for needs you and failed — no green or blue dots. Wide
  (about 760 px), Done stands in its own column beside Now and On this Mac; narrow, it comes between
  them, so what the teammate is doing and what it finished both come before what it holds. A session
  opens beside the chat as a peek, and its right-click is the sidebar row's menu.
- The Lead stands first in the Team list and wears a small star, and is otherwise one of the team.
  What a teammate needs from you is said on its row and in Needs you, as for any session; a question
  it asks is Realm's one question card, which already says who asks.
- A teammate wears an icon made as Grok's bots are (the owner, 11-02: "very simple static single
  color icons… clean and professional but still cool and cute"): one flat shape in one colour and two
  short slanted eye strokes, and nothing else — no outline, gradient, shading, motion or mood. A
  Lead's star is cut into the corner with a gap round it rather than ringed. The colours sit at one
  lightness per face and as near one chroma as the screen can show, so only the hue moves and the set
  reads as one family; that lightness is the one where the body clears 3 : 1 on every ground and the
  white eyes hold about 3 : 1 on the body. The icon says who, never how it is doing: state is the
  row's dot beside it. Its colour is the teammate's signature, as a file's mark is the file's, so the
  state hues may appear in it. It is drawn at 16 in a row, 24 in a head and 64 in the maker, with the
  eyes laid on each size's pixel grid, because a stroke two pixels wide that straddles a boundary is a
  smudge. The Realmite stays only where the browser's error page plays its game.

## Documents, diffs, terminals, and data

- Editors and terminals use the available pane. Avoid centered card-width work areas.
- A terminal's sixteen colours carry two jobs that pull apart: text a program prints on the pane's
  ground, and the ground a powerline prompt prints its segments on. Author them for the text — every
  text colour, bright black included, at AA on the ground, faint text at the app's secondary ink —
  leave the 240 a program names itself to the program, and let xterm's contrast floor rescue the few
  pairs that miss: low on the dark face, where those colours were chosen for a dark ground, AA on
  the light one, where they were not. A tab names what its terminal runs; only an agent wears its
  vendor's colour there, on its tile, so colour in a strip of tabs means an agent and nothing else.
- Tabs identify open work; the active document also has a clear title and save state.
- Rich and source modes preserve the same document identity.
- Diffs use color plus signs, line structure, and labels. Color alone never carries add/delete state.
- Tables use their full evidence width. Headers align with representative cells.
- Rendered markdown, in a message or a document, stands on tints of the ink and never on a surface
  (the owner, 11-17: "I don't think we should ever use a solid color for backgrounds of tables or like
  small code"). A table, inline code, a fenced block, a drawn block and a callout each fill with the
  ink at low alpha (`--stripe`), so the pane under them shows through at whatever the person set it
  to, and over their picture; a surface colour there is a patch of another ground on a pane they
  thinned. A table is a card in the reading: the card rung's painted curve, no ring, its head and
  every other row the same tint again, rules between rows. A row's tint that meets the card's edge
  runs on into its curve: where the scroller stands in from the corner, the band it leaves wears the
  tint of the row beside it, because a square tint inside a rounded card reads as square corners
  (the owner, 11-17: "Fix the corners on the tables here"). Its pinned head is the one place the
  pane's own canvas goes under the tint, and only while rows are scrolled up beneath it, because a
  tint over passing rows lets them read through. A document's code block is the transcript's panel,
  its language and copy over the code and the same theme colours, so a fence reads alike in both.
  `styles.test.ts` fails a markdown rule that fills with an opaque token.
- Charts exist only when a relationship is faster to see than read. Direct-label when possible and
  keep exact values available nearby.
- The categorical chart palette is fixed and tested as a set. Never hand-edit one series color.
- A chart over time opens at the PRESENT end. The recent part is what the reader came for, and a
  year-wide graph that starts at its oldest column hides it behind a scroll they may not attempt.
- A sequential scale steps one hue's opacity. Walking a hue across the steps reads as categories,
  which is the opposite of what a single quantity means.
- An agent's chart, diagram or comparison is the panel its fenced code would have been — the same
  curve and head, the drawing where the code was — and it draws only once its fence has closed. A
  body that does not parse stays the code, with its reason in the head: drawing what was nearly
  meant is a claim nobody made.
- A drawn block fetches nothing and binds nothing. A diagram's links become plain shapes and a
  picture it names is refused, since Mermaid loads one while it lays out. It fits a narrow column by
  recomposing — a card per option, a plot drawn true to the width — and a diagram shrinks to two
  thirds of its size before it scrolls.
- A file is one square tile, as Codex's library lays them out. A file whose picture IS the file is
  that picture, edge to edge, its name and session coming up over a scrim under the pointer or the
  focus; any other file is its name at the head, its glyph at the middle and where it came from at
  the foot. One square for both, so the grid's shape never changes from file to file. A name wraps
  between its words and keeps its extension whole — breaking anywhere is how Codex's own tile ends
  in "…pd" over "f". A tile that wide needs a picture minted for it — the 96px mark the composer's
  chips use is a smear there — so the size is named, not assumed.
- A file's card on the documents grid is the one card that keeps an edge and a lift, because the
  owner asked for it by name (11-18): a grid in the documents pane "where we can see previews of the
  items", with "these shadows and borders around the cards" the way Stow draws them. That ask is newer
  and narrower than the rule that a card is its fill alone, so it covers these cards and no others.
  It is Stow's light glass card a step fainter: a face that catches a little light at its top, a lit
  top edge inside a hairline, and a soft lift that deepens under the pointer, with no blur, because
  nothing passes behind a card and a blur per card is hundreds of layers. A press is still a fill, not
  a size. The card is a preview, then the name on two lines, then the row's quiet line, so every card
  is one height and a row of them lines up. The preview is drawn from the file's head and never from
  the whole file: a picture's thumbnail, a PDF's first page from the pieces of it that page needs,
  the top of a text file, and the mark for anything else. Rows or cards is one choice, remembered, and
  rows are the default, since the pane is most often a narrow column beside a session.
- A file's mark is its own logo, the one a developer already reads a file tree by (Material Icon
  Theme's, vendored in `assets/file-icons`): a `.ts` is the blue TS square, a `package.json` Node's
  hexagon, by the name first and then the extension, and Realm's coarse glyph only where the set has
  none (the owner, 10-13). One component draws it (`file-icon.tsx`) for the Library, the documents list
  and the prompter, so a file is the same shape in all three. Its colour is the file's signature, not
  a state, which with a teammate's icon is the only place a hue from the state palette may stand
  for something else.
- A text file is looked at as text. QuickLook's picture of a page of source is black type on a grey
  sheet in both faces; the viewer draws it with the documents pane's own read-only editors instead —
  Markdown rendered, source highlighted with its line numbers — on a sheet as tall as the file. Code
  and plain text never soft-wrap: they scroll sideways under a gutter that stays put. Prose wraps, and
  a fence inside it scrolls on its own.
- In the prompter a file that has no picture is named — its mark, its name, its kind and size — and
  a picture stays the square it was, since there the picture says it is the right file.
- A browser of files leads with what KIND of thing a file is, as tabs, because that is the first
  narrowing a person reaches for. The rarer ones — which space, who made it — live behind a filter
  that lights while it narrows and says so as a chip by the tabs, undone from there: a list that is
  shorter than it should be has to say why. The toolbar rides under the page's head, in the column,
  and scrolls away with it.
- A documents pane with nothing open is a home, not a void: what this session made and was given,
  then the space's meetings, then the Library's, under one search that also reaches the checkout's
  own names, and a New that
  says what every kind it writes is — a code file among them, since nothing else on screen says a
  `.py` is a document the pane can write. Finding a file is that search; a palette that found one
  and opened it somewhere else was a second door to the same room.
- A file the app shows behaves like one in the Finder: Space opens it in Quick Look (Return still
  acts), it drags out to the Finder or into another app, and its menu offers Quick Look and the
  system Share menu. Each is offered only where the desktop bridge has it — a Space that swallows the
  key, or a drag into nothing, is a promise the app would be breaking — and every path is re-gated in
  main, because it comes from the renderer.
- A picture of a file earns its place where the picture IS the file. A screenshot, a mockup and a
  frame of video say more than any glyph; a page of source rendered into a 44px square says less
  than the four letters of its extension. The line is also a cost line, and that is not a detail to
  leave to taste: an image decodes in process, and everything else goes out to the platform's
  preview generator — one child process per tile, sixty per page of a grid. A deliberately opened
  preview may ask for anything; a list that scrolls may not.
- A file being looked at has its session's prompter under it. One viewer shows every file the app
  shows — a message's picture, a prompter's chip, a Library tile, the documents home — and a question
  asked there is a turn of the session the file came from, carrying the file, because that agent knows
  what the file is for; the viewer draws only its own part of the transcript, and a new version the
  answer names lands on the stage with the original one step back. Marks drawn on a picture go as a
  copy with the marks in its pixels, so the agent sees what was circled rather than reading where. A
  file nobody can be asked about starts a session in its space at the first question, never at the
  look. The ground is opaque: at 97% every label in the window ghosted beside the file's name, which
  reads as noise rather than context.
- Measure what every source can report. A metric only some sources emit becomes a chart of which
  source reports it rather than of the thing it names — and where a figure genuinely cannot be
  stated, draw nothing at all rather than an empty meter, which is itself a claim.

## Marketing and documentation

The site should feel authored by the same team as the app without pretending to be the app.

- Lead with the reader's job and Realm's strongest supported answer.
- Use real product captures as evidence. Stage them in an isolated Realm home, remove personal data,
  keep the viewport fixed, and make capture reproducible.
- A screenshot must demonstrate the adjacent claim. Do not use one as wallpaper.
- Captures are RGBA — the window they photograph is translucent material — and were composited
  against `--color-page` when they were framed. Every capture frame carries that colour behind it, so
  nothing that moves shows through a sidebar, and anywhere without that ground (a README on GitHub's
  white theme) gets a flattened copy rather than the transparent original.
- Prefer one large legible product view and a few purposeful crops over a mosaic of tiny screens.
- Describe outcomes first, mechanisms second. Preserve qualifiers such as macOS-only, local, or in
  active development.
- Keep a fast path through headings and captions, and a deeper path through docs and architecture.
- End with a concrete next action: install, read the docs, inspect the source, or join development.

Documentation favors direct prose, semantic headings, readable measures, precise code, and quiet
navigation. It does not need marketing drama.

## Language

Realm copy is plain, exact, and compact.

- Say what the object does: “Open in a new pane,” “Move to space,” “Keep mine.”
- Name the consequence before asking for confirmation.
- Prefer “runs on your Mac” to vague privacy language.
- Prefer “the agent never receives the token” to “secure by design.”
- Avoid hype: revolutionary, magical, supercharge, seamless, effortless, game-changing.
- Avoid generic AI imagery and metaphors: copilots, brains, sparkles, robots, glowing orbs.
- Do not narrate the interface or the design process in shipped copy.
- Use periods for sentences, not fragments that only look technical.
- Never lowercase a rendered label to splice it into a sentence. `Next ${whenLabel(t).toLowerCase()}`
  reads correctly for as long as every value lands on "Today" or "Tomorrow", and prints "Next sep 30"
  the first time one reaches the branch holding a month or a weekday — which may be the day a new
  feature arms the first row that gets there. Lower the relative words and the meridiem; leave the
  proper nouns alone.

## Accessibility and responsive behavior

- Use landmarks, one descriptive `h1`, ordered headings, native controls, visible focus, and accurate
  accessible names.
- Meet WCAG AA contrast. Quiet text is still readable text.
- Do not rely on hover, color, or animation alone.
- Keep inputs at 16 px on mobile to prevent iOS focus zoom.
- Recompose before shrinking. Pane-like imagery may crop deliberately on narrow screens if its focal
  relationship remains visible and the alt text carries the full meaning.
- Give flex and grid children `min-width: 0`. Never conceal broken page overflow globally.
- Test keyboard traversal, 200% zoom, reduced motion, desktop, and a narrow mobile viewport.

## Reject these defaults

Do not ship:

- A centered slogan followed by a generic feature-card grid.
- Purple or blue glow as a substitute for hierarchy.
- Glass cards, decorative blur, or a border around every group.
- Pills for ordinary labels or metadata.
- All-caps tracked eyebrows and decorative section numbers.
- Oversized icons in colored tiles.
- Fake product screenshots or terminal theater presented as the product.
- Tiny gray copy, arbitrary font sizes, or one-off margins that repair weak grouping.
- Several equal-weight calls to action.
- Motion that delays reading or makes a desktop tool feel like a promo reel.
- Claims the current product, docs, or source cannot support.

Restraint is not an empty black page. Realm earns presence through the visible workspace, exact
hierarchy, dense useful detail, and the contrast between quiet chrome and active work.

## Review loop

Render the real result. Review the first viewport, the full flow, a narrow viewport, keyboard focus,
and reduced motion. For product changes, review dark and light modes.

Measure the rendered boxes, not the stylesheet. A rule that says `12px` and a cell that renders at
10 are both true statements — the difference came from the flex or table parent, and only a real
window can be asked about it.

Ask, in order:

1. Is the primary work obvious without reading every label?
2. Is the next action clear, and is its consequence truthful?
3. Does the view preserve the spatial context the user needs?
4. Are type roles, edges, gaps, and peer elements consistent?
5. Can any surface, border, icon, label, or effect be removed without losing meaning?
6. Does every screenshot, chart, or animation carry evidence?
7. Does the implementation reuse tokens and survive responsive and accessibility checks?

Turn repeated corrections into observable rules here, reusable mechanics in the owning CSS or
component, and mechanical failures into tests. Keep the first attempt from fixed scenarios so a
guideline change can be compared against a baseline.

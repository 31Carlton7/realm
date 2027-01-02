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

Inspect the existing implementation before designing. When an approved design runs as HTML, CSS
and JavaScript, carry its structure, styles and motion into the product and connect them to live
state. Compare captures at the same viewport and scale, with the same fixture content in both
themes. The overlay should make any remaining platform or live-state differences easy to name.

Keep the approved skin at the component's call site when it shares behavior with another surface.
A shared QR renderer can draw the same code in onboarding and Settings while each surface owns
its edge and spacing. A translucent card and the artwork it blurs need to share a compositing
layer. Check the painted blur in the built app with detailed artwork behind it.

- Product tokens: `apps/desktop/src/renderer/src/theme/tokens/`, by family, joined in the order `index.css` imports them
- Product component skin and layout: `apps/desktop/src/renderer/src/styles/`, by area, joined the same way
- Shared theme derivation: `packages/ui/src/theme.ts` and `packages/ui/src/themes.ts`
- Marketing tokens and prose styles: `site/app/globals.css`
- App icon: `resources/icon-src/`
- The mark is a cube lying on its side with a doorway cut through its right wall
  (`resources/icon-src/mark.mjs`): a space, and the way into it. Realm's logo is the flat mark, the
  silhouette in one ink with a small doorway knocked out (`mark-flat.svg`; `RealmMark.tsx` in the
  renderer), as the site wears it: in its own blue where the logo stands as itself (onboarding, what's
  new, a space with no icon of its own) and in `currentColor` as a glyph. The three-plane drawing, the
  top `#9cc1ff`, the left wall `#4f8cf5`, the right wall `#2457c4` around a wider doorway, is the app
  icon's alone. Every drawing of the mark is written from that one file.
- The mark is the window starting up, and nothing else that loads. While a window is put together it
  shows the theme's own page and the mark in a tint of it, the pressed fill laid on the page, with the
  quiet ink swept across it as a shimmer at the working label's tempo (the owner, 12-29: "instead of
  blue make it just like white or semi-transparent… use the main theme background"). The ground is
  there from the first frame, from the colours the last window painted (`main/boot-colors.ts`), or
  Realm's own theme in the Mac's appearance on a first launch, so no
  part of the sidebar or panes is seen arriving; the mark itself waits a moment, so a warm launch shows
  the ground alone. It comes down the frame after the booted window is drawn, growing a little as the
  ground clears into the app, never on a timer of its own, and a boot that hangs still takes it down.
  An unanswered request tells us nothing about whether the workspace is empty. Keep the person's
  place while waiting and offer a retry before suggesting anything that could interrupt their work.
  A pane waiting on its first answer (the Documents home, a pull request's tab) shows the grid loader,
  not the mark (the owner, 12-29: "simply just do the regular grid like loading icon"). The browser
  pane's error page keeps the mark as its own glyph, in the accent, and its shimmer while Reload is
  in flight: there the mark is the page's content, not a pane loading.
- The app icon is the three-plane mark on a near-black body (`#15161a`), one look that holds in a
  light Dock and a dark one. Every Dock choice shares the same flat planes and open doorway
  (`resources/icon-src/icons.mjs`). Each major release adds a colourway. Keep the person's choice
  when the drawing changes, and show the same choices in setup and Appearance. The body
  and its shadow are macOS's own, measured on the machine rather than recalled from a template
  (`shape.swift`): an app icon whose body is not the system's shape is shrunk onto a grey plate, which is how the last one
  sat in the Dock. From macOS 26 an app that ships only an `.icns` is plated the same way at 32 pt and
  below however exact its body, which is the big white border Force Quit and Finder's lists showed,
  so the bundle's icon is an Icon Composer document (`resources/icon.icon`: one flat layer, no glass)
  that the build compiles into `Assets.car`; it fills the body at every size. The artwork carries no edge light of its own, because macOS lays its glass edge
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
- The rail can light two things at once, and the space reads first. The current space always takes
  the full mark, a tile behind its icon and a pill of ink at the window's edge, because it owns the
  column beside it. A destination chosen on top of it (Home, the Library, Connections) takes the
  lesser mark: a hairline ring and a shorter, quieter pill in the same place. The profile takes the
  full mark on its own pages, where the column is not a space's.
- The prompter is three things stacked, and only the middle one is a card. The card holds the
  message and nothing else: the attached files, the words and one row of controls, with no rule
  inside it. What the session is doing floats over the card as a pill, and where it works (the
  checkout and its usage) sits under it as a quiet line, which never repeats the session's name
  (the owner, 12-05, on "Sending to"). Both are about the send rather than part of it, and as rows inside
  the card they were what the owner was not sold on (12-01: the borders, and how the top and bottom
  rows were arranged). In an empty session the greeting and the card are one block, centred a little
  above the pane's middle, and the line under the card hangs below the block. The card is exactly as
  wide as the text column, edge for edge with the prose (the owner, 12-21: "the prompter should be
  just as wide as the text"); a setting that widens the text leaves the card at its own width, centred.
- Where a started session is moved is not a layout's choice. A layout that drops the checkout chip once
  the first message is sent (One row, under) leaves the move in the session's ⋯ menu, as Move to beside
  Share as web page, in every layout: a row that comes and goes with a setting reads as a fault. It lists
  the chip's own targets in the chip's own words, and opens the same Move sheet.
- Attached files are one row of squares at the head of the card, every file the same square (the
  owner, 12-21: "square previews instead of pills"). When they do not fit, the row ends in a square
  that counts the rest and opens them in place on more rows, with Show less at the end. They never
  open in a sheet, and the row never scrolls sideways. Squares lost once because they were mixed with
  wide file cards, three of which filled the row; one size for every file is what keeps the row's
  count honest.
  A file is that square wherever it travels with a message: in a queued message, in the quick chat and
  the review's prompter, and in the message once sent. A terminal view prints it as a terminal would.
- An empty page or pane is one shape (`EmptyState.tsx`): a glyph, a title, one line and at most one
  primary action, centred in whatever it fills. The glyph stands alone in the quiet ink. A dashed
  tile at rest says "drop something here" where nothing can be dropped.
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
  fields and buttons a size up from a toolbar's, on the search field's and the button's own skins
  and the same corner rung, so a bigger control keeps the curve of the Documents search field and
  its New button. The card, the fields and the buttons thin with the pane by the prompter's number,
  and nothing on them casts a shadow (the owner, 11-18, on the old page: "very minimal and small",
  "maybe bigger inputs").
- A page's head scrolls away with its page: it is the first thing in the column, never a band pinned
  above it (the owner, 10-05: "the header shouldn't be sticky at all"). Pinned, a head is chrome the
  page keeps paying for at every scroll position to repeat a name the bar already holds. What stays
  put is what is used while the content moves — a page's rail, a sheet's title and its decision, a
  long table's column heads — and nothing else.
- Every page in a space's column starts its content the same step below the head, and a list's
  toolbar is one row: the view, the search and the action at one height, flush with the rows' left
  edge, the search taking the slack. Stacked, the Sessions page's three controls at three heights
  read as crammed and misaligned (the owner, 12-05, circling them). Its controls and rows are flat,
  and under the pointer they take a tint of the ink rather than the solid step a wall turns the
  fills into (12-05: "slightly transparent, not fully full").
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

Past the hero, each section is a place rather than a colour. The hero stands on the page's sky, and
every section after it is set in one of the worlds the app opens new sessions onto, with one
component from the app in it (`site/components/landing/Landing.tsx`). A palette change per section
would be the card stack this section refuses, wearing colour.

The page is a SEQUENCE, not a grid: one claim per section with its picture under it at the column's
full width, ending in the questions a reader actually arrives with and one concrete next action.
Source order is claim, then evidence, so the stacked layout reads the right way round. If sides
ever alternate, alternate in CSS rather than by reordering the markup, for the same reason. A
capture the copy names has to exist, and a missing one fails the build: a picture of a different
feature under a sentence is worse than no picture.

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
so no light edge comes with it, and carry its real corner (the picker's squircle, the prompter's)
as alpha, with a shadow cast from that shape rather than a box of ours. A crop that hides
rows of a real list to fit says so in its caption.

A paragraph never ends on a word or two alone. Balance a short lede's lines, or narrow its measure,
and check it at every width it is laid out at; the words stay as written.

## Surfaces and depth

Realm is dark-first. Its neutrals are ten tokens, and nothing is drawn in a grey outside them:

- `--page`: the window ground, where the window's material shows through, and the frame round the sheets
- `--canvas`: the face of the sheets in the frame: the sidebar, and the panes, which the transparency
  setting thins
- `--fill-1`: cards, groups of settings, the prompter's floor, a well on a pane
- `--fill-2`: hover, fields, chips at rest, a well inside a card
- `--fill-3`: pressed, a selected row, a chosen segment, a switch's track when off
- `--line`: every hairline
- `--line-strong`: an edge beside focus, a radio's ring, a divider being dragged
- `--ink`, `--ink-2`, `--ink-3`: primary, secondary, and quiet text

The three fills and the two lines are alphas of the ink, not solid greys, so each takes the colour
of the pane, the picture or the glass under it (the owner, 11-17, on transparency everywhere; 12-01:
not a million greys, just enough to do the job). The order is the same in both faces: page, canvas,
then the fills in turn, each a step toward the ink. A theme gives a surface, an ink, an accent and a
contrast, and the contrast scales those five alphas. A wallpaper's dither is the one thing an alpha
must not carry: through a 5% card its dots read as lying on the words (the owner, 12-03). Over a
wall each fill is the same step laid on the canvas as one solid colour, which is what the wall's own
ground is, so a card looks the same with or without a wall behind it.

Colour past the neutrals is fenced into four sets:

- One accent. `--accent` is the focus ring, selection, a switch that is on, the unread dot and
  links; `--accent-ink` is accent text on the ground; `--accent-tint` is a selected row's wash;
  `--accent-fill` is the primary button and send.
- Three states, each an ink and a tint: green for done, added and allowed; orange for needs you and
  warnings; red for failed, removed and destructive. Orange is never an error and red is never a
  warning, and none of the three is decoration.
- Identity colours (a space's colour, teammates, chart series, agent marks, syntax) say WHICH thing
  it is. They never mark a state and never fill a button.
- Engine colours are identity colours, one pair to an engine: `--claude` is Claude's orange and
  `--codex` is ChatGPT's teal, chosen over blue so Codex never reads as the accent (the owner,
  12-01). The first of a pair is the mark and its lines; the second is the quieter tone for fills
  and stacked bars.

Rules:

- Let large work areas rest on `canvas`. Do not wrap every section in a surface.
- Use surface contrast before adding a border.
- Edges are quiet. The ordinary line (`--line`) is faint because nearly every one of them runs
  beside a change of surface that already carries the boundary. A window of controls each wearing a
  bright ring reads as outlined rather than as surfaces. A FILL is not an edge: a switch's track, a
  progress track, a scrollbar thumb or an idle dot uses `--fill-3`, so softening the edges can never
  make a control disappear.
- A hairline earns its place only where content genuinely passes UNDER a fixed edge. A bar that
  is a flex sibling above a scroller is not that — the scroller clips at its own edge and
  nothing ever crosses the line. The test is mechanical: is the element sticky or absolutely
  positioned over the thing it is ruling? If not, the rule is decoration, however reasonable
  the story told about it. Chrome above content may take a seam; chrome above more chrome may
  not, and two stacked seams in the same 60px is the failure this rule exists to catch.
- Hairlines separate structure. Shadows indicate elevation, and a card is not elevated: it is its
  fill and nothing else. The owner took the edge off first (10-19: "I don't like having borders… it
  feels cheap") and then the lift (11-15: "I dislike cards with shadows here, I think they shouldn't
  have any if anything"), so a card has no lift and nothing runs along any edge. Where a card stops
  reading against its ground, the fix is the step between the two fills, never a ring, an edge or a
  shadow. The light face's paper is white or a hair under it, so there a card steps the other way:
  under the paper, toward the ink, as grey grouped boxes sit on a light window. What floats over
  content keeps its shadow: menus, popovers, sheets and toasts, and the prompter keeps the raised
  one (Elevation). A thing a person picks up rather than reads (a file wherever it is shown, a saved
  turn, the device's toolbar) stands on the same surface through one lift of its own, the owner's
  10-05 rule that they all match. A file named on a line of a list is read rather than picked up, so
  there it is its mark alone, as a file tree draws one: the Documents home once set every row's mark
  on a lifted tile, and a column of small raised squares read as cards down the list (the owner,
  11-17: "just show the icon itself and no background"). A picture in the transcript stays its own
  frame.
  The one edge a card wears is for standing on a wall. Over the dither or a person's picture a card's
  fill alone sank into the dots (the owner, 12-29: "on the custom dither backgrounds we'd want them to
  come up a bit more readable"), so the cards that stand on a page or a transcript (a reply's files,
  the Usage cards, a group of settings, the Edited card) wear one hairline in `--card-edge` on their
  own curve: fainter than a grey glyph, no lift, no lit edge, and under the pointer only the fill
  answers. It is one token and one rule (controls.css, "A card on a wall"); a card joins by name.
  Your own message in a session wears the same line, inset so the bubble keeps its size (the owner,
  12-29: "I just want it to look good and blend in, not like a really harsh, strict border"). Over a
  picture in dark the bubble is darker than what is round it, and the card's line lands on the
  picture's own colour and vanishes, so there it takes twice the ink (`--picture-edge`). Judge an edge
  by the two colours it stands between, not by its alpha. The bubble is solid over the dither, as every
  card there is, and keeps the brightness its veil had: a see-through fill lets the dots print through
  the words, and they read as lying on top (the owner, 12-29: "the dither background effects should
  always be behind the text, the cards, everything"). That holds for the small grounds too, the code in
  a sentence and a red "Failed". Only a picture shown as it is, which has no dots, still comes through
  the bubble. Floating things (menus, popovers, sheets, toasts) are not cards: they hang over whatever is
  behind them, and keep the floating lift.
- For now, the sidebar's column, the browser pane (its strip included) and the edges beside them
  are opaque, under every look and both faces, Glass included (the owner, 12-05: "I don't want any
  more transparent elements in the app for now", and maybe later). They stand on the grounds the
  translucency controls come to at their solid end: the browser and the side panel's edge on
  `--canvas`, the frame's rim on `--page`. The column is on `--canvas` too, so the sidebar, the session
  and the side panel are one colour and only the frame between them differs (the owner, 12-29: on the
  page, lifted a step in dark, it read "slightly lighter and a slightly just different shade").
  The chrome round the panes (the rail, the title row and the side panel's tabs) is on `--page`, as
  the frame is (the owner, 12-21): a row that is
  see-through in one pane's bar and solid in the next reads as two colours at the seam, so the row is
  one solid ground or none of it is. The controls and their tokens are kept, and the pane slider
  still moves the panes, so translucency here can come back by pointing these surfaces at their old
  grounds. Under the same ask, every menu and popover
  (the model picker included, which was glass in dark), first run's setup panel over its artwork, and
  the Documents pane's page are opaque too: the menus and the panel on `--canvas`, and the page under
  the Documents strips on `--canvas` whatever the pane slider says. The slider is kept and still moves
  the other panes. `opaque-surfaces.test.ts` holds them to it.
- What stands beside a session as the session does — the sub-agent viewer, the Documents pane's row
  of open files and the document's bar, the machine viewer's well, and a terminal in the side pane,
  in Native terminal or pinned at the pane's foot — is the session's ground exactly, and gets there
  by painting nothing over the panes' one sheet. Each had a ground of its own (a fill, the window's
  page, the canvas) and read "a bit darker" beside the session (the owner, 12-06). Never repaint the
  sheet's own see-through ground on top of it either: two layers of it composite denser than the one
  under the session, 60% over 60% is 84%. What floats over other content (the terminal dock unpinned
  over the transcript) keeps the canvas, since a clear one would show the words under it.
  Over a wallpaper the Documents pane's two strips take the canvas the document stands on, which is
  the session pane's ground, so the open files, the document's bar and the page are one colour and no
  dot of the wall shows in them (the owner, 12-17). This corrects a first reading that stood them on
  the panel strip's colour, the title row's: they belong to the page, not the strip above. The active
  file's pill there is the fill step dark mode uses, since in light mode the canvas it otherwise paints
  is the row's own colour.
  The same holds for the sub-agent viewer: over a wallpaper the session's ground is the canvas its wall
  is laid on, not the panes' sheet, so the Agents tab keeps the canvas under an open sub-agent, beside
  the session or as a pane of its own. Painting nothing there showed the desktop through it at a
  see-through pane (the owner, 12-18). "Paint nothing" is right only where the session itself shows
  the sheet. That holds for every tab of the side panel, whatever its kind, so it is the panel's to
  decide rather than each pane's: over a wallpaper the panel lays the canvas under every tab, and
  with none it paints nothing. Left to each kind, the machine tab was the one still showing the
  desktop beside a solid Documents pane (the owner, 12-22), and the next new kind would be another.
  A pane of the split that is not a session follows the same rule: over a wallpaper the layout lays
  the canvas under it, whatever its kind, and a session's pane is left to lay its own wall (the
  owner, 12-22, for the Computers pane and "basically every other pane"). A session in Native
  terminal lays none, since the agent's own TUI is drawn there, so it takes the canvas too.
  The viewer's prompter stays solid on that ground, as the quick chat's does: nothing of the window
  shows through a field.
  `session-ground.test.ts` and `session-ground-live.mjs` hold them to it. Where the rest of this section describes
  the column, a picker or the setup panel as see-through, read it as the design waiting to return,
  not the current one.
- No liquid glass, and no translucent slab, anywhere (the owner, 11-04: "I don't want this liquid
  glass like nav background anywhere else in the app"). A bar, a menu, a sheet, a card or a button
  never wears a backdrop blur or a see-through fill of its own, unless a person turns Glass on
  (below). The window's material shows through two grounds only, each on its own control: the frame
  (the rail, the sidebar's column and the strip across the window's top), and the panes' one ground
  under the rim. The prompter is the surface that follows a ground rather than standing on its own:
  an opaque card on a pane thinned by its slider "sticks out like a sore thumb" (the owner, 11-16),
  so the card and the tabs above and below it take the pane's alpha a step denser, all the way down
  with it, and go solid with the pane under Reduce Transparency. Its words hold by moving their ink,
  not by holding the fill: as it thins, the hints step toward the quiet ink and the quiet ink toward
  body ink. The tab that touches the card is seated on the card's own curve, so see-through pieces
  meet along one edge, with no band and no notch. Its lift is the raised one (Elevation), a contact
  edge and a short fall, because a dark halo round a card you can see through reads as dirt rather
  than height (11-17: the shadow "sticks out like a sore thumb"). With no picture it keeps its fill
  rather than going clear: clear, its quiet words measured 3.95:1 over the worst material at pane 0
  against 5.15 on the 40% fill. The strip over the panes once read as a frosted band because the
  reading dissolved up into it; nothing scrolls under it now. The controls at the head of the
  Documents home follow the same number for the same reason: the search field and New were the two
  solid things on a pane thinned to its end (the owner, 11-17), so they thin with it in every state,
  and the pointer never brings a solid button back.
- A surface over a picture borrows the picture's colour, never the theme's grey. Over Synth Coast a
  denser prompter was a grey slab with a grey-brown halo, and neither carried the purple (the owner,
  11-17: "the coloring isn't the same like purplish coloring like the blur doesn't really follow
  that"). So over a picture or a loop the prompter and its tabs have no fill and no lift; their
  ground is the picture behind them, blurred, and taken toward black (light: toward white) by
  brightness and contrast inside the same backdrop filter (`--picture-ground`), one number for the
  dim. Clear, a choice in Appearance, is the picture as it is with only the ink moved. The picture
  runs under the card rather than clearing round it, because the blur can only borrow what is there:
  a hole round the card showed the window's material through it, which is where the halo came from.
  The blur stays inside the pane, which isolates over its picture, so it samples the picture's
  canvas and never the material. Your own message follows the same ground: see-through by default,
  thinning with the pane as the prompter does, and over a picture the picture itself under the same
  dim as a veil of pure black or white (the transcript is the edge blur's backdrop root, so a bubble
  cannot blur the canvas, and it stands on the track's blur already). Theme colour keeps the theme's
  solid bubble for whoever wants it (11-17: "with the option to have it be the same as the theme").
  `prompter-ground.test.ts` refuses a theme fill or a shadow on any rule scoped to a picture.
- Glass is a material a person chooses, once, for the whole app: Settings > Appearance > Controls,
  Plain by default (the owner, 11-17: he turned the prompter's glass on, saw nothing, and asked for it
  "throughout the app"). It goes on what floats or is pressed: the prompter, its pickers, the
  selection bar, the selected segment of a segmented control and a switch's knob. The lifted
  prompter's Canvas and default wallpaper treatments keep the approved fill, blur and rim across
  both control styles. Match pane and Clear over picture use the fitted lens when Glass is chosen.
  The knob is solid white in both faces, as macOS draws it, and its glass is the rim round it:
  at 60% white the accent came through and the knob read pale blue (11-20). What is read stays
  plain (a page of settings, a sheet, the transcript, the sidebar, the palette, toasts), because glass
  there costs contrast and shows nothing. Glass is a lens, a slight blur and a highlight, never a fill
  of ours: over a picture it lays no surface and no shadow, only a dim, so it carries the picture's
  colour. In dark the dim is measured off the picture each time it is drawn, the least its words need,
  because the picture's own fixed dim took the glass to navy over Synth Coast's sun where macOS's
  glows orange (the owner, 11-18: "the liquid glass throughout the app looks very off, looks nothing
  like the macos version"); light keeps the picture's own. A lens can only bend what is behind it, so the first Glass did nothing: the card
  bent its own grey face, and the hero had cleared the picture from under the card, leaving the
  window's material, which an in-page filter cannot see. Glass that does nothing is a setting that
  lies; prove it with a card of stripes under it before tuning a number. A lens is drawn for the box it
  bends, at its own size: one map stretched over every picker bent almost nothing. And a frost over a
  see-through pane is no frost at all, because Chromium lays a backdrop filter's result over the
  backdrop rather than in its place: between the words the pane is clear, so the blur was a haze over
  the same words still sharp under it, and the picker read as a dark slab with the transcript showing
  through (11-18). The frost is drawn inside the lens over the pane's own ground, nearly opaque, so the
  words soften under it and no fill of ours is laid on top; off a picture the prompter keeps its tint.
  Every glass surface wears its own fitted lens, the prompter, a selected segment and a switch's knob
  as much as a picker, each with its own bezel: a stretched map is the thing macOS's glass never
  looks like, a rim of the same width on every edge whatever the box. Its light is specular and runs
  the whole way round, brightest top left and again bottom right, never a single lit top edge. A
  number in a filter is not a number until it is measured on the screen it draws on: Chromium reads
  a backdrop filter's blur in device pixels but its bend in CSS pixels, so the picker's 10px frost
  drew 5px on a Retina screen and the transcript still read through it (11-18, bars under three boxes).
  One attribute on the root carries it, cleared under Reduce Transparency, the Mac's Low Power Mode or a
  renderer that cannot draw `backdrop-filter: url()`, and the choice comes back when those clear.
  Settings names whichever one is holding it back, under the Controls row, with where in System
  Settings to change it, so the choice never reads as one that did nothing. Realm's own Low power
  does not hold it back: it has already stilled the picture behind the glass, and holding glass back
  there is why the owner, who keeps Low power on, chose Glass and saw a solid slab (11-18).
  Nothing inside a glass panel is a solid step either. The picker's effort track, its account's well and
  the row the pointer or the arrows are on were the opaque hover fills, and on the frost they read as
  grey slabs laid on glass (the owner, 11-18). They are tints of the ink, the lit row one rung more with
  the rim's light round it, so the picture's colour runs under them and the row still reads as chosen.
  Plain follows the same rule wherever there is something to see through. The account switcher's well
  and the row under the pointer are those tints in either look. The picker itself keeps its opaque
  surface over a picture as well as without one, for now (the owner, 12-05: no transparent elements).
- Chrome over scrolling content takes the edge blur, the Photos toolbar's treatment: the content
  softens and runs out as it reaches the bar, and no band is drawn. Two parts, each doing one job.
  The scroller's mask (`data-dissolve`, depth `--fade-h` / `--fade-top-h`) takes the content's alpha
  to zero, so the fade reveals the ground that was always there. The blur (`useEdgeBlur`,
  `edge-blur.ts`) takes its detail: none at the band's inner edge, growing to a shallow blur
  (`--fade-blur-near`, 2px) 60% of the way in and a deeper one (`--fade-blur-far`, 6px) at the bar, with
  no fill, so nothing has an edge. It is a filter on the scroller, which puts the blurred content in
  place of the sharp. It was two backdrop-blurred bands over the scroller, and a backdrop filter is
  laid OVER its backdrop: on the content's clear ground every line under a bar read twice, sharp with
  a blurred copy on top (the owner, 11-18, "Ask before deleting" doubled under Settings' bar). The
  radius grows in short steps, each cross-faded only into the next, because a sharp line faded
  straight into a 6px one is the same doubling. The transcript (under the pane bar and the prompter)
  and a page's column wear it; Low Power and Reduce Transparency drop it and keep the mask.
  Under the prompter the band starts at the CARD's top edge and runs on behind the card, never at the
  top of what floats over it (the pills, the tray): starting there smeared the turn's file cards above
  a Working pill while nothing covered them (the owner, 12-21: "blur right behind it"). So the
  transcript is sharp all the way down to the card and passes sharp under the floating pieces, which
  stand on the card's own fill and blur, and the scroller's padding still brings the last line to
  rest clear of all of them. The phone's composer follows the same rule (below).
- Everything else is a plain surface. Menus, popovers, sheets, the palette, toasts and quick chat
  are an opaque `--canvas` with the floating lift; cards are their fill. Nothing scrolls under them,
  so a blur there has nothing to say. A scrim that dims what is behind a modal is a dim, not a
  material.
- The quick chat panel is the one window of Realm's that opens over another app, so it behaves as a
  guest there. It takes the keyboard without becoming the front app and gives it back when it goes,
  it comes with no Realm window behind it, and Escape puts it away and deletes nothing: a key
  pressed to get out of the way never costs a conversation. A panel hidden from a share hides its
  typing too: every key that opens it gives it the keyboard, so nothing typed into it lands in the
  call's app (the owner, 12-02), and leaving typing with that app is a setting, not the default. It is laid out after ChatGPT's companion
  bar (the owner, 11-25: "mimic it as much as possible"): it opens as one capsule 40 pt tall in the
  display's bottom-right corner, with everything it offers inside that capsule, the assistant's mic
  beside send rather than a round button of its own. Once a question is answered the answer stands
  over it as a pill (how the turn stands, the question as its title, two lines of the reply) and the
  capsule turns into a toolbar of new chat, the assistant and expand; a key typed there starts the
  next question. Expanded, a card grows up out of the bar with the whole chat and its Save row, as
  tall as what it holds, and a question the agent is waiting on opens it, because a pill cannot hold
  the card that answers it. The bottom edge is held still throughout. The empty bar goes when the
  keyboard leaves it; one holding anything does not. Its shapes narrow into their right end on the
  way out, as they widened out of it on the way in. Each shape stands on macOS's own frosted
  material, cut to its outline by main, so the desktop's colour comes through it and the window
  round the shapes stays clear (the release captain, 11-25: the first pass's flat ground did not
  read as ChatGPT's). A CSS animation cannot move a native view, so the page drives the way in and
  out a frame at a time and the material is sent the same numbers. Over the material Plain lays the
  card's surface at the panes' reading point, because the app behind it is a desktop nobody chose,
  and Glass lays nothing but its rim of light; where the material cannot be cut, Glass keeps Plain's
  ground, and Reduce Transparency makes it solid. Until it is saved its card says
  Quick chat, never a session's placeholder; saved, it says the name it has in that space. What
  Settings says about hiding it from screen sharing is what was measured and no more: left out of
  screenshots and screen recordings on this Mac, still listed without a name, and a call seen from
  the other side unchecked.
- The window is a frame with sheets set into it. The rail and the top row across the whole window
  are one ground, a step off the sidebar's, and the sidebar's toggle, the panes' bars and the side
  panel's tabs all stand in that strip (the owner, 11-11: the outer colour on the top strip and the
  left side "should also go around the top of the right panels"). Under it the sidebar's list, the
  panes and the side panel are sheets beneath one rim that runs along their tops, comes down the left
  edge beside the rail, and rounds the corner at each end of the window. The strip is every sheet's
  gap, so a pane's content starts where the sidebar's list does, and the strip and its corners belong
  to the window rather than to the panel, so a panel that closes leaves no band behind. The lines
  between sheets (the column's seam, a divider between panes side by side, the panel's edge) start
  at the rim: a line through the strip is chrome ruled off from more chrome. Where one pane's strip
  meets the next in that row, a short hairline the height of a tab's label stands on the seam
  instead, so the eye can tell whose controls are whose without a rule cutting the row in two (the
  owner, 12-04: "small dividers between the pane upper strips"). The side panel's tabs are in the row
  itself, beside the window's toggles, and what the tab shows (a document's head, a page's toolbar)
  starts right under the rim; a row of tabs of their own under the strip was a row of chrome paid
  for twice. Documents is the one tab with a second row, because what it holds is many: its tab
  names the pane, and the open files are a row of tabs under the strip, as a page's toolbar sits
  under its tab (the owner, 12-05). Laid into the strip beside the panel's own tabs, the files read
  as peers of a browser and a terminal, and he asked for the row back. A pane in a rounded
  corner rounds its content to it; a native view there still draws square. Move the CHROME a step,
  not the sheet: the grounds are the ones the translucency controls are calibrated on. The rim is
  the rung lighter than both sides of it, as Codex's is (chrome 60, sheet 47, rim 65, measured).
- A group of settings is a card in Codex's grammar: a step ABOVE the ground it stands on, its rows
  divided by hairlines inset from both ends (Codex, measured: page 41, card 47; its file tiles go
  further, 16 levels up, because a tile is an object you pick up and a card is a group you read). It
  is not a well. The rows were once a shade BELOW the page, and a group of controls that reads as a
  hole in the page reads as nothing in particular. The fill is `--fill-1`, an alpha rather than a
  colour, because the ground under a page is the pane's translucent canvas and the card has to step
  off whatever that came to. The run of rows is one card: the first row takes the top corners, the
  last the bottom corners, and a row under another hands its top to the divider.
- The step is a card's boundary, and nothing is drawn round it. Codex rings its card a rung lighter
  than both sides (rim 57); Realm's rim did the same until it measured brighter over the card than
  the card stood over the ground (10-18, "a border fighting the card"), and softened to less than
  the fill it still read as an outline (10-19). A divider between a card's rows is a line and keeps
  the line's weight.
- A hairline with NO change of surface beside it is the whole boundary. The ordinary line is sized
  for the ordinary case, where a surface step carries most of the boundary and the line only
  sharpens it. Where both sides are the same ground, as between two panes, nothing else is there,
  and panes once read as one wash, reported as dividers that "disappear". Two tells that this is
  what you are looking at: the surfaces either side resolve to the same token, and the reliable way
  to see the line is to put the pointer on it, which is the hover state doing the resting state's
  job. Measure such a line on the screen, in both faces, before trusting `--line` to carry it.
- Do not assume the light face mirrors the dark one. Black on a near-white ground loses more of
  itself than white on a near-black ground, so the same step down the alpha ladder lands weaker in
  light — the divider needed a heavier step there to reach the same reading. A per-mode value that
  looks inconsistent in the token file may be the only consistent thing on screen.
- A native view is not on the same plane as the interface. A `WebContentsView` composites ABOVE the
  window's DOM unconditionally, so anything the renderer draws beside one — a divider, a ring, a
  focus outline — loses to it and cannot win back. Give such a view bounds INSET to the pixel grid,
  never rounded to it: an edge rounded outward covers the pixel next door, and the pixel next door
  is usually the only boundary the layout has. Losing a hairline of page content at the edge is
  invisible; losing a divider is not.
- A native view follows its box's LAYOUT, and a transform is not layout: a box moved by an entrance
  tween fires no resize, so a view placed mid-tween stays where the tween began. So a browser tab's
  slot has no entrance: with nothing moving it, its box is at its final rect the moment it is
  shown, and its view shows on the next frame at that rect. Never hold the view back to wait for a
  tween to settle; take the tween away instead.
- What stands in for a page — a new tab, a page on its way, a page that did not load — is the pane's
  own DOM with the view hidden, never a document loaded into the view. The view is opaque, because
  pages assume a white canvas, so anything drawn inside it is a slab of another colour under the
  pane's translucent chrome; the browser pane's "lighter strip" was its host painting the panel tone
  where the view would be. The view comes back once its page has something of its own to show.
  Nor does the host paint the page's white behind a page that is showing: the view trails its box by
  a pixel through a resize, and that white read as a ring round the page (the owner, 12-04).
- What belongs to one element on a page is drawn on the page beside that element, not in a dock at
  the pane's foot. Design mode's Ask box opens under the selected element, opaque in the prompter's
  colour with the prompter's lift; the inspector beside the page holds what is about the edit as a
  whole (its fields, its versions, where the edits go). A bottom pane for one element read as a
  second window (the owner, 12-04).
- Something that must be SEEN beside a native view moves off it rather than being drawn under it: the
  toast stack slides along the window's foot, a tooltip flips or goes beside its control, and where no
  spot is clear a tooltip goes back to the system's own (macOS draws it above every view) while the view
  under the toasts gives up a strip of its foot, on the pane's ground, for as long as they are up.
- Contrast claims about a hairline are pixel measurements, not stylesheet readings. What `8% white`
  comes to depends on the ground it lands on, and no amount of reading the CSS will tell you. Take
  the mean luminance either side of the line and the line itself, in both faces, with the line
  removed as the mutant. `pane-divider-live.mjs` and `sidebar-edge-live.mjs` are the pattern.
  Know what the capture cannot see: a CDP screenshot renders the DOM only, so a native view over the
  surface under test is simply absent from it and every reading comes back clean. When a native view
  is in play the evidence is a real screen capture or an argument about the geometry, not a
  `Page.captureScreenshot`.
- A ring is one stroke on one curve. A hairline traced INSIDE a clip that rounds the same corner —
  an inward outline on an `overflow: hidden` group — is two anti-aliased edges half a pixel apart,
  and every corner of the permission chip group rendered as a thick dark arc. Draw the ring on an
  overlay that carries the corner itself, and give it to the segment rather than the group, because
  the ring is also a per-segment decision: a segment that is FILLED (Full access, Ask, Plan) wears
  no ring on its side. The fill already says "control" there, and a hairline over a tint reads as a
  second, disagreeing edge.
- A join inside one object takes the ring's TOP away, never its sides. The strips stacked above the
  prompter once dropped the whole ring at each join, so no hairline would cross the band, and the
  lower strip's sides went with it: its fill is the pane's own ground, so the ring was its only
  edge, and the git footer under the plan strip read as an open-sided box right where the card
  tucks over it. The painter leaves a ring's top open (`--sq-ring-open`), and the sides run on into
  the card's own edge. An edge the fallback draws as a box-shadow is the fallback's alone: under the
  painter it traces the squared border box, a second ring with square corners and a seam.
- Floating menus, palettes, sheets, composers, and overlays use the shared lifts named under
  Elevation. Never invent a single heavy drop shadow.
- The blue accent is a condiment: focus, selection, progress, links, and primary actions. It is not a
  background wash.
- A word or a mark on a solid accent fill reads at 4.5:1 or better, in every theme, in both modes,
  at rest, on hover and pressed. The accent itself is a mid blue (white on Realm's dark #3d9aff is
  2.9:1), so a filled control never paints with `--accent`: it paints with `--accent-fill`, the same
  hue and chroma solved for its label (`packages/ui/src/accent-fill.ts`, target 5:1 for the bevel's
  headroom). White is the label while the fill stays within 0.16 L of the accent — Realm's own fill
  is 0.136 deeper, white at 5.0:1 — and past that the label goes to the theme's dark pole and the fill
  brightens (Dracula, Nord). Codex is no exception: Codex itself writes black on #3a83f7, but the
  approved buttons are white in both faces, so its fill deepens to #216adc for white at 5.0:1. Hover
  and press step the fill AWAY from its label, deeper under white and brighter under a dark label, so
  no state reads worse than rest. `--accent` stays the bright one, for rings, links on dark,
  progress, dots and highlights — the marks that carry no word.
  A destructive button is the same rule in red: `--danger-fill`, solved the same way (Realm's dark
  red 0.102 deeper, white at 5.0:1), never the bare `--red`, which stays for error text and dots.
- Images and screenshots get a one-device-pixel inset outline: pure white at low opacity on dark
  surfaces, pure black at low opacity on light surfaces. Its colour is one token
  (`--picture-outline`) that flips with the mode, so a new picture takes its edge rather than
  writing a pair of literals.
- Never let a backdrop blur reach a translucent window surface. A filter over the window's own
  transparency composites toward the material, so the band reads as a smudge. The edge blur is a
  filter on the content rather than a backdrop filter for this reason among others, and the fade itself
  is the scroller's mask, which paints nothing. A wash to a fixed tone is wrong for the same reason — it
  stripes a translucent surface with a colour the material shows straight through.
- Translucency is not free and is not uniform. What shows through a pane is the desktop, which nobody
  chose, so the point where reading holds is derived from the type rather than picked by eye: the
  sidebar holds labels and starts at 55%, and a pane's reading point (`READING_PANE_ALPHA`) is where
  body text would cross WCAG AA over the worst desktop (`pane-ground.test.ts`). The pane's DEFAULT is
  not that point. The owner wants the window as see-through as it goes out of the box (11-17: "by
  default, we should have the maximum amount of transparency turned on"), so a pane starts at bare
  material and the slider is how a person buys reading back over a bright or busy desktop; the
  control says so in words rather than stopping anywhere (11-15: "very very transparent, instead of it
  being capped"). A new default reaches only a home that never moved the control. The value is written
  when the slider moves and never at boot, so an unset key is the one honest reading of "never chose",
  and a value set by hand, the old default included, is kept. The reading point still does work: the
  prompter is solid there and the light face's range starts there. Each has its own control:
  a see-through sidebar beside solid reading is a reasonable thing to want, and one control could not say it.
  A claim about what the material does to contrast is a real screen capture, never a CDP screenshot —
  the material is not in the DOM.
- A page over the panes (Settings, and every destination page) stands on the panes' own ground and
  paints none of its own (the owner, 11-17: the settings panes "should also reflect the transparency
  that we use in the session panes"). A page that paints a ground is either opaque beside see-through
  sessions or a second layer of the same alpha, denser than a session at every setting. So the page is
  clear, and the panes it covers are hidden rather than painted over, because a clear page shows
  whatever is under it.
- The material is the system's grey, so an alpha is drawn for a palette, not for every palette.
  Realm's own dark ground is a near-grey that reads as itself at 55% over it; a theme with a hue
  mixed 55% into grey reads as grey, and a Rosé Pine sidebar beside Rosé Pine panes stopped looking
  like the theme. A ground the material would wash out — the light face, a hued theme — starts its
  range higher on the same control, so a theme is the theme everywhere it is worn.
- A picture of the window that leaves the window — what Select in Realm attaches for an agent — is
  laid over the theme's page colour first. The capture holds the DOM's alpha and none of the material
  behind it, so a translucent ground comes out clear, and light ink on clear pixels is nothing at all
  in a viewer that puts white behind them. It is the window's own capture or nothing: never inside a
  browser view, which it cannot see, so a pick under one goes without and its chip says so.
- A dissolve belongs to the SCROLLER, not to the layout band that happens to contain it. A fade
  positioned on a parent that also holds navigation is drawn over that navigation: the settings tab
  strip arrived smeared and half-legible the moment the column under it was scrolled, and at every
  width, because the rail is a column beside the content wide and a row above it narrow. The test is
  the hairline's test again — is the thing under the band content that scrolls past a fixed edge, or
  chrome that stays? Chrome never goes soft.
- Every scroller dissolves where it has more to show (the owner, 10-05: "every scrollable surface…
  our signature blur") — a page, a list, a popover, a sheet's body, a strip of tabs, a capped well of
  output — and the exceptions are named, each for what a mask would take: a line read to its last
  character (code, a diff, a command, a formula scrolling sideways), a surface whose own fill or
  pinned heads are in the scroller (a table, a segmented track, a zoomed picture), and the editors,
  whose caret can be on any line. A surface with a shadow never takes the mask itself; its rows
  scroll inside it. `styles.test.ts` holds every scroller in the stylesheet to one or the other.
- Chrome that lives INSIDE a scroller dissolves with it, and nothing can lift it out: a mask applies
  to everything the element paints, whatever its stacking order, and so does an edge blur laid over
  it. Where the scroller only has the mask, a filter bar scrolling into the dissolve keeps its edges
  and reads as a control leaving; under the edge blur it softens like the prose around it. So chrome
  that must stay legible while the content moves belongs OUTSIDE the scroller, and a z-index on a
  control inside one is a claim the browser ignores.
- First run puts chapter artwork behind the setup panel, inside the workspace frame. The panel
  carries the decision on an opaque `--canvas`, with no blur, so it keeps the same readable face as
  the artwork changes (the owner, 12-05: no transparent elements for now).
- An empty session is the one working surface that wears a picture in colour (the owner, 11-10: "a
  bunch of different options… custom images would be really cool"), and it is on by default, setup
  included. Offer a plain canvas alongside the pictures in setup and respect a saved choice,
  including Off. The default is the blue and pink wave from setup's agent
  step, printed through the colour-kept dither, lighter by day and deeper at night (the owner, 12-24:
  "this beautiful blue and pink wave"), because a new session is a place passed through on the way
  to work. Once a chat begins every gallery look is theme tint; there is no choice to keep a look's
  own colours there. With the background Off the panes are never see-through: every session, page
  and side pane stands on the theme's canvas, solid, and the prompter with it, because a pane showing
  the desktop with nothing on it reads as unfinished (12-24). The picture
  stays for the whole chat (the owner, 11-15: "persistent through the chats, but keep the blur a bit
  minimal so we have a clean effect") and its colour does not: the first message settles the same
  picture behind the transcript on the dock's move, in one colour, the theme canvas's own hue, so
  GitHub dark gives blue-grey, a purple theme purple and a neutral one grey (the owner, 12-01).
  Reduce motion makes that a cut. A space's wallpaper and a person's own picture are under the same
  rule: colour only in the empty new session, before anything is sent. Behind a transcript the
  picture is blurred once, by the edge blur's deeper radius, into a still canvas, never a backdrop
  filter over moving words, and each pixel is taken toward the ground only as far as the body, quiet
  and link inks need to keep 4.5:1 over it, since words can scroll over any pixel. That is the least
  dim that reads, and a bright picture pays for it with its brightness rather than the words: the
  light face's link blue, which misses 4.5:1 on plain white already, is held to 3:1 so it leaves a
  picture at all. That hush and that blur belong to the transcript's TRACK, not the pane: the words
  only ever sit in the column, so the column, a little wider each side, takes the whole hush, the
  whole blur and a faint step toward black (light: white), and past it the picture keeps most of its
  light and its focus, reached over a wide feather so the track has no edge (the owner, 11-17: on
  send the picture "shouldn't get so much darker"). A pane with no column yet is all track. The
  still and the loop's shader read one set of numbers (`TRACK`). The picture is printed, not pasted:
  a gallery look or a person's own image goes through a dither in the theme's tones, so it changes
  with the face and the theme, and the colour-kept dither is the empty session's alone. The dither
  sits behind everything: no dot of it shows through the prompter, a document pane or a card (the
  owner, 12-01). Whatever the look, it is under the same two rules: the prompter stands on the
  picture, blurred or clear as the rule above says, and a guard measures every run of text against
  the worst pixel behind it and lowers the picture there until the greeting holds 3:1 and every
  other run holds what it had on the plain ground. The greeting has no surface of its own (the owner,
  12-04: "I don't like having a background"), so before the picture comes down under it the guard
  tries the ground's own colour as its ink, and keeps that where it reads in full. A busy picture costs the picture, never the
  words. In the light face, lowering the picture shows near-white paper, and under the home's group
  names that read as a white patch (the owner, 12-28: "light blurs simply don't work"). A name that
  already reads on the bare picture, in any of its inks, takes that ink and nothing behind it (the
  owner, #1555: no blur behind words that read). Where none reads bare the guard lays the picture's
  own blur instead, darkened from 4% and only as far as the ink it picks needs, so the words stand on
  the picture rather than on a hole cut in it. That darkened blur is whole over the words and fades
  to nothing 48px out from them, with no box and no edge: cut off at a box it read as a sticker
  behind each name, and run out to 160px it joined the names down a column into one smear. The greeting takes none: it keeps its own ink, its flip and the picture lowered only where
  those fail (the owner, #1555: do not change the background behind it). A name takes its quiet ink
  there, then the body ink, then near-white with a halo: one dark shadow round its letters
  (`--picture-name-halo`, the on-media shadow `0 0 3px` at 80% black, laid once), which takes about a
  third off the ground's luminance right beside the letters and nothing further out (the owner,
  12-29: "the shadow behind the text is too strong" of the same shadow laid three times). The blur
  under a name goes to 16% darker, or 24% for a name in its halo; where a bright band still beats
  that, the name stays near-white at 24%, short of its ratio, rather than on a white patch. The picture fills the pane to its bottom edge with no fade there (the owner, 11-11: "this
  image should expand towards the bottom"): the pane's edge ends it the way the top edge does, and a
  fade partway down only leaves a band of plain ground that reads as the picture running out. The
  looks are data (`gallery.json`), and the same file, the effects and the settings keys are what the
  phone reads.
- A full page (Home, the Library, Connections, Schedules, Changes, Settings, a profile) wears the
  space's wallpaper too, quieter than a session does: nearly black and white, low in contrast,
  blurred, and mixed into `--canvas`, so it reads as the page's own tint and the text stays easy to
  read. A page is never a blank ground (the owner, 12-01). The wallpaper is a sibling under the
  content with a filter of its own, so no ancestor of the content takes a filter, a mask or an
  opacity, and glass on the page still has something to blur. Like a session's, it runs to the pane's
  bottom edge with no fade (the owner, 12-17).

The light theme is an equal mode, not an inverted dark screenshot. Use its authored token values.

A theme is seen first in the window's chrome — the title row, the rail and a side pane's tab strip —
so that ring keeps the theme's hue at any translucency (`--chrome-ground`, the theme's page, solid
for now). It carries glyphs, not reading, and does not need the column's see-through range; a hue
mixed thin over the system's material reads as grey. A strip that paints `transparent` is not
neutral: over see-through panes it is the bare material, which is grey under every theme. The row is
one ground from end to end: no pane's bar in it paints a ground of its own, whatever the pane shows.

The window's NATIVE appearance follows Realm's theme setting, not the Mac's. The material behind the
window, and every menu and panel macOS draws for it, take the app's appearance — and Light on a Mac set
to Dark laid a light ground over a dark material, so the whole window came out mid-grey (the sidebar
measured `#a8a8ab` where Codex's measures `#f7f7f7`). `main/appearance.ts` sets it from the preference.
And the light face shows far less of the desktop than the dark one: a wallpaper is almost always
darker and more saturated than near-white paper, so the dark face's alphas read as a grey-blue wash in
light. Judge light mode on a real screen over a dark, saturated wallpaper — a CDP capture has no
material in it and looks fine either way.

Quiet text is text. Text people must read sits on an ink that clears 4.5:1 on every ground it
appears on, in both faces, and so does link ink. The light hint tier once measured 2.4:1, which was
below the floor this file sets and well under its own dark counterpart; a light face may need
different values from dark to reach the same contrast, and that is a reason to author them, not to
accept less. That ink is `--ink-2`. `--ink-3` falls short of 4.5:1 in both faces, so it is left to
what a reader may skip (a count, a placeholder), and a section's name, a time or an age, a run's line
and a session's closing line take `--ink-2`. A time looked skippable on paper and was hard to read in
dark (12-27); its size and its place at the row's end keep it under the title. A theme imported from an
editor is held to the same 4.5:1, a selected row's age included, because an editor's foreground is
softer than the inks the ramp was drawn for. Its quiet ink brightens only as far as that needs, and
never past the theme's own ink.

## Elevation

Lift has one order. From low to high: a card and every control, which have none; the window's frame
and the prompter (`--shadow-frame` and `--shadow-raised`); a popover
(`--shadow-float`); a sheet (`--shadow-sheet`).

- Every lift is a contact edge and a short soft fall, tuned for each face, never a halo. One heavy
  drop under the model menu in dark is the shadow the owner asked to have replaced (12-01), and
  under Glass it read worst.
- Two things are raised, a step below floating: the frame and the prompter (the owner, 12-01). The
  selected tab was the third, and is flat now with the other controls (12-05). The frame wore exactly
  the prompter's lift for a while (12-04), and the prompter's lit top is what that cost: inside the
  rim it drew a second light line under the rim's own, so the top edge read twice as thick as the
  edge down the sidebar's side (the owner, 2026-12-24: "I like the lighter look but also it looks
  thicker than the left sidebar, and it should remain thin", and "the left sidebar shadow is a bit
  too dark and can be reduced"). So the frame has a lift of its own: no lit top, and a lighter contact
  edge and fall than the prompter's in dark. The light face's rim never had the lit top and keeps its
  look. The rim is one line, one point wide, along the top and down both sides with no step at the
  corner, and it is the same line over every full view, the image viewer included, which used to
  paint its head across it. `frame-lift.test.ts` holds the frame to its own value in both faces and
  the prompter to its own, and `frame-edge-live.mjs` measures the line on the screen.
  Every point of the window is somebody's ground: a box that keeps room for the rim grounds that room
  itself rather than trusting whatever stands beside it to reach over. The frame's last point on the
  right showed the window's material beside the floating panel for that reason (12-26), and
  `frame-edge-live.mjs` reads the last painted column against a ground no theme has.
  What sits in a pane the way the prompter does shares its lift: its
  status pill, the image viewer's turn card, the machine view's screen and the simulator's device.
- What floats shares one lift: popovers, menus drawn in the app, toasts and the tooltip. A sheet
  takes the same shape one step deeper.
- No control wears glass or a bevel: not a field, a search field, a button, an icon button, a pill,
  a chip, a tab or a segment (the owner, 12-05: "NO GLASS INPUTS OR BUTTONS, I thought we've been
  through this"). A control is its fill from the tokens and nothing round it: no backdrop blur, no
  gradient or shine border, no lit top edge and no fall. Under the pointer the fill lightens a rung.
  The bevel a filled button once carried (`--shadow-control`, and the painter's `--control-*`
  strokes) was what read as glass, and those tokens are flat now. Over a picture a control stands
  on a solid fill rather than blurring the picture. `flat-controls.test.ts` holds every control in
  the stylesheets to this, and names the few things whose names read as controls but are not.
- An icon button is flat in every state, ghost or secondary: in the title bar, among a turn's
  actions, in the prompter, in a pane's toolbar. Hovered, pressed or chosen, only its fill answers.
  A row of raised icon boxes reads as clutter (the owner,
  12-01), and the side panel's toggle, chosen and raised beside the flat session toggle, was the one
  3D box in the top strip (the release captain, 12-05).
- Moved to another ground, a shade keeps its depth in levels, not its alpha: the dark rail is
  lighter than the panes, so the same depth takes less black there. Measure it on solid grounds,
  where a capture is what the screen shows.

## Shape

Every corner sits on one ladder of five rungs and a pill:

- `--r-xs`, 6: keycaps, badges, inline code, marks too small to carry a curve. A plain round corner.
- `--r-sm`, 10: buttons, icon buttons, segments, chips, list and sidebar rows
- `--r-md`, 14: tall fields, menu rows, a well inside a card, a segmented track
- `--r-lg`, 20: cards, menus, popovers, pickers, toasts
- `--r-xl`, 28: sheets, the palette, the space switcher, the prompter, your own message
- `--r-pill`: a switch, a status pill, send, avatars, dots. A true capsule.

`--r-frame`, 16, is the window's own corner, the Mac's, curve and all (the owner, 12-24). Inside it,
every pane wears one corner off the ladder, `--pane-corner`: 8 on the window's curve (`--corner-frame`)
rather than the ladder's 60 %. The rim, the sidebar, the session, the floating side panel and a page
all read it, on all four of the panel's corners, so a sheet beside another reads as the same corner
and none is picked per place (the owner chose the small one everywhere, 12-24, over a larger corner
with only the window-edge ones nested). The side panel floats on the frame's colour with a gap round
it, as the sidebar does. A picture laid under a pane or a page stops at that corner, clipped by the
box that owns the corner. A page over the panes is the whole column, so the rim's outline is the
page's and runs full width; the rim ending at the chat stood in the page as a stray line. The
full-window viewer is the same: one sheet with one rim on the canvas, never the split's two (the
owner, 12-25: the chat's rim and the strip beside it ran across a video). A corner
written as a number is the failure. Five
rungs are few enough to remember and to check in review, and menus sit high on the ladder because
the owner asked for fewer radii and higher ones, menus most of all (12-01).

Every corner on the four rungs from 10 to 28 is a squircle at 60 % smoothing, always, and nothing on
those rungs is a plain circle (the owner, 12-01: squircles in the right places, always, at 60 % and
not 100 %). The squircle is Realm's signature corner, and one curve serves every size. There is no
per-component ratio or exponent: a curve near full smoothing read square on a small control, which
is what a ratio was there to correct, and 60 % does not. Where the curve cannot fit a short side the
smoothing tapers, the way Figma and iOS taper it.

Nested radii must be concentric. On the rungs, the outer radius is the inner one plus the gap
between them. A box that declares the squircle's own radius (an `--sq-*` value, which a
`corner-shape` box set on the signature curve states) declares 1.6 times its rung, so there the
outer radius is the inner one plus 1.6 times the gap. Adding the bare gap to those leaves the
corner about 14 % tighter than the edges, which is the pinch the owner circled (12-21). Do not put
a child inside a parent on the same rung with a narrow gap. The pairs fall out of the
ladder, so nobody does arithmetic: a menu on `--r-lg` holds rows on `--r-md`, a sheet on `--r-xl`
holds fields on `--r-md`, and a card on `--r-lg` holds a well on `--r-md` or, with more padding, a
row on `--r-sm`. A declared squircle radius holds only where the box's short side takes it twice: a
32px menu row on `--sq-md` clamped to the button rung and pinched the gap at the menu's corner
(12-21), so a short box states its rung's fit (`--r-md` with `--corner-md`) instead.

A segmented control stands on that ladder twice: its track on `--r-md` and its chosen segment on
`--r-sm`, the track's corner less the gap between them. There is one segmented control, whatever
family of markup draws it: a fill track and a SMOOTH chosen segment, one step up the fill ladder
(`--fill-3`) on the painter's curve, with no ring, lit top or fall. It was raised once, the plain
button's edge on a step of its own (12-04, "I like the 3D design"), and the owner then asked for the
selected pills to be smooth (12-05): a rim and a fall round a choice read as one more button in a row
of them. One rule in `controls.css` draws the chosen segment for every family, and a family states
only its size. Every other chosen pill (a filter chip that is on, the Library's view switch, the
viewer's versions, the picker's levels) is the same flat fill. A glass segment's corner is a blur, which
only its own border box can cut, so there Chromium draws the curve (a `corner-shape` fitted to the
painter's), and the rim takes the curve along with the radius. With the radius alone the rim traced
a circle round the squircle, lit unevenly and doubled at each corner, inside a track whose corner
was not concentric with it (the owner, 11-19). `styles.test.ts` holds every track and segment to
this.

A panel the eye rests in (the prompter, a fenced code block, a commit or review card, an install
card) wears no hairline ring. A ring traced around a large radius is the one thing that reliably
makes the radius read as a mistake instead of a decision; the surface fill is what separates the
panel from what surrounds it, and it is enough. For the same reason, do not rule a squircled panel's
own head off from its body: a language label and a copy control are chrome for the panel, not a
section beside it.

Every card wears the squircle too, at the card's rung: the strip under a message, a request, a group
of settings, a file's tile. A card on a circular corner next to the prompter's squircle is the
"normal rounding" the owner called cheap (10-19); a card is a panel the eye rests in, and it gets
the same considered corner.

A card that draws on its own edge states the card's curve on its own box: the documents grid's card,
with its lit edge and lift, the Library's tile, with its shadow and the picture it clips, and a
saved turn, with its shadow. On a circle standing in for the curve that edge traced a tighter corner
than the painted fill, so a hovered card showed two contours and its well followed neither (the
owner, 11-19: "Fix the corners here too"), and a saved turn cast its shadow from the circle rather
than the edge it painted. A well inside one takes the card's corner less the card's padding, and a
control in the well's corner takes the well's corner less its gap, on the same curve.
`styles.test.ts` holds every file card to this.

`corner-shape: squircle` was inert in Electron 37's Chromium 138 and draws from 139, but the
signature curve is the paint worklet's, so a surface that declares it must also be listed in the
paint-worklet rule in `styles.css`. A panel that declares the curve without the paint renders a
plain rounded rect next to a composer wearing a real one, which is worse than not having asked.
`styles.test.ts` enforces this, so the two can no longer drift.

The paint worklet draws a FILL, which is why the signature can only go on a surface whose corner is
made of its own background. A box holding live content that paints itself — a canvas, a video, a
native view — cannot take it: painting goes behind opaque content and changes nothing, and
`mask-image: paint(rl-squircle)` parses in this Chromium without masking (measured against the real
renderer, where the masked box came out square, and again on Chromium 156 on the prompter's blur).
The answer is not a circular `border-radius` standing in for the curve next to a composer wearing the real one. It is to round the GROUND the
content is laid into — Realm's surface, which is paintable — and leave the content its own square
edge, with enough padding between the two that the picture never reaches the corner. The machine
pane's screen is the worked example.

A surface whose corner is a BLUR rather than a fill (the prompter and the strip under it over a
picture, where neither has a face of its own) cannot borrow the painter's curve by a mask or a clip.
Measured on Chromium 156 (11-18): neither `mask-image: paint()` nor a `clip-path: shape()` cuts a
backdrop blur on the box that owns it, and either one on an ancestor makes that ancestor the
backdrop root, so the blur inside it sees nothing. Only the blurring box's own border box shapes it:
`border-radius` with a `corner-shape` fitted to the painter's curve, a fit a test holds at each
rung. Two blurs that meet must not overlap, since the overlap is blurred and dimmed twice; where one
tucks under the other's curve, split the corner by rect insets at the height the curve crosses the
lower box's side, so each blur keeps its own corner and neither stubs past the other.

The prompter, the band above it and the strip below it are one object, so they wear one corner: the
prompter's rung on the painter's curve, in Plain and in Glass, over a picture and without one. Its
edge was lost twice without anyone removing it (the owner, 11-18: "bring back the squircle borders
on the prompter"). Over a picture its blurs went onto a circle of half the radius, and the blur's
edge, not the faint ring, is the contour the eye reads. Under Glass the face, ring and all, sits
under the lens, so the edge is the glass's own rim, and a rim that takes `border-radius: inherit`
without `corner-shape` traces a circle. Every box that draws part of the prompter's edge (a blur,
the lens, the rim) states the curve as well as the radius.

A list whose rows carry more than one line each is a list of cards, not of rows. Rows separated by
nothing but a line break read as one block of prose, which is what makes a page of them feel like
splattered text however carefully each row is written. Give them air and a surface; do not give them
a rule, which says the same thing twice.

## The type floor

Nothing is set below 11px, and 11 is `--t-micro`: keycaps, badges and chart ticks, never a sentence.
The one exception is geometry, not taste, and is named individually in `styles.test.ts` rather than
tolerated by a range: a superscript sized against its own line. A 10.5px uppercase micro-label looks
considered on its own; thirty-seven of them are why a page becomes unreadable.

## Typography

Realm uses Inter for interface and reading text, and JetBrains Mono for code and operational data.
Using the same families across the app and site is a brand decision.

- The ladder is eight sizes, each a token with one job: `--t-micro` for keycaps, badges and chart
  ticks; `--t-meta` for timestamps, counts and the second line of a dense row; `--t-small` for
  captions, notes and a row's secondary line; `--t-body` for the interface (row labels, buttons,
  menus, fields); `--t-read` for the transcript and documents; `--t-title-s` for a sheet's title and
  a section's; `--t-title` for a page's; `--t-display` for onboarding and the empty session's
  greeting, and nowhere else.
- A page of settings reads at the body: a row's label at `--t-body`, the line under it and a page's
  notes at `--t-small`, all in the secondary ink. The tertiary ink measures 3.5:1 on the dark
  ground, under AA at those sizes, and a page whose explanations were 11px in it is a page people
  called hard to read. Tertiary is for what a reader may skip (a count, a placeholder), never for what
  they must read.
- Those eight sizes are the whole ladder, with no named exception. A size between two rungs is not a
  finer distinction, it is a mistake a reader cannot name: the app had grown 11, 11.5, 12, 12.5, 13
  and 13.5, so two labels doing one job sat half a pixel apart. The same drift hid a real bug: a
  code rail at 11.5px beside its 12px code drifted a line off by the twenty-fourth. Pick the rung
  whose role matches; columns that must line up share one font string, not two that agree today.
- Marketing body: at least 16 px with a 1.5–1.6 line-height.
- Marketing display type may scale fluidly, but keep one display statement per page.
- Three weights: regular for body, medium for a label, semibold for a title. Three trackings: tight
  on titles, none on body, a little open on micro. Nothing sits between them. Few sizes and little
  weight contrast are most of why a dense screen reads calm.
- The prompter's own text sits a rung up from body, at medium: what is being typed is the thing the
  card exists for. It is set on the editor box, never on one of its two layers, so the painted
  mirror and the caret's textarea cannot disagree about a glyph.
- Headings balance; descriptions wrap prettily; reading copy stays near 60–75 characters.
- Use tabular numerals for cost, usage, time, progress, and aligned comparisons.
- Use mono only for code, commands, paths, identifiers, branches, models, timestamps, and machine
  state. Mono is not a substitute for a visual hierarchy. An error is two things that look alike: a
  sentence Realm wrote ("The agent's CLI exited before it answered.") is prose and takes the
  interface face, and captured output — stderr, a stack — keeps the mono box. Red mono on a sentence
  reads as a log line nobody wrote for you. A file NAME a person picked is not a path either.
- Set `font-synthesis: none` and use WOFF2 assets or the existing font loader.

Write copy in natural sentence case. Do not type labels in uppercase and then depend on the source
string staying that way. A section is named in sentence case at the caption rung, never
in tracked capitals — the transform also disguises what it is fed: an import row printed its raw
`space-folder` enum for months because uppercase made it look like a label. The one exception is an
acronym that is uppercase anyway (a file extension on a tile).

## Text

Six rules hold on every screen and are checked in review. They answer one note from the owner
(12-01): avoid text-heavy items, on every screen, and say each kind of message one way.

- A paragraph is two lines at most at its column's width. One that needs three is rewritten or cut,
  never clamped: a clamp hides the rest, and the fix is to write shorter.
- An empty state's caption is two lines at most, under a title of five words or fewer.
- One idea per line. A row is a label and its control, and a line under it must add something the
  label and the control do not say.
- Secondary information is tucked away or cut. In order of preference: cut it; make it the control's
  tooltip; put it behind one info glyph whose popover holds it; put it in a fold. It never sits as a
  third paragraph of fine print.
- One way to say each kind of message: a title that is a short sentence, at most one line of body in
  `--ink-2`, and at most one action. An error is a status row (a glyph, a sentence, one action),
  never a red paragraph. A warning puts orange on its glyph and leaves its sentence in ink.
- Colour is not hierarchy for prose. A consequence that matters ("This rewrites 1 commit") is body
  ink with the number at medium weight. Red is for the destructive button.

## Spacing

Gaps and insets come from one scale, `--sp-*`: a four-point grid, with two tighter steps for the
joins inside one control. A value between two steps is the type ladder's mistake again, two gaps
doing one job a pixel apart. Choose the step by the relationship: the tight ones between the parts
of one control, a middle one between peers, a larger one between groups. Weak grouping is fixed by
the step, never by a one-off margin.

A padded inline code chip in a row's summary must fit inside its line box so the full gap below
the title stays visible.

## Heights

Controls come in four heights and no others: `--h-xs` for keycaps and badges; `--h-sm` for compact
buttons in a row, chips, icon buttons in bars and sidebar rows; `--h-md` for default buttons,
segmented controls and menu rows; `--h-lg` for the primary button of a sheet or of onboarding.

A field takes one of two of those heights, chosen by where it sits:

- Compact, at `--h-md` on `--r-sm`: a field that lives in a sidebar, a toolbar or a list's head.
  Settings search, the browser's address bar, the Library's search, a session list's, an inline
  filter. It sits on one line with the buttons beside it, where a tall field stands over everything
  around it (the owner, 12-01, on Settings search and the address bar).
- Tall, at `--h-lg` on `--r-md`: a field that is the task. Schedule a task, New space, sign-in,
  onboarding, a sheet or a form, and the head of a popover such as the model picker or the space
  switcher. It lines up with the large button, so a form's field and its button sit flush (the
  owner, 12-01: the tall input in Schedule a task is the good one).

Both are `--fill-2` with no ring at rest and the accent ring on focus. A choice at the end of a
settings row stays a button, not a field. The heights stay four, because each field height is a
button's.

## Controls and interaction

The controls are a closed set. A screen picks from it, and a control that needs one more variant of
its own is the inconsistency the owner asked to have cleaned up (12-01: a few consistent variants
and no others). Each skin lives with its control in `apps/desktop/src/renderer/src/styles/`.

- A button is one of four (`.btn`). The plain one is a quiet fill, and it is every
  action that is simply a button. Primary is the accent fill, for the one main action of a surface.
  Ghost has no fill until the pointer is on it: Cancel, and an action in a row or a toolbar.
  Destructive is the red fill, and it is only ever the confirming button of a destructive action.
  The way INTO such an action is a quiet red word or glyph with no fill (`.danger`), so the filled
  red is seen once, at the moment it counts.
- One switch, the pill (`.switch`): a white knob on a track that is a fill when off and the accent
  when on. It sits at the end of its row with the row's label on the left, and it acts at once. The
  knob has no ring and no lit top; it keeps the knob's own short fall (`--shadow-knob`), the softest
  lift there is, because white on the light face's off track is a step too small to read alone.
- A checkbox and a radio are Realm's own drawing where Realm draws them, never the system's tinted
  with the accent. The radio is a ring that fills with the accent round a white dot at its centre,
  and first run's choices wear it.
- Every confirmation is one shape (`ConfirmSheet.tsx`): a title, one line naming what it is about,
  one line of body, at most one tucked detail, and two buttons, a ghost Cancel and the destructive
  one. The tucked detail is an info glyph after the title whose tooltip holds what used to be a
  third paragraph. A confirm may add what it cannot do without, a choice or a list of what goes,
  and never more prose.
- Desktop hit areas are at least 40 × 40 px; touch targets are at least 44 × 44 px. A control drawn
  smaller keeps its tile and reaches the floor through an overhang (`--hit-min`), and the overhang
  stays inside the gap so two neighbours never share a press.
  Glyphs on one bar are drawn at one size; the rail had 18, 16 and 14 side by side, which read as
  three kinds of thing. A disc (the avatar, an update) holds a mark sized to the disc.
- Primary actions use the accent only when there is a clear primary action.
- Focus is always visible, and it is one ring: the accent, drawn outside the control (`--ring-focus`,
  or `--outline-focus` where the control's shadow is already spoken for). A ring written by hand is
  a second focus style.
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
- The prompter has four modes, Build, Plan, Ask and Goal, and exactly one is in force: a goal works,
  so it runs on Build's permission, and Plan or Ask taking the session drops it (the owner, 12-04).
  Each mode other than Build washes the card in its own state tone: Ask blue, Plan orange, Goal green.
- A session in a mode other than the ordinary one says so in words beside the permission control:
  "Plan", "Ask mode", "Goal", plain text at body weight in the row's own ink, no pill and no glyph,
  and nothing at all in Build: a quiet label, never a loud badge. Ask carries its
  noun because "Ask each time" is the word beside it. A word that has a way out already (Plan, Ask
  and a Goal still waiting for its objective, back to Build) takes the click; a running goal's word
  does not, because its strip holds Pause and Drop one row up. On a narrow row these words yield before the model's name loses a letter, the goal's first,
  since the card's tint and the strip still say the rest. That tint is the whole of the card's part:
  the state's tone washed over its ground, held over a picture, and nothing drawn round it. A ring in
  the mode's colour round the prompter and its tabs was the loudest edge in the window, and the owner found it ugly
  (11-18); a word plus a wash already say the mode twice.
- There is one switch, the pill, and one radio, Realm's own ring and centred dot (`Radio.tsx`); a
  native radio dot is never shown. A switch closes the row it sets and carries no words of its own:
  the row's label names it, and an "Enabled" or "On in this space" beside it said the state a
  second time (the owner, 12-01).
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
- A ported glyph carries the approved drawing, size and stroke. The stroke scales with its viewBox.
  Check the painted size because a CSS override can change the stroke on an SVG even when the glyph
  data matches.
- A disabled control is still a control. Greying the label is the state; losing the shape is a
  different claim. A disabled button stays opaque: a fill a step quieter, flat, a hairline round it
  and a quiet label, never an opacity, because whatever is behind a see-through button reads as lying
  on it (12-04: the dither through "Scanning…"). A primary gives up its accent there too.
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
  press step — darker under a white label, brighter under a dark one. Past `--fill-3` the next step
  is `--line-strong`, where a plain button (resting on `--fill-2`, hovering on `--fill-3`) presses.
- A press TRACKS the pointer: drag off a held button and it lets go at once, drag back and it lights
  again, which is how a person sees that releasing out there will not click. Chromium drops `:active`
  for good when a held pointer leaves, so the press is marked up (`press-tracking.ts`), not inferred.
- Hover is one rule, everywhere: what is under the pointer lightens by one translucent step up the
  fill ladder (a bare control takes `--fill-2`), and nothing else changes. It rides the one hover
  timing in `styles/motion.css`. Hover never adds a bevel, an edge or a lift: a text button that
  turned raised under the pointer read as a different control (the owner, 12-04: "the background
  should just get lighter instead of turning 3D"). No control has a raised edge in any state;
  a chosen segment, an on chip and a pressed pill are a fill and nothing round it (12-05). A
  segment's hover is its ink alone, because its fill is the choice.
- Hover is a plain semi-transparent lighten, one rung up the ink fill ladder (`--fill-2`, or the next
  rung where the control already rests on it), and nothing else. Never a raised edge, a shadow, a
  border, an outline ring or a change of size: the top strip's buttons, a tab's ×, the device chip
  and the prompter's + and mic all took the control's raised edge under the pointer, and a toolbar
  that turns 3D wherever the pointer passes reads as a row of little boxes. A pressed or chosen icon
  or ghost toggle answers the same way, with a fill a rung up and no edge. Focus rings are keyboard state, not hover,
  and stay. `styles.test.ts` fails on a hover rule that sets an edge, and the few edges that are not a
  control's look (a floating window's own border, a cut-out ring matched to its row) are named there
  with their reason.
- A press arrives instantly; a hover eases, in and out, quick and slight. The owner asked for it
  each time a hover was looked at: a tool row's "a slight animation" (12-04), an underline "very
  quick and snappy, not instant" (12-05), and the sessions in the sidebar and the buttons inside a
  session (12-17). An eased fill moves on the first frame, so the pointer never waits on it; the
  fade on the way out is what keeps a sweep across a row of buttons from strobing. A control the
  pointer reveals, a row's actions or a message's time, fades in and out on the same timing, in
  opacity alone (the owner, 12-25: "I need a hover animation here"). It takes clicks from the frame
  the pointer arrives, so nobody waits for it, and hidden it takes none; focus inside the row reveals
  it too. Nothing changes size or moves. Where the actions stand in for something, a finished
  sub-agent's time or a sidebar row's age, the two cross-fade in that one spot, and text running
  under them fades its end out on the same timing rather than giving up width. Inside a session a
  button lightens on the see-through step (`--hover`), as a tool row does, so over a session's
  picture it stays "brighter but still transparent" (12-05) rather than the solid step the
  transcript turns its fills into. That holds for every hover in the app, written today or tomorrow:
  one list in `styles/motion.css` gives the rung to any control that states no transition of its
  own, and `hover-motion.test.ts` reads every hover rule and fails one that cuts in or out, with the
  few that justly do not ease named there with their reason. Under Reduce motion every hover is a
  plain change.
- A row in a menu or a list (a menu item, a palette result, a picker's row) lights under the
  pointer on the same ease as any control (the owner, 12-25: hover animation app wide). The arrow
  keys move that highlight instantly in both directions: there it is the current choice, and a fill
  trailing behind the keys reads as the selection lagging. The pointer moving again hands the ease
  back (`nav-keys.ts`). A segment's choice is a press, so it is instant too; its hover ink eases.
- A sidebar row lights under the pointer as every control does: a see-through step a rung under
  the selected row's fill, easing in and out (the owner, 12-17: "ensure we can see the background
  change color to be slightly transparent but brighter"). Every kind of row takes it, a session, a
  pin, Needs you, a teammate, a team's caption and a sub-agent. Choosing a row is still a cut both
  ways: it takes the selected fill on the frame it is chosen, with no blend of the two, because a
  switch of session never waits. In light there is no step lighter than the paper, so the same rung
  darkens a touch, the ink's own family one under the selected row.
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
- The prompter's lists ("+", `@` and `/`) are one surface opened from one row of controls, so they
  share one width and one row height (`--picker-w`, `--picker-row-h`). They had grown four widths,
  and the narrowest cut five of the `/` list's nine hints. The model menu keeps the row height and
  takes a width of its own: it is a panel with a search, an effort track and a switch in it, not a
  list.
- Every picker and menu drawn in the app is one surface and one row: `Popover` (the menus' rung, one
  gap of padding, the floating lift; it grows out of its anchor in 90 ms and leaves on a 70 ms fade)
  and `ListRow` (32 tall on the menu row's rung, concentric with the popover, a key at its end in the
  menus' chip). A menu, and a list that opens between keystrokes, take the surface without its
  entrance. A picker that needs another look says so in its own class, never a second surface.
- A list typed into takes its highlight from the keyboard. The pointer only takes it once it MOVES,
  because a list that opens under a resting pointer is otherwise lit wherever the pointer happened
  to be.
- Every menu in the app is Realm's own (`Menu`), on every platform and with no setting: the session's
  ⋯, the browser pane's ⋯, a tab's right-click, the prompter's chips. The phone draws its own, under
  Agent sessions. The OS draws only what main opens over a web page (a right-click in the page,
  password autofill and codes) and the menu bar.
- A menu owes everything the OS menu gave. The arrows walk its rows (section heads too) as one list;
  Return and Space pick; Escape closes the newest surface and focus goes home to its control; the
  pointer moves the one highlight the keys move; a typed letter goes to the next row that starts with
  it, and letters typed in a run spell more of one name. A press in a web
  page closes it (main hears that press and tells the window, unless it is an agent's), and so does the
  window losing focus to another app. A two-step confirm changes its rows in place.
- A menu never sits under a browser pane's native view, which paints over everything the renderer
  draws. It slides along its anchor's edge to a clear spot; a submenu opens to the right of its menu,
  or to the left when the right is covered or off the window. When nowhere is clear, the views step
  aside for it, as they do for a dialog. A row's description belongs to its description, never its
  name, so a row is still found by what it is called.
- A row only the person may press (a grant, an access change, a deletion, a sign-out, a share or
  publish, a paid launch, clearing browsing data) says so with `noAgent`, and a `danger` row is
  marked without asking. The mark is on the row itself, because the menu is portalled away from
  the control that opened it; agents are refused a click, a focus-then-Return and a typed letter on
  it alike. `menu-no-agent.test.ts` lists every marked row, so a new one belongs there.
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
  problem with no way to solve it. So the one choice is which agent, and the one button does what
  that card needs: add it, then sign it in, then go on, and its words say so ("Set up Codex", or
  Continue when there is nothing to do). The card carries no Install or Sign in of its own, because
  three presses for one decision read as three decisions. Progress is said in one place, the card's
  status line ("Adding Codex… 40%", the percent the install reports and never a time it cannot
  keep), then the browser card while the person signs in; a field for a code appears only when the
  page gives one, and Realm comes back in front when the sign-in finishes. A step that fails keeps
  the card picked, says its sentence in ink beside a warning mark, and the next press starts from
  that step, never an install already done. No command to copy, no terminal, no space required first; Claude needs no install at
  all, because Realm carries the binary its sessions run. Where Realm cannot do the step (no npm on
  the Mac), the card says why and points at what provides it. The sidebar shows
  progress and reflects the selected agent and space as they are chosen. Ready keeps that context
  beside the live composer until the first prompt lands. Probe the two lead cards ahead of the
  agents behind the fold, because a card that says "Checking…" until
  every agent has answered is waiting on the slowest one to say nothing about it.
- Setup's steps each ask one thing and say one thing back. An agent card has one status in plain
  words ("Ready", "On this Mac, sign in to use it", "Realm will add it for you"); the version, the
  command and the install's log are Settings' to show, never setup's. A step with nothing to offer
  (no past sessions found) is left off the short path, and Choose each step still shows it, saying
  plainly that nothing was found. A choice of look is shown by making it: the window repaints behind
  the opaque panel as each one is picked, washing out from the choice, so the person judges the
  real thing rather than a swatch. Enter always continues and the primary button shows the key.
- A state on a settings card is its word, and the one amber dot joins it only where the card needs
  you or a check failed (Signed out, Couldn't check). Ready wore a green dot and every missing engine
  an orange stripe down its edge, so a page of twelve read as a dashboard of alarms over engines
  nobody had asked for. Not installed is an ordinary state on a plain card; its Install says the rest.
  The Engines page is the one grid of them, and there each tile wears a dot beside its word (the
  owner, 12-04): green for Ready, amber for what needs you, red for a failure, and the idle fill for
  Not installed, so a grid of twelve reads quiet where most are missing. The green Ready dot is a
  named exception, made because it shows each engine's status at a glance across the grid; do not
  copy it to another surface. A tile is the mark, the dot, the version and an Update badge;
  everything wordy is in the sheet the tile opens.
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
- Text typed in place on a board is the person's until they leave it. An agent's write to the same
  card is never written over and never loads the card under the caret: the card says "The agent
  changed this card" and offers Keep mine and Take theirs, and the one not kept is a ⌘Z away, so
  neither side is lost by a choice made in a hurry. An element Realm cannot retype says why before
  the first key, not after the last.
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
  will answer: fast mode can be switched on before a session's first turn, and its tooltip says the
  first turn checks it, because waiting for the answer made it unreachable for exactly the turn it
  was wanted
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
  chip is the SAME chip as a mention, a picked element or the command opening a draft: its mark and
  its name in its kind's tone, with no fill at rest, a touch bolder than the words round it, as
  ChatGPT draws them (the owner, 12-04) — the accent for what reaches the agent, the success hue for
  a command that runs here, the warning tone for a skill that will go as plain text. A theme whose
  upstream gives skills a hue of their own states it in its seed (Absolutely's purple), and a skill
  wears that instead of the accent, its mark in the stated colour and its name lifted to the link
  floor; every other theme states none and its skills keep the accent. The pill on the
  chip rung is drawn only when the chip is selected. The extra weight is a stroke round the glyphs,
  never a heavier face, which would move every glyph after it off the caret. Bare accent text with no shape of its own was what a click turned into the
  textarea's square selection; a chip with a shape is selected, hovered and removed as one thing —
  a selection that is exactly a chip is the chip's to draw, and under the pointer its mark becomes
  its ×. The icon says which kind of thing it is (a skill's spark, a picked element's target, an
  app's mark, a command's own mark from the `/` list), drawn over the token's opening sigil, and the
  pill is a shadow outside the glyphs, so the painted run keeps every character's width. In the log,
  in your message, a teammate's or a reply, the same thing is the chip at rest and never a card: its
  mark and name in the tone, a weight up from the words round it, no fill (the owner, 12-05). Its mark
  stands one spacing step from its name, the same on every kind and on a session link; a mark nearly
  touching the name read as jammed (12-29). A teammate's mark is that teammate's own icon, the Lead's
  star included, never the generic team glyph, and it is drawn as one picture per teammate however
  many times a chat names it. One that
  opens something (a skill's page, a file, a session, a sub-agent) underlines its name under the
  pointer or the keyboard, and that line grows in on the hover rung rather than arriving, because he
  asked for it quick but not instant; a token with nothing to open has no underline and no hand. Links in
  prose are colour and weight, no underline; hover restores it.
- A pull request is named by its number and title and its checks in one phrase, never by its URL;
  merged is the done state, not GitHub's purple. The Changes pane's row under the Meta line is the
  worked example: its state's mark, `#1072` and the title, then the checks, and nothing at all when
  there is no request, the remote is not GitHub, or gh is missing or signed out.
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
  change. A note arriving beside fast mode once lifted its control out from under the pointer, and
  the press meant to switch it off landed on the effort track. Fast mode is now a row with a switch
  whose ordinary lines are its info mark's tooltip, and a line is drawn under it only when the ask
  was refused. And it is placed by its laid-out size, never one read mid-entrance: measured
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
- A drop state and a tray attached to the prompter wear no glow (the owner, 12-04). A file over the
  prompter leaves the card exactly as it was and adds one accent hairline on its curve; a 2px ring
  round a card that also swapped its face read as a purple halo. What waits over the card, the
  messages queued for the turn's end and the sub-agents the session waits on, is one surface in the
  card's exact ground, tucked under its top edge. At rest it is folded to one line that counts both,
  "2 queued | 3 sub-agents · 1 needs you", with no preview of the next message; opened, it is a sheet
  with a tab for each kind on the one segmented control, or just the list where there is one kind. The
  line and the open sheet's head are one button at one size, corner and inset, so whatever opened it
  folds it and focus stays on it; only the tabs over the head take a press of their own (the owner,
  12-25: the fold was a small chevron while the line it came from was the whole width). The rows rise
  to where that line was, so a second press there, the pointer still, folds it too and never sends. Its
  rows stand on the sheet's own fill, with no fill of their own at rest, under the pointer or in a
  drag, and a hairline between one row and the next. Needs you is a yellow mark and a yellow word,
  never a tinted row (the owner, 12-21: "use a line divider between each of these to separate them").
  This replaces the 12-04 call that the wait tray keep its own fill, a step apart from the card.
  What the person queued stands apart from what other agents did: theirs fold into one row under the
  person's ("6 from teammates"), quieter than the person's words and opening to who sent each, however
  many there are. A message that outlived a restart says "From before the restart" and waits to be sent
  or removed: words the person has stopped expecting never go by themselves.
- Voice mode is a call, not a place: a card in the top right of the session's pane, over the
  transcript and clear of the prompter, never a window over everything (the owner, 12-29: "a combo of
  this, not a full window"). It holds who the call is with, its state in a word, its clock, the voice
  as a dithered wave in the accent drawn on the card's own solid fill, the last three lines said
  (each speaker in their tone, older ones fading back), and Mute, Stop and Hang up. Like a file's card
  it is picked up rather than read past, so it keeps a hairline edge, and no lift. Escape stops Realm
  talking and never hangs up: the red key is the only way out of a call.
- A prompter that is listening says so with its whole card, the way a drop does: the mic pill's red
  as one hairline on the card's curve, drawn by the same means as the drop's accent edge, and a soft
  glow inside that edge, never outside it (the owner, 12-04). The words heard stream in at the caret,
  and listening ends only when the person stops it, never on silence.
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

Use native fields and disclosure behavior where they fit, and Realm's one menu for menus. Do not make a custom control for a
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

Use Hugeicons Stroke Standard for outline glyphs and Solid Standard for filled glyphs (the owner,
12-21, after a trial beside the rounded set: "I like the look"). A glyph an approved mockup draws
is drawn by its name from the set, never pasted in as the mockup's artwork, so the whole app changes
set together and no glyph is left behind in the old one. A build without the Pro packs draws the
free set, which is Stroke Rounded: Hugeicons publishes no free Standard.

- Play and pause are always filled, never outlined.
- A space's icon is a filled tile in the space's colour holding a white solid glyph, so a space is
  recognised at sidebar size, which a grey outline folder never was. A space with a picture of its
  own is that picture, edge to edge on the tile's curve with the picture edge and no colour under it:
  shrunk onto the colour tile, the colour read as a ring with no meaning (the owner, 12-04). A
  generated icon is a glyph and keeps the colour tile. A colour lighter than every preset (a pale
  one from the picker) hides a white glyph, so that tile's glyph is dark ink instead (`tileGlyph`).
  The presets mark the line, measured by WCAG contrast rather than set by eye: white stays wherever
  it reads as well as it does on the lightest preset, so the presets' tiles keep their white glyph.
- A vendor's mark (Claude, Codex, an app) stays the vendor's own drawing. A logo is not ours to
  redraw.
- A missing glyph fails the build. It never draws a folder in its place, which is how a fallback hid
  every glyph the free set lacks.
- A chart stays a drawing of its data; its legend and its empty state take glyphs from the set.

## Motion

Motion preserves continuity and confirms state. Four rules hold all of it:

- Motion explains where something came from or what changed, and never decorates idle work. A thing
  seen a hundred times a day (a menu, a keyboard action, a switch of session) gets no entrance at
  all.
- Feedback lands on pointer-down. The fill steps the moment the press starts; an interface that
  waits for the click to answer feels dead.
- Things leave the way they came, faster. An exit is shorter than its entrance and travels the same
  path, or none.
- Surfaces arrive on a spring; fills answer with no curve. A spring starts from rest and settles,
  which reads as an object arriving, where a cubic ease-out leaves at full speed, which reads as a
  web page. Bounce only follows a gesture that carried momentum.

Every moment is one of twelve named primitives, and a new moment picks one rather than writing a
curve of its own: instant (a menu, which opens whole and leaves on a short fade without travelling,
a keyboard action, a switch of session or space), press, hover, pop (a popover or picker, which is
a panel and not a menu, out of its anchor, and a sheet gathering in place), toggle (a switch's knob, a radio's dot, a segment), swap (one
glyph or label turning over into another in the same box, with no bounce), insert (a row joining a
list already on screen), toast, pane (a column or a panel from the edge it lives on), land (a sent
prompt carried to the top of the transcript), work (the loader, shown only once work has outlasted
a short wait) and charge (the heavy effort levels and fast mode in the model picker).

The mechanics are not in this file. Durations, curves, springs and the travel switch are tokens in
`apps/desktop/src/renderer/src/theme/tokens/motion.css`. The rules that spend them are in
`styles/motion.css` and beside each control in `styles/`, and a moment drawn in script reads the
same tokens. A rule here never repeats one of those numbers. Under Reduce motion nothing travels
or changes size: the app stops its animations and transitions as a whole, and what arrives by
fading (a popover, a toast, a pane's content, the loader) keeps its fade, because the fade is the
state change.

- Use transitions for hover, press, selection, resize, open, and close states so they can reverse.
- Use keyframes only for one-shot entrances or ambient states that genuinely need a loop.
- A loop that says a state began (the working dot's ping, a working label's shimmer, the caret's
  blink) plays a few cycles and then holds its still form: the halo, the words in quiet ink, a solid
  caret. The motion is what catches the eye; once seen, the still form says the same thing, and a loop
  left running keeps the window producing a frame every vsync for as long as an agent works
  (the 2026-10-12 power audit: 43% CPU focused, against 8% at rest). It plays again when the state is drawn anew.
  Loops that cannot rest, such as the loader beside work in flight, pause with the rest of
  `data-quiet`, which a window also takes once nobody has touched it for a while (`idle`).
- Stagger a composed entrance by semantic parts, not every child.
- Scrollers give at their ends. Chromium rubber-bands only the page body and every Realm surface
  scrolls inside a pane, so the long reading surfaces stretch with rising resistance while fingers
  are on the trackpad, spring home on lift, and bounce once when a coast reaches an end
  (`rubber-band.ts`). The trackpad phase stream is what tells a trackpad from a mouse wheel, which
  never stretches; editors, terminals and grids keep their own engines' scrolling.
- No scroll bar draws a track, anywhere (the owner, 10-12: "We shouldn't be showing scroll bar
  tracks anywhere in the app"). A thumb is the whole bar, and it shows only while the scroller is in
  use. On a Mac that draws overlay bars the system's bar is kept — it appears on scroll and reserves
  no width — with its track coloured transparent on the root, because under the pointer macOS widens
  the bar and lays a full-height lane beside the thumb; no other scrollbar rule applies there, since
  a `::-webkit-scrollbar` rule turns an overlay bar into a classic one with a gutter (8px against 0,
  measured). On a Mac drawing classic bars every element states its own colour — transparent, and a
  quiet thumb under the pointer — so no scroller inherits a lit thumb from a hovered ancestor. Which
  kind the system draws is measured (`data-overlay-scrollbars`), not read from a preference that
  depends on what is plugged in — this Mac changed mode mid-session as its Bluetooth mouse came and
  went. `scrollbar-tracks-live.mjs` looks at both kinds, in both faces.
- A bar runs along the box that scrolls, so a rounded block never scrolls itself (the owner, 11-17,
  circling a code block's thumb cut off by its corner: "Fix the scrollbar here"). The block is the
  rounded tint; what scrolls is an inner box held off the curve, on the block's text inset or past the
  depth of its corner, so the thumb starts and ends on a straight edge with the block's padding under
  it. An overlay bar cannot be given track margins without turning classic, so the inset has to be
  the box itself.
- A column that opens or closes is a box that clips what it holds, its content riding one slide on
  the box's moving edge; everything beside it — the panes, a page over them, a bar's title — is laid
  out from that edge or moves on the same curve and duration. A layer placed against the window
  instead lands on its final edge in the first frame, and what it covers flashes through beside it.
- A swap that keeps its ground is a cut. A session's picture is its pane's ground, so a pane switched
  to another session does not fade in: an entrance from clear showed the bare window for the first
  frames of every switch, a dark pane before the picture came back. Content entering a pane of
  another kind still settles in. A new session's greeting can rise while the prompter holds still.
  In a conversation, fade new rows in place as they arrive, including tool calls and system lines.
  History stays still when it comes back into view. A streaming update or a regrouped tool is the
  same item, so it keeps its place without a second entrance.
- A page settles in when it opens and again for each of its sections, because a section is another
  place (Settings' Appearance, the Library's Skills, a space's Team, a request picked for review). A
  filter or a sort of the list already shown is the same place, and cuts, and so is a run or a session
  picked to read: its transcript is seen a hundred times a day.
- Do not animate content merely because it scrolled into view.
- Do not add parallax, auto-scrolling marquees, simulated typing, or decorative pulsing.
- Respect reduced-motion and reduced-transparency preferences. Realm's own Reduce motion setting is
  applied by changing what the window reports for `prefers-reduced-motion`, so a surface that honours
  the media query honours both, and nothing should ask about motion any other way.
- Motion that says where something IS holds still at its shown end, never paused mid-cycle. The
  caret blinks because someone chose a blink, and under Reduce motion it goes solid
  (`data-caret-still`) rather than freezing where it stood: a blink paused at nothing is a field with
  no caret. Low power is not Reduce motion: it stops what repaints every frame, so an eased caret falls
  back to the plain blink — which changes twice a second — and the blink stays. A caret that never
  blinks is one a person has to search for, and macOS keeps blinking its own in Low Power Mode. Drawn in place of the platform's, it stands on the platform's pixel — measured against it
  at the same offsets, both painted one colour (`caret-live.mjs`) — and steps aside wherever the
  platform's own does: a selection, a window not in front, an input method composing.
- Playful motion is the one exception to the rule above it, and it is fenced. It ships only behind
  the easter-eggs switch, which defaults off, so the rules in this section still describe what Realm
  does out of the box. It never carries information a person would otherwise have to read from it, it
  respects reduced motion like everything else, and any hue it paints is derived from the live accent
  rather than chosen — the palette's other hues already mean something. Amplitude is calibrated to the
  hero greeting's nod, not to what the effect could do.
- One standing exception, the owner's, is charge: a session asked to run at a heavy effort level
  draws its light in the picker's effort track, calmer at Extra high than at Max and Ultra, and
  switching fast mode on is one short moment: the bolt charges, a glint runs the track and then the
  chip's level. On the prompter's chip the light is the level's word and nothing else, with no fill,
  glow, ring or sparks round the chip and the dot before the word held still (the owner, 12-05): Max
  is the neon flow through the word, Ultra the spectrum sliding along it. Ultra keeps one brightness
  everywhere, because a hue cycle over a rainbow, a beat or a pulse reads as blinking. Each states something (the level in force; a switch that
  just took), the moment plays only on the way ON, and both still under Reduce motion and Low power.
  The easter eggs run the same light hot rather than laying a second treatment over it.
- The landing page is still. Its sky and its pictures are drawn once, and again only when their box
  changes size, so the page is the same under Reduce motion. It is also the one surface where motion
  could carry the argument rather than confirm state, and if motion comes back the rules above give
  way there only inside these fences. Motion is scroll-linked or answers the pointer, so position is
  always the reader's: nothing scrolls the page for them, and a pinned track carries a Skip past
  itself. Text never depends on an effect to be read. Hairlines may cross behind words at an
  intensity the words survive. Anything with area (a face, a tile, a glow) may not, and is kept out
  by bounding it to the area it belongs to rather than fading it toward the text, because a fade is
  something a large enough shape can always reach across. Light belongs to the element it surrounds:
  a field works in the DOM's own coordinates and reads the rect of every element it is anchored to,
  so a rim can never drift off its image. And every effect argues a claim the copy also makes. An
  effect with no claim under it is decoration and does not ship.
- A field's detail (stars, grain) never sits under text; mask it from text blocks. One star above a
  period read as a colon in the hero's lede, so the sky reads the rect of every block of text over it,
  plus a margin, and draws no star there at any width.
- A frame loop is outside every mechanism this app governs motion with, and has to re-implement all
  of them. Both of the controls above are CSS: reduced motion is an app-wide `* { animation: none }`,
  and the `data-quiet` pause the power audit measured is `animation-play-state`. A canvas driven by
  `requestAnimationFrame` answers to neither, so it keeps running under a preference that silenced
  everything else and burns a core in a window nobody is looking at — the two failures those
  mechanisms exist to prevent, reappearing in the one place they cannot reach. Read the media query
  and the `data-quiet` attribute in JS, and STOP the loop rather than throttling it: a canvas holds
  its last frame for free, which is the same "freezes where it stands, resumes where it was" the
  stylesheet gives everything else. The same applies to anything else that paints outside the
  cascade — a worklet, a WebGL context, a video drawn by hand. The session backgrounds are the worked
  example: Motion is one switch, offered only for a look that can move, and a still look is drawn once
  and never again until its pane changes. The switch is on by default since a background can be a loop
  (the owner, 11-16: "I want animated backgrounds in Realm, not just the static images"), because a
  loop is what the person picked the look for; everything below is what makes that default cheap.
- A background loop is a picture that moves, so it keeps the picture's rules on EVERY frame, not on its
  poster. The words over it read because each pixel is taken toward the ground only as far as their
  inks need; the still pays tens of milliseconds for that once, and a loop gets 42 ms a frame on a main
  thread that belongs to the transcript, so the same search runs on the GPU, step for step, and is held
  to the CPU's answer by a test. The loop's first frame is its still, so it starts and stops on the
  picture already there. A loop that closes when rendered does not close once encoded: coded from one
  keyframe, its last frame has drifted from its first, and the step back measured 3 to 15 times an
  ordinary one, a tick on every wrap that no encoder setting within the size removed. So the player
  closes it: the last frame drawn is held and dissolved into the new ones, in
  the shader and from the one decoder, never a second video. A window decodes one loop at most, the one in the pane the keyboard is in, and
  every pane showing that loop draws from it; another pane shows its still. A look that moves wears
  the play mark in its tile's corner, on the disc an attached picture's remove sits on, and its name
  says "moves" to VoiceOver, so a moving picture is known before it is picked. It stops, for the still,
  under the Motion switch, Reduce motion, Low power, the Mac's Low Power Mode, and a window that is
  hidden, minimised or covered. Covered is asked of macOS, not of the page: main keeps an occluded
  window compositing for the browser agent, so to Chromium a covered window is visible and goes on
  drawing frames, at full rate (measured). A helper reads the window list while a loop
  plays, and a window off screen, or under ordinary windows at every point, lets its decoder go.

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
  The tabs share their strip evenly, as Safari's do (the owner, 12-25: "expand to fill as much of
  the area available as possible and then keep on evenly splitting it"): they span the whole strip,
  one tab as much as twenty, narrowing together as more open, never past one minimum that keeps a
  tab's glyph and the start of its name. With exactly two tabs in a strip too narrow for both at that
  minimum, it gives way to half the strip, down to a floor, so they sit side by side; from three on it
  holds, since one name you can read beats two cut to a letter. A cap per tab left empty bar beside
  two tabs in a wide pane, the thing the owner's shot showed. A tab's glyph and name stand centred in it, as Safari's titles do,
  since a name at the left of a wide tab sits far from its close; a name too long for its tab fills it
  and ends in an ellipsis. The tab showing is the fill step in both faces: light's canvas is the
  strip's own colour, and a tab spanning the strip on it read as the window's title (12-25). It stays
  in view as the strip starts to run over and once a resize settles, not only when it changes. Past the minimum the strip scrolls sideways (12-21: "horizontally
  scrollable") and Show all tabs, a chevron for the list it drops, comes in at its end: every tab with
  its speaker and its close. Narrowing tabs by their own widths squeezed some to a letter while a long
  title kept its width beside them, which an equal share down to one minimum cannot do. The split is
  the stylesheet's, so tabs follow a resize with no script; only whether the strip runs over is
  measured. What must stay put stands outside the
  scroller: the "+" after the tabs, and pinned tabs before a hairline at the strip's start (in the
  Documents row, after the Library's book, which is a glyph in every state). A pinned tab keeps its
  glyph and the start of its name, because Realm's kinds share glyphs and a row of one mark tells
  nothing apart, until the panel is too narrow for the names (520px): there the pins drop to their
  glyphs, since two titled pins had left the scroller no room for a tab. Close others and Close to the
  right leave pinned tabs alone. A hidden tab's close lies over its end and shows
  only under the pointer, so it takes none of the title's width; the tab showing keeps its close and
  the start of its name. A tab closes on an ×, whatever its close does, as a browser's tabs do; its
  name and tooltip say whether it deletes (the owner, 12-04). A tab that arrives settles in; one
  dragged along the strip opens its place as it goes, its neighbours sliding aside as Chrome's do,
  rather than an accent bar marking a gap that is not there yet. A page's tab spins while it loads,
  and a right-click is the tab's own menu. A page on its way into a pane with nothing on it shows the
  loader in the middle of the page's rectangle, after a shorter wait than the loader's elsewhere,
  because a bare pane already reads as stuck (the owner, 12-24); a page already on screen stays up
  through a reload or a link, and is never covered by it. The agents still working
  are chips over the session's prompter, and a click on one previews it; a tab dragged to an edge is
  how something becomes part of the user's own layout.
- An incognito tab is said by its mark and one word, never by a colour or a theme. What it keeps is
  said on its tooltip and its blank page, in one sentence each.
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
  count. The fresh prompter is the home itself: the ask box first, then what needs your OK, what is
  working and what finished unread, across the profile's spaces, each row in the words a person would
  use ("wants to run a command", "finished at 9:12") and opening its session, where the engineering
  detail stays. Someone who never opens the sidebar still finds what waits on them at the place they
  start; a group with nothing in it is not drawn, so a quiet day is the plain landing. A row that
  offers Allow names the command or file it would let happen, never the agent's own reason for asking.
- The sidebar answers where the user is and what else is available. Keep primary destinations,
  spaces, open items, and contextual actions visually separate.
- Closing the sidebar closes whatever its column holds, a page's own sections included, and the
  toggle brings that column back. Redrawing the sections inside the page puts a second sidebar where
  the closed one was.
- A control under a space's list acts on that space. "Show all 10" under a space's Sessions opened
  Activity, every space's sessions by time, so the count named one list and the click showed another;
  it now lists the rest of the space's own sessions in place, and Activity keeps its own toggle. For
  the same reason a Needs you row drops the name of the space on screen — the column's head already
  says it, and the title needs the width — and keeps it in its accessible name.
- A space's own sessions and the runs its schedules started are two sides of one list, Sessions |
  Scheduled, on the one segmented control in the caption's place, so the list does not move down.
  Each side keeps its own five and its own "Show all", and the "+" makes what that side lists: a
  session, or a task in the Schedules page's own sheet. A space with no runs shows no switch, only
  the caption. The side not showing wears the unread dot while something new rests there, so a run
  that landed is seen without the list being changed for it (the owner: "tab switcher between
  scheduled and regular messages").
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
- The Library's column is the same on every section: its name, then its sections pinned under it,
  then what the section shown narrows by (Files' filters, Memory's sources) under labels of their
  own. A section behind a ⋯ is a section nobody finds (the owner, 12-04: "I shouldn't have to hit the
  three dots"). A click in that column while a file is open in the viewer closes the viewer and goes
  there, because a click that changes only what the viewer covers reads as a dead control.
- A destination page is left the way it was reached — Home or the lit rail button, a session in the
  sidebar, the column's Back, the current space's tile in the rail — or with Escape, which goes back
  to where you were. Its bar is its name and nothing else (the owner, 10-05): a × at the bar's far
  end was one more way out, away from the ones used to arrive. The same goes for the Back: it heads the column only where a MENU opened the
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
  What is in it is drawn as a reply's prose is: a quote, a list, bold, code with its head and Copy,
  and a link to an app as its token (the owner, 12-29: a quote he sent read as raw `>` and `**`). It
  once stayed plain text with its markers showing, to keep the words in the record as typed; the
  record keeps them still, because Copy, Quote and what the agent is sent are the text as typed, and
  only the drawing changed. The person's own line breaks hold, and a tag they typed is the characters
  they typed, since neither was meant to vanish.
- Running, waiting, stopped, and failed states must be readable without color alone.
- A delegated task keeps the same role glyph while it runs and when its report lands. A running
  progress track shows completed checklist steps when the agent reports them. Without a checklist,
  show that work is ongoing with an indeterminate fill that holds still under Reduce Motion.
- Provider, model, mode, workspace, and connector context belong near the composer because they
  change what the next send means.
- Keep raw logs and exhaustive tool detail available without making them compete with the result.
- A picture or video being made is said in its generator's own row, not in a card under it (the
  owner: "could we do something different?"). The row reads "Generating image" with the prompt
  and any stated size, and leads with a frame in the shape of what is coming that fills with the
  accent a few times, then stands empty beside the spinner every running row has: a frame left full
  reads as done while the picture is a minute away. Done, it reads "Generated image" at the same
  height, so nothing below it moves.
- The pictures a reply names are the pictures themselves (the owner, 12-28: "Image previews should
  show up like this instead of cards"): one row at one height, each at its own shape, with no card,
  name, size or frame, scrolling sideways past the column rather than wrapping or widening it. The
  name is the picture's accessible name and tooltip, and its right-click is still the file's menu. A
  picture that is missing or still being written has nothing to show, so it keeps its row among the
  other files. Cards stay one choice away (Pictures in a chat, in Appearance).
- The other files a reply names are one set, and a set lines up: every row the same tile, so every
  name starts at one x. The set is one card however many fences the reply wrote, a row a file, and each
  row ends in Open with a chevron (the owner's reference, 12-29): the word is the row's own press, and
  the chevron is the file's menu, the default app and Reveal in it. A fact every row shares is said once or not at all; the session's
  own space on each card said nothing about the file, so a card's quiet line names a folder only
  when the file is outside the checkout. Under the pointer nothing in the set moves, wraps or
  changes size.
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
- A thought is the title of what it led to (the owner, 12-29, picking it over a chip that hid the
  thought and a quiet line above the run). A thought followed by calls is one block: its words are the
  title, on the tool rows' edge and in body ink; the line under them is what the run would have said,
  failures included; and one click opens the calls. One call opens straight onto its details, with no
  second row to click. A thought with nothing after it keeps the same grid and loses only the line
  under it. The title holds still while its run arrives, works and opens, because the block is keyed
  on the thought, so nothing is remounted.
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
- The newest answer ends on one quiet row: its actions, a hairline, then the turn's time, as the
  transcript mockup draws it, and the closing line sits under that row. Each is a row of the column,
  never laid over a neighbour: the time on the message's last words and the actions over the closing
  line was the footer the owner asked to have polished (12-05).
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
  and its one colour is amber for Blocked.
- On the phone, the composer is the system's Liquid Glass (the owner, 12-29), and nothing says only that a
  turn is working: no spinner on a row, no Working in a bar, no "Working" line in the dock, no agent's
  mark and name over each reply. The Stop button already says a turn runs (12-29: "we don't need an
  indicator saying if it's working or not").
- On the phone, orange signals a request that needs you and red signals a failure. A status uses the
  same tone in the list and its detail, alongside a word or a distinct glyph. A teammate's colour
  identifies it, and a blue dot marks an unread result.
- For you gives needs-you work, unread results and active work two rows each. Work holds the full
  list across the selected profile and can narrow to one space. A row leads with its title. The
  subtitle names the owning space with its mark, and the teammate avatar carries that same mark.
- On the phone, Home navigation, New session, search controls and the bar's buttons, the back button
  first, take the system's Liquid Glass, at the owner's request (12-29: "i'd opt to use a liquid glass
  back button for the top nav too"); the desktop's no-glass rule for controls stands. The search field
  is the system's interactive glass with nothing painted under or over it, and its results begin
  beneath the field and scroll under it. Filter and Sort are separate actions. Filter stays open
  across changes, and Sort closes after a selection. The field and actions share a glass container.
  Dither and wallpaper belong on their own layer under the content. Reading surfaces keep their own
  ground, and what scrolls under a top bar softens in the system's scroll edge blur, with no ground
  painted round the bar.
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
  its name and its own rows at the top of the menu. Its brief stays in Edit; a line of it beside the
  name was chrome repeating what the person wrote (the owner, 12-05). Everything a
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
- A group in the Team list can be ruled off (the owner, 12-25: "an option to turn on separators"):
  Show dividers, off until chosen, draws one hairline above each group and none between teammates,
  since a short list ruled row by row reads as a table. The Lead stays above the first line even when
  it has a group. A group is made from a teammate's Move to group as well as by dragging, because a
  feature reached only by a drag onto something that does not exist yet is hidden.
- A space's team board is columns by stage by default (the owner, 12-28: "can we make it kanban
  style?"): Working, In review, Needs fixes, Ready to merge, Done this week, every column drawn and an
  empty one saying so in a quiet line. The list under whoever acts next stays one switch away, and the
  choice is one setting for every space. Cards are flat fills and are never dragged, since checks and
  reviews move them. What waits on the person says so first in orange on its card. A column shows its
  newest five and a "Show all" with the whole column's count, opening the rest in place, so Working
  never runs the page long. As columns the page takes the pane's width, and every section on it takes
  the same width and edges: a Team list left at the reading measure under a full-width board reads as
  a second page.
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
- A footer of keys that runs out of room drops whole keys from its end, as a terminal agent fits its
  own; it never ends in a key cut short ("⇧⇥ for m…"), because an ellipsis cuts at a letter, not a
  word. Terminal view prints whole lines in the quiet ink, so over a picture that ink steps up a rung
  and the picture is held under it as under a link: a star the hush left at the quiet ink's brightness
  read as part of the words beside it (the release captain, 12-05).
- Tabs identify open work; the active document also has a clear title and save state.
- A document's head keeps its save state whole. When the head's controls outgrow a narrow pane,
  the path gives way first, all of it into one "…" with its folders in a menu, since a letter of each
  folder says nothing, and an action that is a word rather than a glyph (a paper's Export) becomes a
  row of the head's More, opening the same menu from there. A button More already repeats (Show in
  Finder) goes too. Nothing is lost from a narrow head.
- Rich and source modes preserve the same document identity.
- Diffs use color plus signs, line structure, and labels. Color alone never carries add/delete state.
- Tables use their full evidence width. Headers align with representative cells.
- Rendered markdown, in a message or a document, stands on tints of the ink and never on a surface
  (the owner, 11-17: "I don't think we should ever use a solid color for backgrounds of tables or like
  small code"). A table, inline code, a fenced block, a drawn block and a callout each fill with the
  ink at low alpha (`--stripe`), so the pane under them shows through at whatever the person set it
  to, and over their picture; a surface colour there is a patch of another ground on a pane they
  thinned. A table is the one exception: it is one card wherever it is
  drawn, in the transcript, in a document and across Expand's sheet (42-transcript-elements),
  because a table read beside a code block and a changed-files card is a peer of theirs. Its face is
  a card's fill laid solid on the canvas, a step off the theme's ground: the transcript's darker face
  under it read as a hole in the pane (the owner, 12-05: the rows were "too dark"). Its corner and
  its clip are one curve, so what scrolls is cut where the face is drawn; its head is a `--fill-2`
  band and every other row takes a `--fill-1` stripe, which is the rows' only boundary (12-05:
  "alternate the row colours"). The scroller stands half the curve in from the card's top and foot,
  so its bars never reach a corner, and the band it leaves wears the head's tint. A classic bar is
  thin, starts under the pinned head and stops short of the curve. The pinned head is the card's face
  at full strength under that tint, because a row passing under a see-through head reads through it
  (the owner, 12-04: the head "overlaps" a row). No word in a head or a cell is ever broken, not at a
  hyphen either: a short cell such as a time or a region stays on one line, prose wraps between its
  words, columns grow to fit, and a table too wide for its column scrolls sideways. A row's rule is
  drawn by its cells, never by a pseudo-element on the row, which the table lays out as one more cell
  and shifts the body a column right. Its toolbar (Expand, Copy as Markdown or CSV) shows under the
  pointer in a row of its own over the card's right end, outside the card: laid in the head's
  corner, its buttons covered the last column's name (the owner, 12-05: "move them to the side"). A document's code block is the transcript's panel, its language and copy over the code
  and the same theme colours, so a fence reads alike in both. Its head is a row of its own, never a
  corner laid over the first line (the owner, 12-29: "It's hard to see the file type here and hit
  the copy button"): the language's logo at the code's left edge, the one a file of that language
  wears, then its name ("TypeScript", not `ts`) in the UI face and secondary ink, and Copy a full
  control. A language with no logo keeps the `</>` glyph, and a fence with no language shows neither.
  Copy says Copy beside its glyph and Copied beside the check, in one box sized for the longer word,
  so at rest, under the pointer and pressed only the glyph and the word change (the owner, 12-29:
  "The rounding of the card changes when we press it copy"); the word is its tooltip, so it has none.
  It stands one gap from the block's top and right, its corner nested in the block's. The block has one
  corner wherever it is drawn, in chat, a document or a notebook: a corner picked per place is what
  made the same block look right in one pane and wrong in the next. Down a long block the head sticks under the pane's top edge while the block is in view,
  and only while stuck stands on the block's face solid, as a table's pinned head does.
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
- A Library item under the pointer lifts on a tint of the ink, not a solid step, in the grid and the
  list alike and over a page's wall too, where its resting fills go solid (the owner, 12-04: "the
  background should not be solid… a little transparent"). The dither showing through a hovered item
  for as long as the pointer is there is the price he chose; at rest the wall rule holds.
- A list a person re-sorts travels to its new order: each item moves from where it stood to where it
  lands, on the move token and its spring, and one that was not on screen fades in (the owner, 12-04:
  "lists of items should animate"). Under Reduce motion the new order is a cut.
- A file's mark is its own logo, the one a developer already reads a file tree by (Material Icon
  Theme's, vendored in `assets/file-icons`): a `.ts` is the blue TS square, a `package.json` Node's
  hexagon, by the name first and then the extension, and Realm's coarse glyph only where the set has
  none (the owner, 10-13). One component draws it (`file-icon.tsx`) for the Library, the documents list
  and the prompter, so a file is the same shape in all three. Its colour is the file's signature, not
  a state, which with a teammate's icon is the only place a hue from the state palette may stand
  for something else.
- A text file is looked at as text. QuickLook's picture of a page of source is black type on a grey
  sheet in both faces; the viewer draws it with the documents pane's own editors instead. Source is
  highlighted with its line numbers on a sheet as tall as the file; code and plain text never
  soft-wrap, and scroll sideways under a gutter that stays put. LaTeX source wraps: its lines are a
  paper's paragraphs, so nothing scrolls under its line numbers and they stand with no rail. Markdown is read as a page, not as a
  card in a pane (the owner, 12-04: "having a card and displaying the rich markdown here is not it"):
  a column at a reading measure on the stage's own ground, the whole stage scrolling it, and its
  front-matter folded into one quiet line over the title instead of a fenced block of YAML. A file in
  the space's folder edits where it is read: a small bar of the six tools a reader reaches for
  floats over selected text, and the file is written back after a pause through the same lost-update
  guard as the documents pane. The pane's fixed formatting bar is for a page that is written first;
  a reader's page shows no tools until there is a selection to act on.
- A notebook is read as a page: cells in one column, code in the document's fenced panel with its run
  count in the quiet ink beside it, outputs as content under it. An error is the status row with its
  traceback folded; colour in an output comes from the terminal's authored sixteen. In the space's
  folder a cell's code edits where it is read, in the same panel, and a run is written back into the
  file as Jupyter writes it, through the documents pane's lost-update guard: what nobody changed keeps
  its bytes, so the file's diff is the edit and the outputs.
- In the prompter and in the message it was sent with, a file is one square at one size. A picture
  or a video fills it, a document's first page fills it under a small type label, and a file with no
  picture is its mark with its name under it, cut in the middle so the extension stays. A picture's
  name is the tooltip's, since there the picture says it is the right file. Remove is the ink on a
  ring of the ground it stands on, shown for the pointer and the keyboard, so it reads over a white
  screenshot and a black one.
- A browser of files leads with what KIND of thing a file is, as tabs, because that is the first
  narrowing a person reaches for. The rarer ones — which space, who made it — live behind a filter
  that lights while it narrows and says so as a chip by the tabs, undone from there: a list that is
  shorter than it should be has to say why. The toolbar rides under the page's head, in the column,
  and scrolls away with it.
- A folder in a list of files opens in place, as the Finder opens one in its window, never by handing
  it to the Finder (the owner, 12-05). The Library home shows the folder's folders and files where its
  lists were, with Back and Forward through the folders shown and a crumb up to the Library; Show in
  Finder stays in the menu for the folder on screen. That head is one row — where you are, a compact
  search with its Filter and Sort, the view switch, the actions — where the search takes only the
  room the crumb leaves, down to its magnifier, and only a pane under 480px gives it a short row of
  its own (the owner, 12-05: the search was "far too wide"). An open
  folder lists everything in it: the home's folded sections are a summary, and a folder asked for is
  not.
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
- A control that sends you to the file manager wears the file manager's own icon: the Finder's face,
  Explorer's folder, read off the machine (`FileManagerMark.tsx`), and Realm's folder only where there
  is none to read. It is the one full-colour mark in a row of quiet glyphs on purpose: it names the
  app you are about to be handed to (the owner, 12-04). In a menu it goes on the row that reveals, and
  in the OS's menu it keeps its colours rather than being inked as a template.
- A picture of a file earns its place where the picture IS the file. A screenshot, a mockup and a
  frame of video say more than any glyph; a page of source rendered into a 44px square says less
  than the four letters of its extension. The line is also a cost line, and that is not a detail to
  leave to taste: an image decodes in process, and everything else goes out to the platform's
  preview generator — one child process per tile, sixty per page of a grid. A deliberately opened
  preview may ask for anything; a list that scrolls may not.
- A picture opened in the side panel is the viewer's own stage, not a lesser picture of it: the
  dotted canvas, the zoom, the middle-button pan and the markup tools, read-only or not, whichever
  list opened it (the owner, 12-05: "the experiences need to be the same"). There the stage keeps its
  marks itself and answers its keys only once a press has put the keyboard in it, since the panel
  shares the window with a prompter.
- A file being looked at has its session's prompter under it. One viewer shows every file the app
  shows — a message's picture, a prompter's chip, a Library tile, the documents home — and a question
  asked there is a turn of the session the file came from, carrying the file, because that agent knows
  what the file is for; the viewer draws only its own part of the transcript, and a new version the
  answer names lands on the stage with the original one step back. The file on the stage never
  changes under the person: rewritten in place, by an agent or anything else, it waits behind a
  "Refresh for latest" pill at the top of the stage, whose × keeps the version shown until the next
  change, and a rewrite with the same bytes says nothing (the owner, 12-29). Marks drawn on a picture go as a
  copy with the marks in its pixels, so the agent sees what was circled rather than reading where. A
  file nobody can be asked about starts a session in its space at the first question, never at the
  look, and that session stays off the space's list until the answer's Save as a session keeps it;
  a look closed unsaved takes it away. The answer always lands on the surface it was asked from:
  going to the session is a button, never a jump (the owner, 12-04: "keeping us where we're at").
  A page of HTML is rendered, not photographed: a study guide fills the stage as the documents pane
  frames it, and in the window's theme: the pane hands the frame its tokens as the guide's own `--rg-*`
  variables, live, so a guide is never the grey and purple of a page that knows no theme, and a guide
  states no colour, font or corner of its own. Back and forward through the files sit in the head beside the name, on the row that
  holds the close. The ground is opaque: at 97% every label in the window ghosted beside the file's name, which
  reads as noise rather than context. A picture's dotted canvas, like the simulator's pane, is the theme's
  canvas, never the frame's grey (the owner, 12-05), and the middle button pans it at any zoom over any tool.
  A video or a sound stands on that canvas too, and a clip is fitted to the stage by its own ratio,
  never by what it happens to show: sized by its poster and then by its frames, it jumped from one
  size to another as it started (12-25).
- Measure what every source can report. A metric only some sources emit becomes a chart of which
  source reports it rather than of the thing it names — and where a figure genuinely cannot be
  stated, draw nothing at all rather than an empty meter, which is itself a claim.

## Boards

A board is for deciding what to make: screens, notes and pictures laid out side by side, and the one
picked handed to the agent to build.

- On a wide board, show Layers alongside the canvas so even an offscreen card can be selected.
  Give the canvas priority when space is tight and remember an explicit choice. Keep a screen's
  last painted frame visible until its replacement is drawn. An edit should change only what the
  person edited, without flashing the ground through the card.
- The board is an open ground, not a document in a frame (the owner, 12-29, picking look A of two:
  "A makes the most sense to me"). The ground is the pane's canvas with a quiet grid of the ink, the
  cards stand on it as their fills with nothing round them, and the tools float at its foot as one
  pill. What is about one card or one element opens beside it on the ground; what is about the board
  as a whole (the inspector, the comments, the library) takes a column at the pane's right.
- The board's own marks are drawn at the screen's size, over the cards, never scaled with them: the
  selection's ring and handles, a picked element's outline, a pin, an arrow's label, a card's name. At
  a tenth of the zoom a ring drawn in the card's units was a hair nobody could find, and at four times
  it was a bar across the page. The marks read the same at every zoom; only the cards move.
- A card's name is never covered. It stands over the card, and whatever else needs the card's corner
  (a pin, a count, the Ask box flipped above) keeps clear of it, pulled inside the card or set beside
  it. A name is how a card is found across a board of forty; one hidden under a pin is a card lost.
- A label is never on its line. An arrow's words stand beside the run they name, and give way to the
  cards rather than reaching over them; laid across the line, the words and the stroke read as one
  scribble (#1771).
- One press never costs work. Every change a person makes on a board, moving, sizing, retyping,
  removing, resolving a comment, is one step of the board's undo, and a removed card goes to the
  board's bin with its arrows and threads. So nothing on a board asks first: a question before Remove
  would guard what ⌘Z already guards.
- The accent is for what is chosen and the one way forward: the selection, the element picked, the
  tool in use, send, and Build this. A card, a section and an arrow are the ink's; a pin is the face of
  whoever left it.
- A board's colours stop at the card's edge. The ground, the names, the marks and every control are
  Realm's and follow the theme; a screen is the product's own page in its own colours, and no theme
  recolours it, because a screen tinted by the window is a picture of something nobody will ship.
- A half-written board costs only its broken part. A section without a whole place, or an arrow to a
  card that is not there, is kept in the file and left off the ground; a board whose file does not
  parse is shown read-only as it last was, and says where it stops.
- Build this is a request, not an action. It writes what the person would have typed into the
  prompter of the session beside the board, under whatever they had typed, with a picture of each
  screen, its file, the arrows between them, the parts they use and their open comments, and the
  keyboard after it. They read it, change it and send it, or do not. Its words are theirs to edit, so
  they read as a person writes: no headings, no JSON, nothing about tools. A comment an agent wrote
  goes in fenced as data, since the person may send it without reading every line. A session on
  another computer is handed the files themselves, never paths it cannot open, and no picture of a
  screen holding parts licensed for this Mac only.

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

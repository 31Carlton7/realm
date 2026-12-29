# realm-site

The marketing site for Realm — Next.js 16 and Tailwind 4, over real captures of the app.

Four routes for readers:

| Route | What it is |
| --- | --- |
| `/` | The landing page, laid out in [The landing page](#the-landing-page) below. |
| `/changelog`, `/changelog/[slug]` | Every notable change under one date marker per day, eight at a time behind a **Load more**; each one opens as an article. |
| `/docs`, `/docs/[slug]` | The documentation, described in [The docs](#the-docs) below. |
| `/blog`, `/blog/[slug]` | Longer writing, described in [The blog](#the-blog) below. |

`/features` redirects to `/`, which shows every feature it listed with its capture. `/oauth/callback` bounces a sign-in back to Realm on the reader's computer, and `/share` holds the pages the README's picture and the earlier share image are captured from.

The entries live in `content/changelog.ts` as typed blocks rather than Markdown — the site sits
outside the workspace's vitest projects, so a union the compiler checks beats a parser nothing can
test. `components/changelog/Prose.tsx` renders them; inline `` `code` `` and `**bold**` are the only
spans.

```sh
cd site
pnpm install
pnpm dev        # http://localhost:3100
```

## The landing page

`app/page.tsx` renders `components/ruled/RuledLanding`: a sky with Realm's window in it, then one ruled
column, 1248 wide, whose sections meet at a line with a node of the mark's hexagon at each end.

| Section | Component | What it does |
| --- | --- | --- |
| Opening | `ruled/Shot` (`Sky`), `ruled/Spaces` | The headline, the download, and Realm's window with three spaces to pick between. The picker is three radio buttons and CSS, so it works before the page's script runs. |
| Agents | `ruled/Agents` | The coding agents Realm runs, by their own marks and wordmarks (`public/landing/agents/`, from `@lobehub/icons-static-svg` 1.107.0, MIT). Each is grey until the pointer is on it. |
| Tiles | `Section`, `Tile` in `ruled/Parts` | Three crops of the app in a row, one claim each. |
| Steps, sub-agents, Library | `Split`, `Feature` in `ruled/Parts`, `ruled/Window` | A claim beside or over the part of the window it is about, on a sky (`Stage`). |
| Where it runs | `ruled/Drawings` | Three line drawings on the mark's geometry: the folder, the gateway, the closed box. |
| Realm and the terminal | `ruled/Versus` | `comparison` in `content/home.ts` as a table; a stack of rows on a phone. |
| Phone, close | `ruled/RuledLanding` | The iPhone app, and the download once more, on the sky. |
| What's new | `ruled/Writing` | The newest articles, then releases, three in all, with no cover twice. |

The headline is `site.headline` and the version is the changelog's newest release, so neither is written
in the page. The header's star count is GitHub's, asked for once an hour (`lib/github.ts`); when GitHub
does not answer, the button is the mark alone.

`/worlds` keeps the landing page before this one and `/2025` the one before that; neither is linked or
indexed.

### Its pictures

Everything in `public/landing/` is made by a script, and nothing on the page is drawn larger than its
file:

- `node scripts/shoot-landing.mjs <realm-3-0-design folder> [name…]` lays each scene of the 3.0 design
  out at the app's own size and photographs it at three or four pixels to the point, in light and dark.
  `content/landing.json` records the sizes `ruled/Shot` puts in `srcset`.
  `DRAFT=<folder>` writes one PNG of each to look at and leaves the site's files alone.
- `scripts/landing-art/` holds what is on the screens in those scenes: Ridgeline, the trail app an agent is
  building (`trail`, `ridgeline`), the web pages and Library previews (`pages`), the four spaces that are
  not about code (`everyday`: a document, a spreadsheet, a booking in the browser, a lab report), and the
  teammates and agents, drawn from the same marks the app uses (`teammates`, `marks`). `iphone` draws the phone, at an iPhone 17 Pro's
  measurements, because Apple's own frame art may not be redistributed.
- `node scripts/render-sky.mjs` draws the sky with a shader and encodes it in Display P3. `--draft`
  writes small ones to `.captures/sky` to look at.
- `node scripts/render-grain.mjs` draws the grain, a 192px tile laid at the screen's own pixels.

A picture is AVIF with full-resolution colour, because small coloured text goes soft without it, and one
WebP for a browser with no AVIF. Both looks are in the markup and only the one in use is fetched.

The opening walks through seven spaces by itself. `ruled/Spaces` lists them, and the order is also the
rail's in every picture (`SPACES` in `landing-art/pages.mjs`), so a new one means shooting all seven
again. `ruled/Tour` moves the picker on when the wash across the chosen tab ends, which is a CSS
animation: change its length in `ruled.module.css`. It holds while a tab is pointed at or the opening is
off screen, stops when a space is picked by hand, and starts stopped for a reader who asks for less
motion or less data. With no script the tabs are plain radio buttons.

The Personal space's picture is a crop of Frederic Church's "Twilight in the Wilderness", from the
Cleveland Museum of Art's open collection (CC0). The campsites are public-domain photographs from
Wikimedia Commons: [East Lake Campground](https://commons.wikimedia.org/wiki/File:EAST_LAKE_CAMPGROUND-DESCHUTES-105_(28698439706).jpg)
(US Forest Service), [Stanton Mountain](https://commons.wikimedia.org/wiki/File:Stanton_Mountain_reflected_in_Lake_McDonald.jpg),
[Jackson Lake](https://commons.wikimedia.org/wiki/File:Jackson_Lake_Reflection.jpg) (both National Park
Service) and [Rocky Mountain National Park](https://commons.wikimedia.org/wiki/File:Rocky_Mountain_National_Park_lake_reflection.jpg). The names on the screens are made up: keep real
projects, people and accounts out of them.

Words over the sky stand in a `data-clear` block (`tests/clear-text.test.mjs` refuses any that do not),
and `node scripts/check-hero-text.mjs` measures them against the pixels behind them.

## The docs

`/docs` is how Realm works, page by page, written for the shipped app: every label is the one the app
shows, read from its source (last checked against Realm 2.8.3). When the app changes, the page
changes with it, and a feature the source does not have is not documented.

Each page is a module in `content/docs/`, written with the small constructors in
`lib/docs-blocks.ts` (`p`, `h2`, `steps`, `table`, `note`, `figure`…) so a page reads close to its
prose. The groups and their order are `content/docs/index.ts`, and the nav, the docs home and each
page's previous and next all read them from there. Inline, any text may carry `` `code` ``,
`**bold**` for a label the app shows, `[a link](/docs/sessions#goals)`, and keys as `[[⌘⇧P]]`, each
modifier its own keycap.

`lib/docs.ts` refuses a broken page at build: a slug used twice, a link to a docs page or heading
that is not there, or a figure whose capture was never taken. A figure is a whole scene, a part
(`public/product/parts.json`), one of the changelog's crops, or one of the docs' own crops
(`public/docs/`), which `node scripts/docs-crops.mjs` cuts from the 4320px scenes so each page shows
the one surface it is about at the size it has in the app. Re-run it after a capture run retakes a
scene, and re-read every caption beside what it rewrote.

`/docs` is a front page of ruled cells under Realm's window, its four parts numbered on the picture. Every
other page (`app/docs/(pages)/`) stands between two maps: the docs' own on the left, and the page's
sections on the right with the one being read marked. Below 1240px the page's sections fold under its
first lines, and below 1024px the docs' map folds into one control at the head of the page. A figure is a
band across the column with the picture on it and its caption under that.

## The blog

Each article is a module in `content/blog/`, listed in `content/blog/index.ts` and built from the
changelog's blocks. An article with `draft: true` is built only when `REALM_SITE_DRAFTS=1` is set, so a
normal build and a deploy leave it out; while no article is published, `/blog` is a 404 and nothing
links to it. A figure with a phone cut is a pair of 2× captures in `public/blog/`.

Articles and changelog entries are headed by a cover (`content/covers.json`, `public/covers/`): the
same art in eighteen colours, assigned to a release or picked by its slug. After changing one, run
`node scripts/encode-covers.mjs`.

## Why it is not in the pnpm workspace

The root `pnpm-workspace.yaml` globs `apps/*` and `packages/*`. `site/` is deliberately outside both,
and carries its own `pnpm-workspace.yaml` with `packages: []` so pnpm stops searching upward.

That file is load-bearing. Without it, `pnpm install` run inside `site/` finds the monorepo root and
installs **all six workspace projects** — Electron, `node-pty`, and the private Hugeicons Pro registry
that a Vercel build has no token for. With it, the install resolves against `site/pnpm-lock.yaml`
alone: 63 packages, no native builds, no private registry.

## Deploying to Vercel

The Vercel project has no Git repository connected, so pushing or merging ships nothing. A deploy is
`vercel deploy --prod` from inside `site/`, and it ships whatever that folder holds, so check first
that it holds what is live. Framework preset, install command and build command all come from
`vercel.json`.

`pnpm build` ends with `scripts/check-release-drift.mjs`, which fails the deploy if the rendered landing
page names any release but the newest in `content/changelog.ts`. The page reads its version, its short
line (`short` on the entry) and its link from that entry, so adding a release to the changelog is all it
takes to change them.

Every changelog entry is prerendered at build time. `/` and `/changelog` revalidate hourly, for the
release lookup described below.

### Optional environment

| Variable | Effect |
| --- | --- |
| `NEXT_PUBLIC_REPO_URL` | Overrides the GitHub link. The default in `lib/site.ts` points at the public repository. |

## The download button

`lib/release.ts` asks GitHub for the latest release and links its files directly, cached for an
hour. Each file is named for its version (`Realm-2.8.3-arm64.dmg`), so there is no fixed URL
that always points at the newest one — resolving it at render is what keeps the button from going
stale a release after someone last edited the file. Rate limit, network failure or a release missing a
build all fall back to the releases page, which is always true. The version the page prints comes from
the changelog, not from here, so for up to an hour after a release the buttons can still point at the
one before it.

Because of that fetch, `/` and `/changelog` revalidate hourly rather than being pure static output;
the entry pages are fully prerendered.

## The landing page's app pictures

`scripts/capture-landing.mjs` photographs the landing page's app windows and tiles in a released
build, light and dark, and encodes them to `public/landing/` (AVIF at each width, one WebP, and each
picture's size in `content/landing.json`). The app runs hidden on a scratch home with made-up
spaces and a scripted agent (`scripts/landing-app/`), so no real name or account is in a picture.

```sh
# the built checkout of a release (for 3.2.1: the v3.2.1 tag, built)
DRAFT=<folder> node scripts/capture-landing.mjs <built checkout> [name…]   # PNGs only, to look at
node scripts/capture-landing.mjs --encode <folder> [name…]                 # encode the PNGs in a folder
```

`name` is a window (`space-site`, `space-sheets`, …) or a tile (`design`, `usage`, …); with none, every
picture is retaken. `scripts/capture-product.mjs` takes `REALM_CAPTURE_BUILD=<built checkout>` to
photograph a release's build instead of this one, but its scenes follow the newest UI, not 3.2.1's.

## The feature captures

`scripts/capture-product.mjs` boots the BUILT app (`pnpm build` at the repo root first) on a
disposable `REALM_HOME`, stages a profile's worth of work through the same RPC and UI paths a person
uses — five spaces across two profiles, sessions waiting, working and finished, a delegation, three
scheduled tasks and a run, a Library — and screenshots a list of scenes at 1440×900 and 3× density
into `.captures/` (not in git). `scripts/encode-product.mjs` then writes what the site serves, all of
it lossless WebP: every scene at 1× and as shot (`public/product/<scene>-1440.webp`, `-4320.webp`),
each part of the window the landing page shows on its own, and its phone cut where it has one
(`public/product/parts/`, with each one's size and corner in `parts.json`), and the crops the
changelog's figures import
(`public/product/details/`). `pnpm capture:encode` re-runs that step alone.

```sh
pnpm build                      # from the repo root — a stale build reads as a live bug
pnpm --filter realm-site capture:product
```

Nothing it runs is billed and nothing reaches GitHub: Claude and Codex are the scripted agent
(`REALM_FAKE_STANDS_IN`), so the chips still name the models a real session runs, and Code review
reads the fixture pull requests through a fake `gh`. Nothing of the developer's is reached either:
the app gets an allowlisted environment and the system's PATH, so no agent CLI of theirs is probed,
and the server reads skills, Claude and Codex files from empty folders of the run's own
(`REALM_USER_HOME`). The window is the harness's capture window (`REALM_LIVE_SCRATCH=capture`,
`apps/desktop/src/main/live-scratch.ts`): invisible, unfocusable and click-through, so a run never
comes in front of whoever is at the Mac. `REALM_CAPTURE_SERVER_PORT`, `REALM_CAPTURE_CDP_PORT` and
`REALM_CAPTURE_SCRATCH` move its ports and its scratch home; `REALM_CAPTURE_ONLY` runs a subset, for
diagnosis; `REALM_CAPTURE_HOLD=<minutes>` keeps the staged app up afterwards, for trying a new scene's
selectors over DevTools.

Scenes are independent and each is wrapped: a selector that has moved loses one image and prints
why, rather than ending the run. The names that survived are written to
`public/product/manifest.json`, and the landing page shows a claim's whole scene only where that scene
is in it — so a broken scene drops out instead of shipping a hole.

Four things the script and the pages are careful about, all of which have bitten:

- **Sharpness.** A claim used to zoom into part of its scene, and a 2× capture zoomed that far drew
  fewer than two image pixels per CSS pixel on a Retina screen. Next's optimiser made it worse: it
  served every capture as lossy WebP at quality 75 with the colour at half resolution, which smears
  small text. So the window is shot at 3×, a claim's part is photographed on its own at that density
  and drawn near the size it has in the app, and the pages serve the files as written, never through
  `/_next/image`.

- **The computer name.** Every shot walks its text nodes and replaces the developer's machine name,
  and the scratch home's path, before capturing. It is not enough to do it once during staging —
  each composer redraws it.
- **The display.** The window renders in sRGB (`--force-color-profile=srgb`). Left to the display, a
  capture carries that display's own profile, and the same scene came out vivid from an external
  screen and washed out from the Mac's P3 panel.
- **The browser pane.** There is deliberately no browser scene: the pane is a native
  `WebContentsView`, and a renderer screenshot cannot see its pixels.

## The mark, and the glass

The mark is flat: the cube's silhouette with the doorway cut out of it. `scripts/render-icons.mjs`
(`node scripts/render-icons.mjs`) draws every file of it the site serves, in one flat blue, `#4f8cf5`:

- `public/icon.svg` is the favicon, `app/favicon.ico` is for browsers that ask for an .ico, and
  `public/mask-icon.svg` is Safari's pinned tab, in black for Safari to colour. The header and footer
  draw the mark inline beside the name (`components/landing/Mark.tsx`).
- `public/realm-mark.svg` is the mark on the share cards, and `public/apple-icon.png` is full-bleed
  because iOS rounds it.
- `public/app-icon.png` is a picture of the app's own icon (the tile inset the way the Dock draws it), so
  it keeps the app's three planes and larger doorway.

The home page's share card and the tours' are drawn by `scripts/home-card.mjs` (`pnpm capture:cards`) from
the landing page's own window and sky; run it again when those change. The cards of the changelog, the
docs and the blog are drawn at build (`lib/og/card.tsx`).

The home page, the changelog, the docs home and a release can also carry a moving card: a silent loop of a
few seconds that starts and ends on the still one, named as the page's `og:video`. Messages plays it; an app
that plays no video shows the still, as before. After adding a release to the changelog, run
`pnpm capture:moving` (`scripts/moving-cards.mjs`; it needs ffmpeg) and commit `public/og/moving/` and
`lib/og/moving.json` with it. A page with no loop drawn for it shows only its still, and so do the changelog
and the docs home once their count of releases or pages has moved on from the loop's.

`app/layout.tsx` lists the icons rather than leaving them to Next's file names, because Safari's mask
icon has no file convention and naming any icon in the metadata replaces the file-based ones.

`lib/mark.ts` works the mark's geometry out the way `mark.mjs` does: its six faces, the walls and
the doorway's floor, jamb and back. The landing page's field builds every realm on it from exactly that
drawing (`components/realms/hive/cube.ts`), the cube with the app icon's doorway, which is larger than
the site mark's.

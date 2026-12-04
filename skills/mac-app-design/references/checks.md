# Proving the look

Everything here was learned by getting it wrong first. The scripts are in `checks/`.

## How the app is pictured

The built app is launched in a window nobody can see, on a made-up home folder, and driven over the
DevTools protocol (`checks/live-app.mjs`: `launchLiveApp`, `windowTools`). Never capture a
region of the person's screen and never open a visible window to take a picture.

- `shots(name)` writes `name-dark.png` and `name-light.png`. The page is transparent, so each
  capture is taken over a stand-in for the window's material: a soft wash of colour set as the root's
  background for the length of the capture.
- A close-up is the same capture with a `clip` at `scale: 2` (`settings-live.mjs`, `closeUps`). A
  clip is measured from the top of the page, not of the window: add `scrollY`.
- Read every picture you make before claiming anything about it, then again zoomed on the part that
  matters. Say what the captures cannot show: the real material, native views, motion, the Dock.

## Three checks that pictures and scripted clicks do not make

**1. Can the words under glass be read?** A solid stand-in hides the failure: over a solid ground a
blur always covers. Measure on the page with nothing behind it, as the window has it. Hide the
control's own label, capture the strip inside it, and take the largest step in brightness between
two pixels side by side. Words showing through are steps of dozens; a blur leaves one or two. Take
the same measure with the blur switched off, to prove there were words there to blur.

```js
// checks/glass-live.mjs: sharpestBehind(button, backdrop)
const through = await sharpestBehind(".lib-reader-bar .btn", "none");  // 106 of 255: the words are there
const blurred = await sharpestBehind(".lib-reader-bar .btn");          //   2 of 255: they cannot be read
check("words under a bar's button cannot be read through it", through >= 30 && blurred <= 4);
```

Before the fix the same measure read 27 (dark) and 14 (light). A landing page's bar is measured
the same way: 2 with the glass, 73 to 84 with its blur off.

**2. Can a real press reach every control?** A scripted click never meets the window's drag
regions, so a button in a title bar can be dead in the real window while every test passes. Ask the
page which controls lie in a drag region:

```js
// checks/live-app.mjs: windowTools(app).unreachable()
[...document.querySelectorAll("button, select, input, textarea, a[href], label, [role=button]")].filter((el) => {
  if (el.getClientRects().length === 0) return false;
  for (let at = el; at !== null; at = at.parentElement) {
    const region = getComputedStyle(at).getPropertyValue("-webkit-app-region");
    if (region === "no-drag") return false;
    if (region === "drag") return true;
  }
  return false;
})
```

Run it in every section's check with that section's panes open. On the app it was built for it found Not a problem,
Approve, Scan again and Read again.

**3. Is it centred, to the pixel?** Measure boxes, do not judge by eye. For a ring round a swatch:
the ring's centre and the swatch's centre from `getBoundingClientRect`, at one and at two pixels to
the point (`Emulation.setDeviceMetricsOverride`), and that the ring's offset is a whole number of
device pixels (`settings-live.mjs`). For two cards side by side: equal heights and their parts at
the same offsets (`cardsAlign`).

## Measuring a screenshot the person sends

When they say something is off, measure their picture before changing anything: read the PNG, find
the rows and columns each thing occupies (a threshold on its colour), and compare centres. On that app
this showed the traffic lights' middle 31 points down against the head's buttons at 30, from a
696px-wide screenshot. A close-up of the app's own capture then showed a list's title 2 points left
of its rows' words.

## What to run before saying it is done

- Both faces of every screen touched, read at full size.
- Less transparency and more contrast (`Emulation.setEmulatedMedia`).
- The narrowest window the app allows, and a wide one.
- A long title, an empty value, a list of one and a list of hundreds.
- Then open the real app for the person and say plainly that the real window is theirs to judge.

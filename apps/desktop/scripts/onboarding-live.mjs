/** Check the built first-run flow at wide, narrow and short sizes on a scratch home. */
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { advanceSetup, setUpMyself, waitForSetup } from "./lib/onboarding.mjs";

const app = await launchLiveApp({ name: "onboarding", env: {
  REALM_FAKE_STANDS_IN: "claude,codex", REALM_NO_LAYA_AUTO_INSTALL: "1",
}, args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"] });
const { page } = app;
const out = process.env.LIVE_OUT ?? os.tmpdir();
const sizes = [["wide", 1440, 901], ["minimum", 900, 901], ["narrow", 520, 901], ["short", 1440, 520]];

async function checkLayout(size, step) {
  const geometry = await page.eval(`(() => {
    const scroller = document.querySelector(".ob-stage, .onboarding-first-session");
    const action = scroller.querySelector(".ob-controls, .composer-send");
    const crumb = document.querySelector(".ob-crumb").getBoundingClientRect();
    const overlap = [...document.querySelectorAll(".onboarding-chrome .tb")].some((button) => {
      if (!button.getClientRects().length) return false;
      const { left, right } = button.getBoundingClientRect();
      return right > crumb.left && left < crumb.right;
    });
    const position = scroller.scrollTop;
    scroller.scrollTop = scroller.scrollHeight;
    const reachable = action.getBoundingClientRect().bottom <= scroller.getBoundingClientRect().bottom + 1;
    scroller.scrollTop = position;
    const dock = scroller.querySelector(".composer-dock");
    const dockFillsViewport = dock?.getBoundingClientRect().height >= scroller.clientHeight;
    return { overlap, reachable, dockFillsViewport: !!dockFillsViewport, clipped: scroller.scrollWidth > scroller.clientWidth + 1 };
  })()`);
  assert.equal(geometry.overlap, false, `${size} ${step} overlaps the breadcrumb`);
  assert.equal(geometry.clipped, false, `${size} ${step} scrolls sideways`);
  assert.equal(geometry.dockFillsViewport, false, `${size} ${step} reports the scroll area as the composer dock`);
  assert.equal(geometry.reachable, true, `${size} ${step} clips the action even after scrolling`);
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  for (const step of ["import", "agent", "space", "appearance"]) {
    await waitForSetup(page, step);
    for (const [size, width, height] of sizes) {
      await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      for (const mode of ["light", "dark"]) {
        await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: mode }] });
        const started = Date.now();
        await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 5000, `${step} ${size} ${mode} theme`);
        console.log(`${step} ${size} ${mode} applied after ${Date.now() - started}ms`);
        await sleep(250);
        const geometry = await page.eval(`(() => {
          const art = document.querySelector(".ob-main .onboarding-art img");
          const backdrop = document.querySelector(".ob-main .ob-backdrop .hero-backdrop");
          return {
            mode: document.documentElement.dataset.mode,
            fullBleed: art ? art.naturalWidth > 0 && getComputedStyle(art).objectFit === "cover" : !!backdrop,
            focused: document.activeElement?.labels?.[0]?.textContent,
          };
        })()`);
        assert.equal(geometry.mode, mode);
        await checkLayout(size, step);
        assert.equal(geometry.fullBleed, true);
        if (step === "space") assert.equal(geometry.focused, "Name");
        console.log(await app.screenshot(path.join(out, `onboarding-${step}-${size}-${mode}.png`)));
      }
    }
    if (step === "space") {
      await page.send("Input.insertText", { text: "W".repeat(52) });
    }
    if (step === "appearance") {
      await page.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 760, deviceScaleFactor: 1, mobile: false });
      await page.eval(`document.querySelector('.look-choice input[value="off"]').click()`);
      await until(() => page.eval(`!!document.querySelector('.look-choice input[value="off"]:checked') && !document.querySelector('.ob-backdrop .hero-backdrop') && !document.documentElement.dataset.wash`), 5000, "no wallpaper");
      if (process.platform === "darwin") {
        const rows = await page.eval(`[...new Set([...document.querySelectorAll('.app-icon-opt')].map(el => el.offsetTop))].map(y => [...document.querySelectorAll('.app-icon-opt')].filter(el => el.offsetTop === y).length)`);
        assert.deepEqual(rows, [6, 6]);
        await page.eval(`document.querySelector('.app-icon-grid input[value="aurora"]').click()`);
        await until(() => page.eval(`window.realm.appIcon.get().then(id => id === 'aurora')`), 5000, "Aurora on the Dock");
      }
      await checkLayout("plain", step);
      console.log(await app.screenshot(path.join(out, "onboarding-plain-appearance.png")));
    }
    if (step === "import") await setUpMyself(page);
    await advanceSetup(page, step);
  }
  await until(() => page.eval(`!!document.querySelector("[data-onboarding-ready] textarea")`), 30_000, "first composer");
  assert.match(await page.eval(`document.querySelector("[data-onboarding-ready] textarea").value`), /first task/);
  assert.equal(await page.eval(`!!document.querySelector(".ob-sidebar") && !document.querySelector(".msg-user")`), true);
  for (const [size, width, height] of sizes) {
    await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await checkLayout(size, "ready");
    console.log(await app.screenshot(path.join(out, `onboarding-ready-${size}.png`)));
  }
} finally {
  await app.stop();
}

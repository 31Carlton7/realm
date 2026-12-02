/** Check the built first-run flow at wide and narrow sizes on a scratch home. */
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { advanceSetup, waitForSetup } from "./lib/onboarding.mjs";

const app = await launchLiveApp({ name: "onboarding", env: {
  REALM_FAKE_STANDS_IN: "claude,codex", REALM_NO_LAYA_AUTO_INSTALL: "1",
}, args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"] });
const { page } = app;
const out = process.env.LIVE_OUT ?? os.tmpdir();

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  for (const step of ["welcome", "agent", "space", "appearance", "extras"]) {
    await waitForSetup(page, step);
    for (const [size, width] of [["wide", 1200], ["narrow", 520]]) {
      await page.send("Emulation.setDeviceMetricsOverride", { width, height: 860, deviceScaleFactor: 1, mobile: false });
      for (const mode of ["light", "dark"]) {
        await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: mode }] });
        await sleep(250);
        const geometry = await page.eval(`(() => {
          const scroller = document.querySelector(".onboarding-scroll");
          const footer = document.querySelector(".onboarding-foot").getBoundingClientRect();
          const art = document.querySelector(".onboarding-stage .onboarding-art img");
          return {
            mode: document.documentElement.dataset.mode,
            clipped: scroller.scrollWidth > scroller.clientWidth + 1,
            footerInView: footer.bottom <= innerHeight,
            fullBleed: art.naturalWidth > 0 && getComputedStyle(art).objectFit === "cover",
            focused: document.activeElement?.getAttribute("aria-label"),
          };
        })()`);
        assert.equal(geometry.mode, mode);
        assert.equal(geometry.clipped, false, `${size} ${step} scrolls sideways`);
        assert.equal(geometry.footerInView, true, `${size} ${step} clips the footer`);
        assert.equal(geometry.fullBleed, true);
        if (step === "space") assert.equal(geometry.focused, "Space name");
        console.log(await app.screenshot(path.join(out, `onboarding-${step}-${size}-${mode}.png`)));
      }
    }
    await advanceSetup(page, step);
  }
  await until(() => page.eval(`!!document.querySelector("[data-onboarding-ready] textarea")`), 30_000, "first composer");
  assert.match(await page.eval(`document.querySelector("[data-onboarding-ready] textarea").value`), /first task/);
  assert.equal(await page.eval(`!!document.querySelector(".sidebar") && !document.querySelector(".msg-user")`), true);
  console.log(await app.screenshot(path.join(out, "onboarding-ready.png")));
} finally {
  await app.stop();
}

import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const app = await launchLiveApp({ name: "workspace-startup" });
const { page } = app;
const shot = (name) => app.screenshot(path.join(process.env.LIVE_OUT_DIR ?? os.tmpdir(), name + ".png"));
const ready = () => until(() => page.eval('!document.querySelector("#boot") && !!document.querySelector(".panehost .panel")'), 30000, "restored workspace");
try {
  await setupLiveSpace(page, "Studio");
  await ready();
  // Hold just the first profile read. Other calls and the server stay live.
  const { identifier } = await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `
    const original = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (typeof data === "string" && data.includes('"profiles.list"')) {
        WebSocket.prototype.send = original;
        window.heldProfile = true;
        return;
      }
      return original.call(this, data);
    };
  ` });
  await page.send("Page.reload");
  await until(() => page.eval("window.heldProfile === true"), 20000, "pending profile request");
  await sleep(700);
  await shot("startup-mark");
  await until(() => page.eval('!!document.querySelector(".startup-recovery") && !document.querySelector("#boot")'), 20000, "recovery");
  assert.equal(await page.eval('document.body.innerText.includes("Create a space")'), false);
  await shot("startup-recovery");
  await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  await page.eval('document.querySelector(".startup-recovery .primary").click()');
  await sleep(500);
  await ready();
  await shot("startup-restored");
  console.log("Retry restored the workspace after a withheld profile read");
} finally {
  await app.stop();
}

import { sleep, until } from "./live-app.mjs";

/* `page` is anything with `eval(js)`: a launchLiveApp page, or `{ eval: (js) => evalIn(c, js) }`. */

/** Bring your work with you shows only when the scan finds past sessions on the machine running the
 *  check, so a walk to any later step passes it with Start fresh: a check never imports by accident. */
const passImport = `(() => {
  const form = document.querySelector('.onboarding[data-step="import"]');
  if (!form) return false;
  const fresh = [...form.querySelectorAll('.ob-controls button')].find((b) => b.textContent.trim() === "Start fresh");
  fresh ? fresh.click() : form.requestSubmit();
  return true;
})()`;

export const waitForSetup = (page, step) =>
  until(async () => {
    if (await page.eval(`!!document.querySelector('.onboarding[data-step="${step}"]')`)) return true;
    if (step !== "import") await page.eval(passImport);
    return false;
  }, 30_000, `setup: ${step}`);

export async function advanceSetup(page, step) {
  await waitForSetup(page, step);
  await page.eval(`document.querySelector('.onboarding[data-step="${step}"]').requestSubmit()`);
}

/** Welcome's second way on: every step, Your work and iPhone included, where Continue skips them. */
export async function setUpMyself(page) {
  await waitForSetup(page, "welcome");
  await page.eval(`[...document.querySelectorAll('.onboarding .ob-controls button')].find((b) => b.textContent.trim() === "Choose each step").click()`);
}

export async function setupLiveSpace(page, name) {
  await advanceSetup(page, "welcome");
  await advanceSetup(page, "agent");
  await waitForSetup(page, "space");
  await page.eval(`(() => {
    const input = document.querySelector('.onboarding #onboarding-space-name');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(name)});
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await advanceSetup(page, "space");
  await advanceSetup(page, "appearance");
  await until(() => page.eval(`!!document.querySelector('[data-onboarding-ready] textarea')`), 30_000, "first composer");
}

/** Walks a first run on its defaults, whatever its steps are, until the window takes setup's place. */
export async function takeSetupDefaults(page) {
  const open = () => page.eval(`!!document.querySelector('form.onboarding')`);
  for (let i = 0; i < 10 && await open(); i++) {
    if (!(await page.eval(passImport))) await page.eval(`(document.querySelector('form.onboarding')?.requestSubmit(), true)`);
    await sleep(1500);
  }
}

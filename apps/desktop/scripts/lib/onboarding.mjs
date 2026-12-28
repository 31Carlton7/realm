import { until } from "./live-app.mjs";

export const waitForSetup = (page, step) =>
  until(() => page.eval(`!!document.querySelector('.onboarding[data-step="${step}"]')`), 30_000, `setup: ${step}`);

export async function advanceSetup(page, step) {
  await waitForSetup(page, step);
  await page.eval(`document.querySelector('.onboarding[data-step="${step}"]').requestSubmit()`);
}

/** Welcome's second way on: every step, Appearance and Extras included, where Get started skips them. */
export async function setUpMyself(page) {
  await waitForSetup(page, "welcome");
  await page.eval(`[...document.querySelectorAll('.onboarding .ob-controls button')].find((b) => b.textContent.trim() === "Set up myself").click()`);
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
  await until(() => page.eval(`!!document.querySelector('[data-onboarding-ready] textarea')`), 30_000, "first composer");
}

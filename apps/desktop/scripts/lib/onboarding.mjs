import { until } from "./live-app.mjs";

export const waitForSetup = (page, step) =>
  until(() => page.eval(`!!document.querySelector('.onboarding[data-step="${step}"]')`), 30_000, `setup: ${step}`);

export async function advanceSetup(page, step) {
  await waitForSetup(page, step);
  await page.eval(`document.querySelector('.onboarding[data-step="${step}"]').requestSubmit()`);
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
  await advanceSetup(page, "extras");
  await until(() => page.eval(`!!document.querySelector('[data-onboarding-ready] textarea')`), 30_000, "first composer");
}

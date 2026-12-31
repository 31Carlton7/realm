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
  await until(() => page.eval(`!!document.querySelector('[data-onboarding-ready] .composer-input')`), 30_000, "first composer");
}

/**
 * Past setup and onto a new session of the scripted agent, in front. Setup's own session runs a real
 * engine, so it is deleted before anything is typed in the window, and nothing a check presses can
 * reach it and bill anyone. `call` is the check's RPC to the server.
 */
export async function openFakeSession(page, call, title = "Live") {
  const space = (await call("spaces.list", {}))[0];
  for (const s of await call("sessions.list", { spaceId: space.id })) {
    if (s.agentKind !== "fake") await call("sessions.delete", { id: s.id });
  }
  const { session, itemId } = await call("sessions.create", { spaceId: space.id, agentKind: "fake", title });
  const store = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
    for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
  await until(() => page.eval(`!!${store}`), 15_000, "the store");
  await page.eval(`(async () => { await ${store}.getState().openItem(${JSON.stringify(itemId)}); return true; })()`);
  await until(() => page.eval(`!!document.querySelector('.session-pane .composer') && !document.querySelector('[data-onboarding-ready]')`), 20_000, "the scripted session's prompter");
  return session;
}

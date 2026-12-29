/**
 * Reading Realm's page overlays from a live check. The picker, annotate and design mode's selection run
 * in Realm's isolated world (`OVERLAY_WORLD` in src/main/browser-agent.ts), so the page's own world sees
 * their DOM and none of their state (`window.__realmPicker`), and the selection's shadow root is closed.
 *
 *   const overlay = overlayWorld(browser);       // one per connection
 *   await overlay.eval("!!window.__realmPicker");
 *   await overlay.shadow("realm-design-selection", `root.querySelector("textarea").value`);
 *
 * `eval` runs in the newest overlay world of the page, or in the page's own world when the page has
 * none yet, where the same expression reads as "not armed". `shadow` reaches a host's shadow root,
 * open or closed, through the DOM domain, as DevTools does, and runs `expression` with it as `root`;
 * null when the host is not on the page.
 */
export const OVERLAY_WORLD = "realm-overlay";

export function overlayWorld(connection) {
  let context = null;
  connection.on("Runtime.executionContextCreated", ({ context: c }) => { if (c?.name === OVERLAY_WORLD) context = c.id; });
  connection.on("Runtime.executionContextDestroyed", ({ executionContextId }) => { if (executionContextId === context) context = null; });
  connection.on("Runtime.executionContextsCleared", () => { context = null; });
  // Off and on again: `Runtime.enable` reports every context that exists only when it turns it on.
  const ready = connection.send("Runtime.disable").catch(() => {}).then(() => connection.send("Runtime.enable"));
  const value = (r, what) => {
    if (r.exceptionDetails) throw new Error(`${what}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  };
  return {
    async eval(expression) {
      await ready;
      const r = await connection.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, ...(context ? { contextId: context } : {}) });
      return value(r, "overlay eval");
    },
    async shadow(hostName, expression) {
      await ready;
      const { root } = await connection.send("DOM.getDocument", { depth: -1, pierce: true });
      const find = (node) => {
        if (node.localName === hostName) return node;
        for (const child of node.children ?? []) { const hit = find(child); if (hit) return hit; }
        return null;
      };
      const shadowRoot = find(root)?.shadowRoots?.[0];
      if (!shadowRoot) return null;
      const { object } = await connection.send("DOM.resolveNode", { backendNodeId: shadowRoot.backendNodeId });
      try {
        const r = await connection.send("Runtime.callFunctionOn", {
          objectId: object.objectId, functionDeclaration: `function () { const root = this; return (${expression}); }`, returnByValue: true, awaitPromise: true,
        });
        return value(r, `in ${hostName}'s shadow root`);
      } finally {
        await connection.send("Runtime.releaseObject", { objectId: object.objectId }).catch(() => {});
      }
    },
  };
}

/**
 * jsdom stand-ins for the two things a page cannot do to Realm's overlays (`OVERLAY_WORLD`), so the
 * overlay tests can do them on the person's behalf and still prove the page cannot:
 *
 *   - `input` dispatches a TRUSTED event, as a real press or CDP input is. jsdom's `dispatchEvent`
 *     marks every event untrusted, as a browser does for page script, so this goes through jsdom's own
 *     internal dispatch, which is what jsdom uses for the events it fires itself.
 *   - `shadowOf` reads a CLOSED shadow root, as DevTools can and the page cannot.
 */
type Impl = { isTrusted: boolean; _dispatch(e: unknown): void };
const impl = (o: object): Impl => (o as Record<symbol, Impl>)[Object.getOwnPropertySymbols(o).find((s) => s.description === "impl")!]!;

/** Dispatch `event` at `target` as the browser dispatches a person's input: trusted. */
export function input<E extends Event>(target: EventTarget, event: E): E {
  impl(event).isTrusted = true;
  // At the window: dispatched at the document, whose path ends at the window, as a key with no focus is.
  impl(target === window ? document : target)._dispatch(impl(event));
  return event;
}

/** A trusted click, which also runs the element's activation (a submit button submits). */
export const press = (target: EventTarget): MouseEvent => input(target, new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));

const roots = new WeakMap<Element, ShadowRoot>();
const attach = Element.prototype.attachShadow;
Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit) {
  const root = attach.call(this, init);
  roots.set(this, root);
  return root;
};

/** The shadow root `host` attached, open or closed. */
export const shadowOf = (host: Element | null | undefined): ShadowRoot | null => (host ? roots.get(host) ?? null : null);

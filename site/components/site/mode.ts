/** Where the reader's choice of light or dark is kept, as the design's prototype kept it. */
export const MODE_KEY = "realm-site-mode"

/**
 * Sets `data-mode` on the root before the first paint: the reader's last choice, else their system's.
 * The landing page is always dark, whatever the root says (it carries its own `data-mode`).
 */
export const SET_MODE = `try{var m=localStorage.getItem("${MODE_KEY}");if(m!=="light"&&m!=="dark")m=matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";document.documentElement.dataset.mode=m}catch(e){document.documentElement.dataset.mode="dark"}`

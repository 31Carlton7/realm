import { useEffect, useState } from "react";
import { capabilities } from "../../platform";
import defaultIcon from "../../assets/app-icons/default.png?inline";
import chalk from "../../assets/app-icons/chalk.png?inline";
import ink from "../../assets/app-icons/ink.png?inline";
import indigo from "../../assets/app-icons/indigo.png?inline";
import clay from "../../assets/app-icons/clay.png?inline";
import frost from "../../assets/app-icons/frost.png?inline";
import smoke from "../../assets/app-icons/smoke.png?inline";
import sticker from "../../assets/app-icons/sticker.png?inline";
import ocean from "../../assets/app-icons/ocean.png?inline";
import ember from "../../assets/app-icons/ember.png?inline";
import aurora from "../../assets/app-icons/aurora.png?inline";
import mint from "../../assets/app-icons/mint.png?inline";

/** Every icon Realm ships: the bundle's own first, then the same flat mark in greys, then the colour variants. Ids are main's (`APP_ICON_IDS`, main/app-icon.ts), which refuses any other —
 *  `app-icon.test.ts` holds the two lists and the asset files together. */
export const APP_ICONS = [
  { id: "default", label: "Realm", src: defaultIcon },
  { id: "chalk", label: "Chalk", src: chalk },
  { id: "ink", label: "Ink", src: ink },
  { id: "indigo", label: "Indigo", src: indigo },
  { id: "clay", label: "Clay", src: clay },
  { id: "frost", label: "Frost", src: frost },
  { id: "smoke", label: "Smoke", src: smoke },
  { id: "sticker", label: "Sticker", src: sticker },
  { id: "ocean", label: "Ocean", src: ocean },
  { id: "ember", label: "Ember", src: ember },
  { id: "mint", label: "Mint", src: mint },
  { id: "aurora", label: "Aurora", src: aurora },
] as const;

/** The pictures are INLINED (`?inline`, data: URLs) rather than emitted as files, because a file is
 *  something the page would have to fetch to hand main its bytes — and the renderer's CSP allows no
 *  fetch outside 127.0.0.1, so in the built app, which loads from file://, the pick silently did
 *  nothing (app-icon-live.mjs caught it). */
export function dataUrlBytes(url: string): Uint8Array {
  const b64 = url.slice(url.indexOf(",") + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const bridge = () => window.realm?.appIcon;
/** Only where there is a Dock to put the icon on (platform.ts). */
export const canChooseAppIcon = (): boolean => capabilities().dockIcons && typeof bridge()?.set === "function";

/** The icon the Dock is wearing, and the way to change it. A pick shows at once and goes back if main
 *  refuses it. */
export function useAppIcon() {
  const [chosen, setChosen] = useState<string>("default");
  useEffect(() => {
    let live = true;
    void bridge()?.get().then((id) => { if (live) setChosen(id); });
    return () => { live = false; };
  }, []);

  const choose = async (id: string, src: string) => {
    const was = chosen;
    setChosen(id);
    try {
      if (!(await bridge()?.set(id, dataUrlBytes(src)))) setChosen(was);
    } catch {
      setChosen(was);
    }
  };

  return { icon: APP_ICONS.find((i) => i.id === chosen) ?? APP_ICONS[0], choose };
}

/**
 * Settings ▸ Appearance ▸ App icon. A tile per icon; picking one puts it on the Dock at once and keeps it for
 * the next launch. The picture main is handed is the one the tile draws, so what you click is
 * exactly what the Dock shows.
 */
export function AppIconPicker({ icon: chosen, choose }: ReturnType<typeof useAppIcon>) {
  return (
    <fieldset className="app-icon-grid" aria-label="App icon">
      {APP_ICONS.map((icon) => (
        <label key={icon.id} className="app-icon-opt" data-selected={chosen.id === icon.id || undefined}>
          <input type="radio" name="settings-app-icon" value={icon.id} checked={chosen.id === icon.id}
            onChange={() => void choose(icon.id, icon.src)} />
          <img src={icon.src} alt="" width={56} height={56} draggable={false} />
          <span className="app-icon-name">{icon.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

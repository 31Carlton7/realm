/** What crosses between the opening's two pages and main (main/first-launch.ts, the preload's `opening`). */

/** The theme's colours, 0..1, as `readPalette` reads them, and the face. */
export type OpeningPalette = { ground: [number, number, number]; ink: [number, number, number]; accent: [number, number, number]; dark: boolean };

/** How the layer is played: the theme to draw its grain in, the cues' volume (0 when sound is off), and
 *  Realm's own Reduce Motion, which the layer's page cannot read for itself. */
export type OpeningSound = { theme: string; mode: "dark" | "light"; volume: number; reduced: boolean };

export type OpeningRect = { x: number; y: number; w: number; h: number };

export type OpeningBridge = {
  mode?: "first" | "inside";
  drawn(palette: OpeningPalette, sound: OpeningSound): void;
  onHanded(cb: (h: { skipped: boolean }) => void): () => void;
  shown(): void;
  done(): void;
  onReplay(cb: () => void): () => void;
  onReady(cb: (r: { rect: OpeningRect; palette: OpeningPalette }) => void): () => void;
  onRelease(cb: (r: { skipped: boolean }) => void): () => void;
  handover(): void;
  skip(): void;
  finished(): void;
};

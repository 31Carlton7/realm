/** A capture shot at 2x (`src`) and scaled to 1x (`src1x`); `w` and `h` are points, its size in the app. */
export type Picture = { src: string; src1x: string; w: number; h: number }

export const srcSet = (p: Picture) => `${p.src1x} ${p.w}w, ${p.src} ${p.w * 2}w`

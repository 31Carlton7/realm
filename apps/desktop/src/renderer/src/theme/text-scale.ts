/**
 * Scale type where the face is chosen. A token computed on :root would pick up the window's UI
 * scale before a code surface could supply its own scale.
 */
export const UI_TEXT_SCALE = "--ui-text-scale";
export const CODE_TEXT_SCALE = "--code-text-scale";

const SETS_CODE_FACE = /(?:^|;|\s)font(?:-family)?\s*:[^;]*var\(--font-mono\)/;
const SETS_UI_FACE = /(?:^|;|\s)font(?:-family)?\s*:[^;]*var\(--font-(?:ui|content)\)/;
const SIZE = /var\(--t-(?:micro|meta|small|body|read|title-s|title|display)\)/g;
const LINE = /var\(--t-(?:micro|meta|small|body|read|title-s|title|display)-line\)/g;

const scaleLength = (token: string): string => `calc(${token} * var(--text-scale, 1))`;
const scaleSize = (token: string): string => `max(var(--t-micro), ${scaleLength(token)})`;

function scaleBody(body: string): string {
  const scaled = body.replace(/(^|;)(?:\s|\/\*\d+\*\/)*font(?:-size)?\s*:[^;]*/g, (decl) =>
    decl.replace(SIZE, scaleSize).replace(LINE, scaleLength));
  const leading = scaled.replace(/(^|;)(?:\s|\/\*\d+\*\/)*line-height\s*:[^;]*/g, (decl) => decl.replace(LINE, scaleLength));
  const scale = SETS_CODE_FACE.test(body) ? CODE_TEXT_SCALE : SETS_UI_FACE.test(body) ? UI_TEXT_SCALE : null;
  return scale ? ` --text-scale: var(${scale}, 1);${leading}` : leading;
}

export function scaleTextSizes(css: string): string {
  const comments: string[] = [];
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => `/*${comments.push(comment) - 1}*/`);
  const scaled = bare.replace(/\{([^{}]*)\}/g, (_rule, body: string) => `{${scaleBody(body)}}`);
  return scaled.replace(/\/\*(\d+)\*\//g, (_comment, index: string) => comments[Number(index)]!);
}

// Run after split-styles.mjs on branches that still use literal desktop typography.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const sizes = {
  8: "micro", 9: "micro", 10: "micro", 11: "micro",
  12: "meta", 12.5: "small", 13: "small", 14: "body", 15: "read",
  18: "title-s", 20: "title", 22: "title", 24: "title",
  28: "display", 30: "display", 34: "display",
};

const relativeSizes = new Map([
  ["1.55em", "title"], ["1.3em", "title-s"], ["1.12em", "read"],
  ["0.9em", "small"], [".92em", "small"],
]);

const weights = {
  "--fw-body": "regular", "--fw-medium": "medium", "--fw-label": "medium",
  "--fw-title": "semibold", "--fw-strong": "semibold", "--font-weight-medium": "medium",
};

const leadingByLength = {
  "12px": "micro", "14px": "micro", "16px": "meta", "17px": "small", "18px": "small",
  "20px": "body", "22px": "read", "24px": "read", "26px": "title", "28px": "title", "30px": "title",
};

const declarations = /(^|;)(\s*(?:\/\*\d+\*\/\s*)*)(font-size|font-weight|line-height|letter-spacing|font):(\s*)([^;]+?)(?=\s*(?:;|$))/g;
const shorthand = /^(?:(var\(--[\w-]+\)|\d+)\s+)?([\d.]+)px(?:\/[\d.]+(?:px)?)?(\s+var\(--font-[\w-]+\))$/;
const superscript = new Set([".md-cite", ".md a[data-footnote-ref]"]);
const fontSize = (rung) => `var(--t-${rung})`;
const lineHeight = (rung) => `var(--t-${rung}-line)`;
const fontWeight = (weight) => `var(--t-weight-${weight})`;
const tracking = (role) => `var(--t-tracking-${role})`;

function sizeRung(value, selector) {
  if (value.endsWith("px") && sizes[Number(value.slice(0, -2))]) {
    if (selector === ".documents-rich-surface" && value === "14px") return "read";
    if (selector === ".menu [role=\"menuitem\"], .menu [role=\"menuitemcheckbox\"]" && value === "13px") return "body";
    return sizes[Number(value.slice(0, -2))];
  }
  return relativeSizes.get(value);
}

function migrateLeading(value, rung, selector) {
  if (value === "0" || value === "1" || !/^(?:[\d.]|calc\([\d.])/.test(value)) return value;
  if (selector === ".md h1, .md h2, .md h3, .md h4") return "normal";
  const line = lineHeight(rung ?? leadingByLength[value] ?? "read");
  if (value.includes("--lh-shift")) return `calc(${line} + 1em * var(--lh-shift))`;
  return line;
}

function migrateRule(selector, body) {
  const compact = selector.replace(/\/\*\d+\*\//g, "").replace(/\s+/g, " ").trim();
  if (compact === "@font-face") {
    return body.replace("font-weight: var(--fw-medium)", "font-weight: 500");
  }
  const props = new Map([...body.matchAll(declarations)].map(([, , , property, , value]) => [property, value]));
  const size = props.get("font-size");
  const rung = size && sizeRung(size, compact);
  return body.replace(declarations, (match, boundary, indent, property, space, value) => {
    let migrated = value;
    switch (property) {
      case "font-size":
        if (value === "9px" && superscript.has(compact)) migrated = "0.6em";
        else if (value === "clamp(20px, 4.7cqi, 30px)" && compact === ".hero-greeting") migrated = fontSize("display");
        else if (rung) {
          migrated = fontSize(rung);
          if (!props.has("line-height") && /^(?:title|display)/.test(rung)) migrated += `; line-height: ${lineHeight(rung)}`;
          if (!props.has("letter-spacing") && /^(?:title|display)/.test(rung)) migrated += `; letter-spacing: ${tracking("title")}`;
        }
        break;
      case "font":
        migrated = value.replace(shorthand, (_font, weight, px, face) => {
          const step = sizes[Number(px)];
          if (!step) throw new Error(`No type rung for ${compact}: ${px}px`);
          const role = weights[weight?.slice(4, -1)] ?? (weight === "500" || (step === "micro" && face.includes("--font-ui")) ? "medium" : "regular");
          return `${fontWeight(role)} ${fontSize(step)}/${lineHeight(step)}${face}`;
        });
        break;
      case "font-weight": {
        const role = weights[value.slice(4, -1)] ?? { 400: "regular", normal: "regular" }[value];
        if (role) migrated = fontWeight(role);
        break;
      }
      case "line-height":
        migrated = compact === ".hero-greeting" ? lineHeight("display") : migrateLeading(value, rung, compact);
        break;
      case "letter-spacing":
        if (/^-?[\d.]/.test(value)) {
          const role = value.startsWith("-") && (compact === ".t-title" || /^(?:title|display)/.test(rung ?? ""))
            ? "title"
            : (Number.parseFloat(value) > 0 && !body.includes("--font-mono") ? "micro" : "body");
          migrated = tracking(role);
        }
        break;
    }
    return boundary + indent + property + ":" + space + migrated;
  });
}

const directory = new URL("../src/renderer/src/styles/", import.meta.url);
for (const file of readdirSync(directory).filter((name) => name.endsWith(".css"))) {
  const url = new URL(file, directory);
  const css = readFileSync(url, "utf8");
  const comments = [];
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => `/*${comments.push(comment) - 1}*/`);
  const migrated = bare
    .replace(/([^{}]+)\{([^{}]*)\}/g, (_rule, selector, body) => `${selector}{${migrateRule(selector, body)}}`)
    .replace(/\/\*(\d+)\*\//g, (_comment, index) => comments[Number(index)]);
  if (migrated !== css) writeFileSync(url, migrated);
}

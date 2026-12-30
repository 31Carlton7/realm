/**
 * Writes the Realm Web kit's library.json and one body per variant (apps/server/libraries/web/c/).
 * styles.css and tokens.json are written by hand; this file holds the components and their axes.
 *
 *   node apps/server/scripts/web-kit.mjs                  rewrite library.json and the bodies
 *   node apps/server/scripts/web-kit.mjs <lucide icons>   first copy the kit's icons from a lucide-static icons folder
 *
 * A body never puts a heading, paragraph or table element around a slot: the HTML parser moves out
 * what such an element cannot hold (an h2 inside an h1, a div inside a p, a row outside a table), so a
 * card's own markup would leave the component. Slots sit in divs and spans.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const KIT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "libraries", "web");
const ID = "web";

export const ICONS = [
  "check", "x", "plus", "minus", "chevron-down", "chevron-up", "chevron-left", "chevron-right", "chevrons-up-down",
  "arrow-left", "arrow-right", "arrow-up-right", "arrow-down-right", "arrow-up", "arrow-down", "search", "settings",
  "user", "users", "house", "layout-dashboard", "inbox", "mail", "bell", "calendar", "clock", "file", "file-text",
  "folder", "image", "credit-card", "shopping-cart", "package", "chart-column", "chart-line", "trending-up",
  "trending-down", "activity", "circle-alert", "circle-check", "info", "triangle-alert", "circle-x", "circle-help",
  "ellipsis", "ellipsis-vertical", "menu", "pencil", "trash-2", "copy", "download", "upload", "share", "link",
  "external-link", "eye", "eye-off", "lock", "log-out", "log-in", "filter", "sliders-horizontal", "refresh-cw", "star",
  "heart", "bookmark", "message-square", "send", "phone", "map-pin", "globe", "sun", "moon", "zap", "shield",
  "key-round", "building-2", "briefcase", "tag", "loader-circle", "grip-vertical", "panel-left", "command", "sparkles",
  "circle-user", "wallet", "receipt",
];

const iconFile = (name) => path.join(KIT, "c", `icon-${name}.html`);

if (process.argv[2]) {
  for (const name of ICONS) {
    const svg = fs.readFileSync(path.join(process.argv[2], `${name}.svg`), "utf8");
    const inner = svg.slice(svg.indexOf(">", svg.indexOf("<svg")) + 1, svg.lastIndexOf("</svg>")).replace(/\s*\n\s*/g, "").trim();
    fs.mkdirSync(path.dirname(iconFile(name)), { recursive: true });
    fs.writeFileSync(iconFile(name), `<svg class="rw-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>\n`);
  }
  const chevron = fs.readFileSync(iconFile("chevron-right"), "utf8").replace(' class="rw-icon"', "").replace(' aria-hidden="true"', "").replace("currentColor", "#000");
  fs.writeFileSync(path.join(KIT, "assets", "chevron-right.svg"), chevron);
}

/** An icon's markup, as the Icon component draws it. */
const icon = (name) => fs.readFileSync(iconFile(name), "utf8").trim();
const kebab = (s) => s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
const size = (s) => ({ Small: " rw-sm", Medium: "", Large: " rw-lg" })[s];
const slot = (name, fallback = "") => `<slot${name ? ` name="${name}"` : ""}>${fallback}</slot>`;
const avatarPicture = `<img src="assets/avatar.svg" alt="">`;

const btn = (style, sz, label, extra = "") =>
  `<button type="button" class="rw-btn rw-${style.toLowerCase()}${size(sz)}"${extra}>${label}</button>`;

const tabs = (names, group) =>
  names.map((n, i) => `<label><input type="radio" name="${group}"${i === 0 ? " checked" : ""}><span>${n}</span></label>`).join("");

const row = (cells, variant = "") =>
  `<div data-rc="web/TableRow"${variant ? ` data-variant="${variant}"` : ""}>${cells.map((c) => `<div>${c}</div>`).join("")}</div>`;

const STATUS = { Paid: "success", Pending: "warning", Failed: "destructive" };
const badge = (text) => `<div data-rc="web/Badge" data-variant="Style=${STATUS[text] ? STATUS[text][0].toUpperCase() + STATUS[text].slice(1) : "Secondary"}">${text}</div>`;

const field = (cls, lead, control, trail) =>
  `<div class="rw-field${cls}${lead ? " rw-has-lead" : ""}${trail ? " rw-has-trail" : ""}">${lead ? `<span class="rw-lead">${lead}</span>` : ""}${control}${trail ? `<span class="rw-trail">${trail}</span>` : ""}</div>`;
const stateClass = (s) => ({ Focus: " rw-focus", Invalid: " rw-invalid" })[s] ?? "";
const disabled = (s) => (s === "Disabled" ? " disabled" : "");

const layer = (placement, cls, inner) =>
  `<div class="rw-layer${placement === "Inline" ? " rw-layer-inline" : ""}${cls}"><div class="rw-scrim"></div>${inner}</div>`;
const close = `<button type="button" class="rw-icon-btn rw-ghost rw-sm rw-close" aria-label="Close">${icon("x")}</button>`;
const dialogFoot = slot("footer", btn("Outline", "Medium", "Cancel") + btn("Primary", "Medium", "Save changes"));

/** name, axes (first value is the default), body for one combination. */
const COMPONENTS = [
  // ── Buttons and inputs
  ["Button", { Style: ["Primary", "Secondary", "Outline", "Ghost", "Destructive", "Link"], Size: ["Medium", "Small", "Large"], State: ["Default", "Loading", "Disabled"] },
    (p) => {
      const busy = p.State === "Loading";
      const extra = (busy ? ' aria-busy="true" disabled' : "") + disabled(p.State);
      return btn(p.Style, p.Size, (busy ? '<span class="rw-spinner" aria-hidden="true"></span>' : slot("icon")) + slot("label", "Button"), extra);
    }],
  ["IconButton", { Style: ["Ghost", "Outline", "Secondary", "Primary"], Size: ["Medium", "Small", "Large"], State: ["Default", "Disabled"] },
    (p) => `<button type="button" class="rw-icon-btn rw-${p.Style.toLowerCase()}${size(p.Size)}"${disabled(p.State)}>${slot("", icon("ellipsis"))}<span class="rw-sr">${slot("label", "More")}</span></button>`],
  ["Input", { State: ["Default", "Focus", "Invalid", "Disabled"], Size: ["Medium", "Small", "Large"] },
    (p) => field(stateClass(p.State) + size(p.Size), "", slot("", `<input type="text" placeholder="you@example.com"${disabled(p.State)}>`), "")],
  ["Textarea", { State: ["Default", "Focus", "Invalid", "Disabled"] },
    (p) => field(stateClass(p.State), "", slot("", `<textarea rows="3" placeholder="Tell us a little about your team"${disabled(p.State)}></textarea>`), "")],
  ["Select", { State: ["Default", "Focus", "Invalid", "Disabled"], Size: ["Medium", "Small", "Large"] },
    (p) => field(stateClass(p.State) + size(p.Size), "", slot("", `<select${disabled(p.State)}><option>Pacific Time (PT)</option><option>Eastern Time (ET)</option><option>Central European Time (CET)</option></select>`), icon("chevrons-up-down"))],
  ["SearchInput", { State: ["Default", "Focus", "Disabled"], Size: ["Medium", "Small", "Large"] },
    (p) => field(stateClass(p.State) + size(p.Size), icon("search"), slot("", `<input type="search" placeholder="Search"${disabled(p.State)}>`), slot("shortcut", '<span class="rw-kbd">⌘K</span>'))],
  ["DateField", { State: ["Default", "Focus", "Invalid", "Disabled"] },
    (p) => field(stateClass(p.State), "", slot("", `<input type="date" value="2027-03-14"${disabled(p.State)}>`), icon("calendar"))],
  ["Label", { Required: ["No", "Yes"] },
    (p) => `<label class="rw-label"><span class="rw-label-text">${slot("text", "Email")}${p.Required === "Yes" ? '<span class="rw-required" aria-hidden="true">*</span>' : ""}</span>${slot("")}</label>`],
  ["FieldError", {},
    () => `<div class="rw-field-error" role="alert">${icon("circle-alert")}<span>${slot("", "Enter a valid email address.")}</span></div>`],

  // ── Choices
  ["Checkbox", { State: ["Unchecked", "Checked", "Indeterminate", "Disabled"] },
    (p) => `<label class="rw-choice"><input type="checkbox"${p.State === "Checked" ? " checked" : ""}${p.State === "Indeterminate" ? ' class="rw-mixed" aria-checked="mixed"' : ""}${disabled(p.State)}><span class="rw-box">${icon("check")}<span class="rw-dash"></span></span><span>${slot("label", "Accept terms and conditions")}</span></label>`],
  ["Radio", { State: ["Unchecked", "Checked", "Disabled"] },
    (p) => `<label class="rw-choice"><input type="radio" name="rw-radio"${p.State === "Checked" ? " checked" : ""}${disabled(p.State)}><span class="rw-dot"></span><span>${slot("label", "Monthly billing")}</span></label>`],
  ["Switch", { State: ["Off", "On", "Disabled"] },
    (p) => `<label class="rw-choice"><input type="checkbox" role="switch"${p.State === "On" ? " checked" : ""}${disabled(p.State)}><span class="rw-track"></span><span>${slot("label", "Email notifications")}</span></label>`],
  ["Slider", { Value: ["50", "0", "25", "75", "100"], State: ["Default", "Disabled"] },
    (p) => `<div class="rw-slider">${slot("", `<input type="range" min="0" max="100" value="${p.Value}" aria-label="Volume"${disabled(p.State)}>`)}</div>`],
  ["Tabs", { Style: ["Line", "Pill"] },
    (p) => `<div class="rw-tabs rw-tabs-${p.Style === "Line" ? "line" : "pill"}" role="tablist">${slot("", tabs(["Overview", "Analytics", "Reports", "Notifications"], "rw-tabs"))}</div>`],
  ["Segmented", { Size: ["Medium", "Small"] },
    (p) => `<div class="rw-segmented${size(p.Size)}" role="radiogroup">${slot("", tabs(["Day", "Week", "Month"], "rw-segmented"))}</div>`],

  // ── Containers and tables
  ["Card", { Style: ["Default", "Muted"] },
    (p) => `<div class="rw-card${p.Style === "Muted" ? " rw-card-muted" : ""}"><div class="rw-card-head"><div class="rw-card-title">${slot("title", "Create project")}</div><div class="rw-card-desc">${slot("description", "Deploy your new project in one click.")}</div></div><div class="rw-card-body">${slot("")}</div><div class="rw-card-foot">${slot("footer")}</div></div>`],
  ["StatCard", { Trend: ["Up", "Down", "Flat"] },
    (p) => {
      const t = { Up: ["trending-up", "+20.1%"], Down: ["trending-down", "−4.3%"], Flat: ["minus", "0.0%"] }[p.Trend];
      return `<div class="rw-card rw-stat rw-${p.Trend.toLowerCase()}"><div class="rw-stat-label"><span>${slot("label", "Total revenue")}</span>${slot("icon", icon("wallet"))}</div><div class="rw-stat-value">${slot("value", "$45,231.89")}</div><div class="rw-stat-change"><span class="rw-trend">${icon(t[0])}${slot("change", t[1])}</span><span>${slot("period", "from last month")}</span></div></div>`;
    }],
  ["Table", { Columns: ["4", "2", "3", "5", "6"], Density: ["Default", "Compact"] },
    (p) => {
      const n = Number(p.Columns);
      const heads = ["Invoice", "Customer", "Status", "Amount", "Date", "Method"].slice(0, n);
      const data = [
        ["INV-1042", "Northwind Ltd.", "Paid", "$1,250.00", "Mar 2", "Card"],
        ["INV-1041", "Lumen Studio", "Pending", "$640.00", "Mar 1", "Transfer"],
        ["INV-1040", "Fieldstone Co.", "Paid", "$3,980.00", "Feb 27", "Card"],
        ["INV-1039", "Orbit Labs", "Failed", "$215.50", "Feb 25", "Card"],
      ].map((r) => r.slice(0, n).map((c) => (STATUS[c] ? badge(c) : c)));
      return `<div class="rw-table rw-cols-${n}${p.Density === "Compact" ? " rw-compact" : ""}" role="table"><div class="rw-rows" role="rowgroup">${slot("head", row(heads, "Kind=Header"))}</div><div class="rw-rows" role="rowgroup">${slot("", data.map((r) => row(r)).join(""))}</div></div>`;
    }],
  ["TableRow", { Kind: ["Body", "Header"], State: ["Default", "Selected"] },
    (p) => `<div class="rw-tr rw-tr-${p.Kind === "Header" ? "head" : "body"}${p.State === "Selected" ? " rw-tr-selected" : ""}" role="row"${p.State === "Selected" ? ' aria-selected="true"' : ""}>${slot("", "<div>Cell</div><div>Cell</div><div>Cell</div><div>Cell</div>")}</div>`],
  ["Pagination", { Page: ["Middle", "First", "Last"] },
    (p) => {
      const pages = { First: ["1", "2", "3", "…", "10"], Middle: ["1", "…", "4", "5", "6", "…", "10"], Last: ["1", "…", "8", "9", "10"] }[p.Page];
      const current = { First: "1", Middle: "5", Last: "10" }[p.Page];
      const items = pages.map((n) => (n === "…" ? `<span class="rw-ellipsis">${icon("ellipsis")}</span>` : `<button type="button" class="rw-btn rw-ghost rw-page"${n === current ? ' aria-current="page"' : ""}>${n}</button>`)).join("");
      return `<nav class="rw-pagination" aria-label="Pagination">${slot("", `<button type="button" class="rw-btn rw-ghost"${p.Page === "First" ? " disabled" : ""}>${icon("chevron-left")}Previous</button>${items}<button type="button" class="rw-btn rw-ghost"${p.Page === "Last" ? " disabled" : ""}>Next${icon("chevron-right")}</button>`)}</nav>`;
    }],
  ["Badge", { Style: ["Default", "Secondary", "Outline", "Success", "Warning", "Destructive"] },
    (p) => `<span class="rw-badge rw-badge-${p.Style.toLowerCase()}">${slot("icon")}${slot("", "Badge")}</span>`],
  ["Avatar", { Kind: ["Initials", "Picture"], Size: ["Medium", "Small", "Large"] },
    (p) => `<span class="rw-avatar${size(p.Size)}">${slot("", p.Kind === "Picture" ? avatarPicture : "JL")}</span>`],
  ["AvatarStack", { Size: ["Medium", "Small"] },
    (p) => {
      const a = (kind, text) => `<div data-rc="web/Avatar" data-variant="Kind=${kind},Size=${p.Size}">${text}</div>`;
      return `<div class="rw-avatar-stack">${slot("", a("Picture", "") + a("Initials", "MK") + a("Initials", "RS"))}<span class="rw-avatar rw-avatar-more${size(p.Size)}">${slot("more", "+4")}</span></div>`;
    }],

  // ── Navigation
  ["Breadcrumb", {},
    () => `<nav aria-label="Breadcrumb"><ol class="rw-breadcrumb">${slot("", '<li><a href="#">Home</a></li><li><a href="#">Projects</a></li><li><span aria-current="page">Atlas</span></li>')}</ol></nav>`],
  ["NavBar", { Size: ["Desktop", "Mobile"] },
    (p) => {
      const mobile = p.Size === "Mobile";
      const menu = mobile ? `<button type="button" class="rw-icon-btn rw-ghost" aria-label="Menu">${icon("menu")}</button>` : "";
      const actions = mobile
        ? `<div data-rc="web/Avatar" data-variant="Size=Small">JL</div>`
        : `<button type="button" class="rw-icon-btn rw-ghost" aria-label="Notifications">${icon("bell")}</button><div data-rc="web/Avatar" data-variant="Size=Small">JL</div>`;
      return `<header class="rw-nav${mobile ? " rw-nav-mobile" : ""}">${menu}<div class="rw-nav-brand">${slot("brand", `${icon("sparkles")}<span>Acme</span>`)}</div><nav class="rw-nav-links">${slot("", '<a href="#" aria-current="page">Dashboard</a><a href="#">Customers</a><a href="#">Products</a><a href="#">Settings</a>')}</nav><div class="rw-nav-actions">${slot("actions", actions)}</div></header>`;
    }],
  ["Sidebar", { State: ["Expanded", "Collapsed"] },
    (p) => {
      const item = (ic, label, variant = "", end = "") => `<div data-rc="web/SidebarItem"${variant ? ` data-variant="${variant}"` : ""}><span slot="icon">${icon(ic)}</span>${label}${end ? `<span slot="end">${end}</span>` : ""}</div>`;
      const items = item("layout-dashboard", "Dashboard", "State=Active") + item("inbox", "Inbox", "", "12") + item("users", "Customers") + item("package", "Products") + item("chart-column", "Reports");
      return `<aside class="rw-sidebar${p.State === "Collapsed" ? " rw-sidebar-collapsed" : ""}"><div class="rw-sidebar-head">${slot("header", `${icon("sparkles")}<span>Acme</span>`)}</div><nav class="rw-sidebar-items">${slot("", items)}</nav><div class="rw-sidebar-foot">${slot("footer", item("settings", "Settings"))}</div></aside>`;
    }],
  ["SidebarItem", { State: ["Default", "Active", "Disabled"] },
    (p) => `<a href="#" class="rw-sidebar-item"${p.State === "Active" ? ' aria-current="page"' : ""}${p.State === "Disabled" ? ' aria-disabled="true"' : ""}>${slot("icon", icon("house"))}<span class="rw-item-label">${slot("", "Home")}</span><span class="rw-item-end">${slot("end")}</span></a>`],

  // ── Above the page
  ["Dialog", { Size: ["Medium", "Small", "Large"], Placement: ["Page", "Inline"] },
    (p) => layer(p.Placement, "", `<div class="rw-dialog${size(p.Size)}" role="dialog" aria-modal="true"><div class="rw-dialog-head"><div class="rw-dialog-title">${slot("title", "Edit profile")}</div><div class="rw-dialog-desc">${slot("description", "Make changes to your profile here. Save when you are done.")}</div></div><div class="rw-dialog-body">${slot("")}</div><div class="rw-dialog-foot">${dialogFoot}</div>${close}</div>`)],
  ["Sheet", { Side: ["Right", "Left", "Bottom"], Placement: ["Page", "Inline"] },
    (p) => layer(p.Placement, ` rw-sheet-layer rw-${p.Side.toLowerCase()}`, `<div class="rw-sheet" role="dialog" aria-modal="true"><div class="rw-dialog-head"><div class="rw-dialog-title">${slot("title", "Filters")}</div><div class="rw-dialog-desc">${slot("description", "Narrow the list down to what you need.")}</div></div><div class="rw-dialog-body">${slot("")}</div><div class="rw-dialog-foot">${slot("footer", btn("Outline", "Medium", "Reset") + btn("Primary", "Medium", "Apply"))}</div>${close}</div>`)],
  ["Menu", {},
    () => {
      const item = (ic, label, shortcut, variant = "") => `<div data-rc="web/MenuItem"${variant ? ` data-variant="${variant}"` : ""}><span slot="icon">${icon(ic)}</span>${label}${shortcut ? `<span slot="shortcut">${shortcut}</span>` : ""}</div>`;
      return `<div class="rw-menu" role="menu"><div class="rw-menu-label">${slot("label", "My account")}</div>${slot("", item("user", "Profile", "⇧⌘P", "State=Highlighted") + item("credit-card", "Billing", "⌘B") + item("settings", "Settings", "⌘,") + '<div data-rc="web/Separator"></div>' + item("log-out", "Log out", "", "State=Destructive"))}</div>`;
    }],
  ["MenuItem", { State: ["Default", "Highlighted", "Disabled", "Destructive"] },
    (p) => `<div class="rw-menu-item${p.State === "Highlighted" ? " rw-highlighted" : ""}${p.State === "Destructive" ? " rw-danger" : ""}" role="menuitem"${p.State === "Disabled" ? ' aria-disabled="true"' : ""}>${slot("icon")}<span>${slot("", "Menu item")}</span><span class="rw-shortcut">${slot("shortcut")}</span></div>`],
  ["Tooltip", { Side: ["Top", "Bottom", "Left", "Right"] },
    (p) => `<div class="rw-tooltip rw-tip-${p.Side.toLowerCase()}" role="tooltip">${slot("", "Add to library")}</div>`],
  ["Toast", { Style: ["Default", "Success", "Destructive"], Placement: ["Page", "Inline"] },
    (p) => {
      const t = { Default: ["info", "Event created", "Friday, March 14 at 5:57 PM"], Success: ["circle-check", "Changes saved", "Your profile is up to date."], Destructive: ["circle-x", "Upload failed", "The file is larger than 10 MB."] }[p.Style];
      return `<div class="${p.Placement === "Inline" ? "rw-toast-inline" : "rw-toast-layer"}"><div class="rw-toast rw-toast-${p.Style.toLowerCase()}" role="status">${icon(t[0])}<div class="rw-toast-text"><div class="rw-toast-title">${slot("title", t[1])}</div><div class="rw-toast-desc">${slot("description", t[2])}</div></div>${slot("action", btn("Outline", "Small", "Undo"))}</div></div>`;
    }],

  // ── The rest
  ["Alert", { Style: ["Default", "Info", "Success", "Warning", "Destructive"] },
    (p) => {
      const t = { Default: ["info", "Heads up", "You can add components to your app with the kit."], Info: ["info", "New version", "Version 2.4 is out with faster exports."], Success: ["circle-check", "Payment received", "We sent a receipt to your inbox."], Warning: ["triangle-alert", "Plan limit", "You have used 90% of this month's builds."], Destructive: ["circle-alert", "Error", "Your session has expired. Sign in again."] }[p.Style];
      return `<div class="rw-alert rw-alert-${p.Style.toLowerCase()}" role="alert">${slot("icon", icon(t[0]))}<div class="rw-alert-text"><div class="rw-alert-title">${slot("title", t[1])}</div><div class="rw-alert-desc">${slot("", t[2])}</div></div></div>`;
    }],
  ["Progress", { Value: ["60", "0", "25", "50", "75", "100"] },
    (p) => `<div class="rw-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p.Value}"><div class="rw-progress-bar" style="width: ${p.Value}%"></div></div>`],
  ["Skeleton", { Shape: ["Text", "Circle", "Block", "Card"] },
    (p) => ({
      Text: '<div class="rw-skeleton"><span class="rw-bone rw-bone-line"></span><span class="rw-bone rw-bone-line"></span><span class="rw-bone rw-bone-line"></span></div>',
      Circle: '<span class="rw-bone rw-bone-circle"></span>',
      Block: '<span class="rw-bone rw-bone-block"></span>',
      Card: '<div class="rw-skeleton rw-skeleton-card"><span class="rw-bone rw-bone-circle"></span><div class="rw-skeleton"><span class="rw-bone rw-bone-line"></span><span class="rw-bone rw-bone-line"></span></div></div>',
    })[p.Shape]],
  ["EmptyState", { Style: ["Dashed", "Plain"] },
    (p) => `<div class="rw-empty${p.Style === "Plain" ? " rw-empty-plain" : ""}"><div class="rw-empty-icon">${slot("icon", icon("inbox"))}</div><div class="rw-empty-title">${slot("title", "No invoices yet")}</div><div class="rw-empty-desc">${slot("", "Invoices you send will show up here. Create one to get started.")}</div><div class="rw-empty-action">${slot("action", btn("Primary", "Medium", `${icon("plus")}New invoice`))}</div></div>`],
  ["Separator", { Orientation: ["Horizontal", "Vertical"], Kind: ["Plain", "Label"] },
    (p) => (p.Kind === "Label"
      ? `<div class="rw-separator-label" role="separator">${slot("", "or continue with")}</div>`
      : `<div class="rw-separator${p.Orientation === "Vertical" ? " rw-separator-v" : ""}" role="separator" aria-orientation="${p.Orientation.toLowerCase()}"></div>`)],
  ["Icon", { Name: ICONS }, (p) => icon(p.Name)],
];

function combinations(axes) {
  let out = [{}];
  for (const [axis, values] of Object.entries(axes)) out = out.flatMap((c) => values.map((v) => ({ ...c, [axis]: v })));
  return out;
}

const components = [];
const written = new Set();
for (const [name, axes, body] of COMPONENTS) {
  const variants = [];
  for (const props of combinations(axes)) {
    const file = name === "Icon"
      ? `c/icon-${props.Name}.html`
      : `c/${[kebab(name), ...Object.values(props).map((v) => kebab(v))].join("-")}.html`;
    if (name !== "Icon") fs.writeFileSync(path.join(KIT, file), `${body(props)}\n`);
    written.add(file);
    variants.push({ props, file });
  }
  components.push({ name, properties: axes, variants });
}

for (const file of fs.readdirSync(path.join(KIT, "c"))) {
  if (!written.has(`c/${file}`)) fs.rmSync(path.join(KIT, "c", file));
}

fs.writeFileSync(path.join(KIT, "library.json"), `${JSON.stringify({
  id: ID,
  name: "Realm Web",
  source: { kind: "realm", version: "1" },
  license: { id: "MIT", scope: "board" },
  styles: "styles.css",
  components,
}, null, 2)}\n`);
console.log(`${components.length} components, ${written.size} bodies`);

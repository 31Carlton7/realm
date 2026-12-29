import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { QUICK_CHAT_SURFACE, QuickChatPanelApp } from "./QuickChatPanelApp";
import "@xterm/xterm/css/xterm.css";
// BUI foundation first (Tailwind layers + tokens); styles/index.css is unlayered and wins conflicts.
import "./theme/tokens/index.css";
import "./styles/index.css";
import { enableSquircles } from "./theme/squircle";
import { preloadRichLibs } from "./panes/session/rich/rich-libs";
import { preloadLazyComponents } from "./lazy-component";
import { applyPlatform } from "./platform";
import { loadFileManagerIcon } from "./components/FileManagerMark";
import { takeScrollAfterReload } from "./panes/scroll-memory";
import { installAppDriveLease } from "./app-drive-lease";
import { keepFocusFromViews } from "./panes/app-view/agent-view-focus";
// Before anything can be sent: what this window sends while an agent drives it is the agent's.
installAppDriveLease();
// Before any view loads: a view that takes focus by itself gives it straight back.
if (window.realm?.agentViews) keepFocusFromViews(window, window.realm.agentViews);
// Before the first render: the head row's room for the window controls, and how chords are printed.
applyPlatform();
loadFileManagerIcon();
// A window unloaded while nobody looked at it kept each reader's place for this load.
takeScrollAfterReload(sessionStorage);
// Fire and forget: the cards render on their circular-corner fallback until the painter is ready,
// and stay there if it never loads. Nothing waits on a corner shape.
void enableSquircles();
// The quick chat panel's window loads this same bundle and draws the Quick Chat alone.
const Root = window.realm?.surface === QUICK_CHAT_SURFACE ? QuickChatPanelApp : App;
createRoot(document.getElementById("root")!).render(<React.StrictMode><Root /></React.StrictMode>);
// KaTeX, highlight.js, Settings, code review and the rest are not in the boot chunk; they arrive
// once the window is idle, so opening one rarely waits.
preloadRichLibs();
preloadLazyComponents();

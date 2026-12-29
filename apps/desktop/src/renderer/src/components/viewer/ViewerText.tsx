import { Suspense, lazy, useEffect, useState, type ReactNode } from "react";
import { documentKindFor } from "@realm/contracts";
import { ViewerMarkdown } from "./ViewerMarkdown";

/* The documents pane's own code editor, read-only, and split out the way the pane splits it: a look at
   a picture must never pay for CodeMirror. */
const CodeEditor = lazy(() => import("../../panes/documents/CodeEditor").then((m) => ({ default: m.CodeEditor })));

/** How the viewer draws a file as text: Markdown rendered, anything else as highlighted source. */
export type TextView = "markdown" | "code";

/**
 * Which files the viewer reads as text rather than asking macOS for a picture of the page.
 *
 * The documents pane's answer, so a file looks the same in the viewer as in the pane it opens into:
 * Markdown is the rich view, source is the code editor, and LaTeX and a CSV are their source — the
 * picture QuickLook makes of any of them is black type on a grey page, in both faces, at a size
 * nobody reads code at. A name with no extension (`Makefile`, `LICENSE`) or a bare dotfile is TRIED
 * as text: the read refuses a binary, and the picture is what such a file falls back to. Everything
 * else — a PDF, a Word file, a page of HTML whose point is how it renders — keeps the picture.
 */
export function textViewFor(path: string): TextView | "try" | null {
  const kind = documentKindFor(path);
  if (kind === "doc" || kind === "slides") return "markdown";
  if (kind === "code" || kind === "latex" || kind === "sheet") return "code";
  if (kind !== "unsupported") return null;
  const name = path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot === -1 || dot === 0 ? "try" : null;
}

const NOOP = () => {};

/**
 * A text file on the viewer's stage. Markdown is read as a page (`ViewerMarkdown.tsx`); source is the
 * documents pane's code editor, highlighted with its line numbers, on a sheet of the app's surface so
 * it reads in the theme and the face the rest of the window is in, read-only.
 *
 * `fallback` is what the stage shows when the file is not text after all (a binary with no
 * extension, a file past the pane's ceiling) or when there is no bridge to read it through: the
 * picture macOS makes of it, as before.
 */
export function ViewerText({ path, view, version, spaceId = null, onWarn, onBackdrop, fallback }: {
  path: string;
  view: TextView | "try";
  version: number | null;
  spaceId?: string | null;
  onWarn?: (text: string) => void;
  onBackdrop: () => void;
  fallback: ReactNode;
}) {
  if (view === "markdown") return <ViewerMarkdown path={path} version={version} spaceId={spaceId} onWarn={onWarn} fallback={fallback} />;
  return <ViewerCode path={path} version={version} onBackdrop={onBackdrop} fallback={fallback} />;
}

function ViewerCode({ path, version, onBackdrop, fallback }: {
  path: string;
  version: number | null;
  onBackdrop: () => void;
  fallback: ReactNode;
}) {
  const [read, setRead] = useState<{ key: string; text: string | null } | null>(null);
  /* Keyed on the file alone: a new version is read again with the old one still up, and the editor
     takes the new text in place (CodeEditor's "disk moved under us"), so the scroll stays put. */
  const key = path;
  useEffect(() => {
    let live = true;
    const readText = window.realm?.files?.readText;
    if (!readText) { setRead({ key, text: null }); return; }
    void readText(path).catch(() => null).then((r) => { if (live) setRead({ key, text: r?.ok ? r.text : null }); });
    return () => { live = false; };
  }, [path, key, version]);
  if (!read || read.key !== key) return <div className="media-viewer-stage" onClick={onBackdrop} />;
  if (read.text === null) return <>{fallback}</>;
  return (
    <div className="media-viewer-stage media-viewer-text" onClick={(e) => { if (e.target === e.currentTarget) onBackdrop(); }}>
      <div className="media-viewer-doc" data-view="code">
        <Suspense fallback={null}>
          <CodeEditor key={key} path={path} text={read.text} onChange={NOOP} readOnly blinkCaret={false} />
        </Suspense>
      </div>
    </div>
  );
}

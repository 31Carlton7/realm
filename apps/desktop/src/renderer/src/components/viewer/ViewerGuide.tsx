import { useEffect, useState, type ReactNode } from "react";
import { rpc } from "../../rpc/client";

/** A page of HTML the viewer renders rather than photographs: a study guide is made to be worked. */
export function isGuidePath(path: string): boolean {
  return /\.html?$/i.test(path);
}

/**
 * A study guide on the viewer's stage, the whole width of it, as the documents pane frames one
 * (`PreviewFrame.tsx`): the server's preview listener serves it with the guide stylesheet and runtime,
 * so its quizzes, step-throughs and maths work here as they do there. The sandbox is the pane's.
 *
 * The server says whether it may frame the file (`documents.viewUrl`); when it may not, or there is no
 * server to ask, the stage shows `fallback`, macOS's picture of the page, as before.
 */
export function ViewerGuide({ path, version, fallback }: { path: string; version: number | null; fallback: ReactNode }) {
  const [answer, setAnswer] = useState<{ path: string; url: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    // Through a promise, so a renderer with no server (a test) lands on the fallback rather than throwing.
    Promise.resolve().then(() => rpc().call("documents.viewUrl", { path }))
      .then((r) => r.url, () => null)
      .then((url) => { if (live) setAnswer({ path, url }); });
    return () => { live = false; };
  }, [path]);
  if (!answer || answer.path !== path) return <div className="media-viewer-stage" />;
  if (answer.url === null) return <>{fallback}</>;
  const name = path.split("/").pop() ?? path;
  return (
    <div className="media-viewer-stage media-viewer-guide">
      <iframe className="documents-frame" title={name} src={`${answer.url}?v=${version ?? ""}`}
        sandbox="allow-scripts allow-forms allow-popups allow-modals" />
    </div>
  );
}

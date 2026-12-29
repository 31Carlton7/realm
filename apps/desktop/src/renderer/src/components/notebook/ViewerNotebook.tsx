import { useEffect, useState, type ReactNode } from "react";
import { Spinner } from "../Spinner";
import { ViewerText } from "../viewer/ViewerText";
import { NotebookView } from "./NotebookView";

/** How long a read may run before the stage says it is working: a quick one never flashes a loader. */
const LOADER_AFTER_MS = 200;

/**
 * A notebook on the viewer's stage, read as a page the whole stage scrolls, on the stage's own ground.
 *
 * Read through the bridge as the code view reads a file (`ViewerText.tsx`), at the notebook ceiling.
 * `fallback` is what the stage shows when there is nothing to read — no bridge, a file past 64 MB — the
 * picture macOS makes of it. A notebook that does not parse offers its source, which is the code view.
 */
export function ViewerNotebook({ path, version, onBackdrop, fallback }: {
  path: string;
  version: number | null;
  onBackdrop: () => void;
  fallback: ReactNode;
}) {
  // The file alone: a new version is read with the old page still up, so the scroll stays put.
  const key = path;
  const [read, setRead] = useState<{ key: string; text: string | null } | null>(null);
  const [slow, setSlow] = useState(false);
  const [source, setSource] = useState(false);
  useEffect(() => {
    let live = true;
    const readText = window.realm?.files?.readText;
    if (!readText) { setRead({ key, text: null }); return; }
    const t = setTimeout(() => { if (live) setSlow(true); }, LOADER_AFTER_MS);
    void readText(path).catch(() => null).then((r) => { if (live) setRead({ key, text: r?.ok ? r.text : null }); });
    return () => { live = false; clearTimeout(t); setSlow(false); };
  }, [path, key, version]);
  if (source) return <ViewerText path={path} view="code" version={version} onBackdrop={onBackdrop} fallback={fallback} />;
  if (!read || read.key !== key) {
    return <div className="media-viewer-stage" onClick={onBackdrop}>{slow && <Spinner size={24} />}</div>;
  }
  if (read.text === null) return <>{fallback}</>;
  return (
    <div className="media-viewer-stage nb-stage">
      <NotebookView text={read.text} path={path} onShowSource={() => setSource(true)} />
    </div>
  );
}

# Temporary: #1372 with the divider's drag writing --rim-end in the step that writes the panel's width (c).
d = "apps/desktop/src/renderer/src/components/"
def edit(f, pairs):
    s = open(d + f).read()
    for a, b in pairs:
        assert s.count(a) == 1, (f, a, s.count(a))
        s = s.replace(a, b)
    open(d + f, "w").write(s)
edit("PaneHost.tsx", [
("  const column = useRef<HTMLDivElement>(null);\n", "  const column = useRef<HTMLDivElement>(null);\n  const rimFollows = useRef<((panelWidth: number) => void) | null>(null);\n"),
("""    const measure = () => {
      const end = mainEl.getBoundingClientRect().right;
      const rights = boxes.map((b) => b.getBoundingClientRect().right);
      boxes.forEach((b, i) => b.style.setProperty("--rim-end", `${Math.max(0, rights[i]! - end)}px`));
    };
""", """    const written = boxes.map(() => -1);
    // What each box has past the panes besides the panel's column.
    const beyond = boxes.map(() => 0);
    const write = (i: number, end: number) => {
      if (Math.abs(end - written[i]!) < 0.5) return;
      written[i] = end;
      boxes[i]!.style.setProperty("--rim-end", `${end}px`);
      (window as any).__rimWrites = ((window as any).__rimWrites ?? 0) + 1;
    };
    const measure = () => {
      const end = mainEl.getBoundingClientRect().right;
      const rights = boxes.map((b) => b.getBoundingClientRect().right);
      const panelWidth = column.current?.getBoundingClientRect().width ?? 0;
      const n = (window as any).__rimWrites ?? 0;
      boxes.forEach((_, i) => {
        const past = Math.max(0, rights[i]! - end);
        beyond[i] = past - panelWidth;
        write(i, past);
      });
      (window as any).__rimCorrections = ((window as any).__rimCorrections ?? 0) + ((window as any).__rimWrites ?? 0) - n;
    };
    rimFollows.current = (panelWidth) => boxes.forEach((_, i) => write(i, Math.max(0, panelWidth + beyond[i]!)));
"""),
("return () => { ro.disconnect(); for", "return () => { ro.disconnect(); rimFollows.current = null; for"),
("column={column} onResize=", "column={column} onDrag={(px) => rimFollows.current?.(px)} onResize="),
])
edit("PanelEdge.tsx", [
("need, column, onResize }", "need, column, onDrag, onResize }"),
("  onResize: (share: number,", "  /** Each width the drag writes, in the same step. */\n  onDrag?: (px: number) => void;\n  onResize: (share: number,"),
("column.current.style.width = `${next}px`;\n", "column.current.style.width = `${next}px`;\n    onDrag?.(next);\n"),
])

import DOMPurify from "dompurify";
import { Fragment, useContext, useMemo, useState, type ReactNode } from "react";
import { moveFailedSentence, movedSentence, type AskAnswers, type AskCard, type DelegationGroup, type SessionStatus } from "@realm/contracts";
import { useApp } from "../../state/store";
import { OUTCOME_STATE, STATE_LABEL } from "../agents-tab/subagent-state";
import { delegatedChildIds } from "./DelegatedRuns";
import { LeadSessionContext } from "./DelegationLine";
import { memberTakeaway, withoutLabel } from "./delegation-takeaway";
import { Markdown } from "./Markdown";
import { askerLine } from "./QuestionCard";
import { ToolCard } from "./ToolCard";
import { formatDuration, isDelegationLine, isHarnessLaunch, type ToolBlock, type ToolNode } from "./tool-group";
import { failureReason, resultPatch, toolSummary, toolVerb } from "./tool-summary";
import { DRAW_LIMIT, splitExitCode, stripLineNumbers } from "./rich/tool-view";
import { fileDiffsFor, parseUnifiedDiff, type DiffLine } from "./rich/diff";
import { grammarForPath, highlightToHtml } from "./rich/highlight";
import { useRichLibs } from "./rich/rich-libs";
import { formatTokens } from "./SessionUsage";
import { creditOf, goalTurnLabel, type Block } from "./transcript-model";
import type { FileLinkContext } from "./file-links";
import type { TurnEdits } from "./turn-edits";
import { tildePath } from "../documents/home-model";
import { Fold } from "../../find/fold";

/**
 * Terminal view: the session's transcript drawn as a terminal agent's lines rather than as chat.
 *
 * It reads the same `Transcript` model Chat view does, through the same scroller, paging, landing,
 * scroll track and request cards (`Transcript` hosts it), so streaming, permissions and sub-agents
 * behave exactly as they do there. Only the drawing differs: one glyph column, then a line, then what
 * the call printed under a `⎿`, all in the code font.
 */

/** Output longer than CLIP_HEAD + CLIP_TAIL lines shows its first CLIP_HEAD and last CLIP_TAIL lines,
 *  with the rest behind "+N lines". The tail is kept because a test run, a build or `git` prints its
 *  verdict last. */
export const CLIP_HEAD = 3;
export const CLIP_TAIL = 2;
/** A diff shows this many changed rows before the rest goes behind "+N lines". */
export const DIFF_ROWS = 12;
/** A sub-agent shows this many of its own calls; the rest are counted on one line. */
const NESTED_SHOWN = 2;

/** The lines a block of output shows folded, and how many it hides. Null when it fits whole. */
export function clipLines<T>(lines: readonly T[]): { head: T[]; hidden: T[]; tail: T[] } | null {
  if (lines.length <= CLIP_HEAD + CLIP_TAIL) return null;
  return { head: lines.slice(0, CLIP_HEAD), hidden: lines.slice(CLIP_HEAD, lines.length - CLIP_TAIL), tail: lines.slice(lines.length - CLIP_TAIL) };
}

/** What has been opened, by tool call or thought: kept for the life of the window, so a pane switch
 *  (which rebuilds the pane) puts it back, and a relaunch starts folded again. */
const opened = new Set<string>();
function useOpened(id: string): [boolean, () => void] {
  const [open, setOpen] = useState(() => opened.has(id));
  return [open, () => {
    if (open) opened.delete(id); else opened.add(id);
    setOpen(!open);
  }];
}
/** For the tests: start every block folded again. */
export function resetTerminalFolds(): void { opened.clear(); }

/** The word a call goes by in a terminal agent's ledger: its plain verb, with the two that read
 *  differently there named as a terminal names them. */
function termName(b: ToolBlock): string {
  if (isHarnessLaunch(b) || isDelegationLine(b) || b.name === "Task" || b.name === "Agent") return "Sub-agent";
  const verb = toolVerb(b.name, b.toolKind);
  return verb === "Run" ? "Bash" : verb === "Find files" ? "Search" : verb;
}

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

/** What goes between the parentheses: the call's subject, with paths said from the checkout. */
function termArg(b: ToolBlock, cwd: string | null): string {
  const rel = (p: string) => (cwd && p.startsWith(`${cwd}/`) ? p.slice(cwd.length + 1) : tildePath(p));
  if (b.name === "Grep" || b.name === "Glob") {
    const pattern = str(b.input.pattern), path = str(b.input.path);
    if (pattern) return [`pattern: ${JSON.stringify(pattern)}`, path && `path: ${JSON.stringify(rel(path))}`].filter(Boolean).join(", ");
  }
  if (isDelegationLine(b)) return (str(b.input.title) ?? str(b.input.goal) ?? "").replace(/\s+/g, " ").trim();
  const s = toolSummary(b.name, b.input).replace(/\s+/g, " ").trim();
  return s.startsWith("/") ? rel(s) : s;
}

/** A call's dot: green done, red failed, the accent while it runs, orange while it waits on you. */
function dotState(b: ToolBlock, waiting: ReadonlySet<string>): "ok" | "err" | "run" | "wait" {
  if (waiting.has(b.toolUseId)) return "wait";
  if (!b.result) return b.cutOff ? "err" : "run";
  return b.result.isError ? "err" : "ok";
}

const lineCount = (s: string) => s.replace(/\n+$/, "").split("\n").length;
/** How many lines a Read returned: its numbered lines when it is a numbered listing, else its lines. */
const readLines = (content: string) => (stripLineNumbers(content) ? content.match(/^\s{0,9}\d+\t/gm)!.length : lineCount(content));

/** One line of output, with the elbow on the first of a block. */
function OutLine({ first, children, className }: { first?: boolean; children: ReactNode; className?: string }) {
  return <div className={className ? `l ${className}` : "l"}>{first && <span className="elbow" aria-hidden="true">⎿</span>}{children}</div>;
}

/** Output that folds past five lines into its head, "+N lines" and its tail, and opens in place. The
 *  control stays where it was when it opens, so the pointer is still on it to fold it back. */
function Clipped({ id, lines, render }: { id: string; lines: readonly string[]; render: (line: string, i: number) => ReactNode }) {
  const [open, toggle] = useOpened(id);
  const clip = clipLines(lines);
  if (!clip) return <div className="out">{lines.map((l, i) => <OutLine key={i} first={i === 0}>{render(l, i)}</OutLine>)}</div>;
  const n = clip.hidden.length;
  return (
    <div className="out clip" data-open={open || undefined}>
      {clip.head.map((l, i) => <OutLine key={i} first={i === 0}>{render(l, i)}</OutLine>)}
      <button type="button" className="l expander" aria-expanded={open} onClick={toggle}>
        {open ? `− ${n} lines · Show less` : `… +${n} lines`}
      </button>
      <Fold open={open} onOpen={toggle}>{clip.hidden.map((l, i) => <OutLine key={`h${i}`}>{render(l, CLIP_HEAD + i)}</OutLine>)}</Fold>
      {clip.tail.map((l, i) => <OutLine key={`t${i}`}>{render(l, lines.length - CLIP_TAIL + i)}</OutLine>)}
    </div>
  );
}

/** A diff's rows: line number, sign, code. The sign is always there, so colour never carries it alone. */
function Diff({ id, rows, path }: { id: string; rows: readonly DiffLine[]; path: string }) {
  const [open, toggle] = useOpened(`${id}:diff`);
  const libs = useRichLibs();
  const lang = grammarForPath(path);
  const cut = useMemo(() => {
    let changed = 0;
    for (let i = 0; i < rows.length; i++) if (rows[i]!.kind !== "ctx" && ++changed > DIFF_ROWS) return i;
    return rows.length;
  }, [rows]);
  const shown = open ? rows : rows.slice(0, cut);
  const html = useMemo(() => shown.map((r) => DOMPurify.sanitize(highlightToHtml(r.text, lang))), [shown, lang, libs]);
  return (
    <>
      <div className="diff">
        {shown.map((r, i) => (
          <div key={i} className="dl" data-kind={r.kind}>
            <span className="ln">{(r.kind === "del" ? r.oldNo : r.newNo) ?? ""}</span>
            <span className="sg">{r.kind === "add" ? "+" : r.kind === "del" ? "-" : ""}</span>
            <span className="cd" dangerouslySetInnerHTML={{ __html: html[i]! }} />
          </div>
        ))}
      </div>
      {cut < rows.length && (
        <button type="button" className="l expander" aria-expanded={open} onClick={toggle}>
          {open ? `− ${rows.length - cut} lines · Show less` : `… +${rows.length - cut} lines`}
        </button>
      )}
    </>
  );
}

/** What an edit changed, from the diff its result reports, else the one its input implies. */
function editDiff(b: ToolBlock): { path: string; rows: DiffLine[]; add: number; del: number } | null {
  const patch = resultPatch(b);
  const files = patch ? parseUnifiedDiff(patch, str(b.input.file_path) ?? "") : fileDiffsFor(b.name, b.input);
  if (!files?.length) return null;
  const rows = files.flatMap((f) => f.hunks.flatMap((h) => h.lines));
  // The newline a patch ends on is not a line of the file.
  while (rows.length && rows.at(-1)!.kind === "ctx" && rows.at(-1)!.text === "") rows.pop();
  return { path: files[0]!.path, rows, add: files.reduce((n, f) => n + f.add, 0), del: files.reduce((n, f) => n + f.del, 0) };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What a finished call printed, under its line. */
function ToolOut({ b, cwd }: { b: ToolBlock; cwd: string | null }) {
  const r = b.result;
  if (!r) return null;
  const content = r.content;
  if (r.isError) return <div className="out"><OutLine first>{failureReason(content) || "Failed"}</OutLine></div>;
  const verb = toolVerb(b.name, b.toolKind);
  if (verb === "Edit" || verb === "Write") {
    const d = editDiff(b);
    const path = d?.path ? termArg({ ...b, name: "Read", input: { file_path: d.path } }, cwd) : termArg(b, cwd);
    if (!d) return <div className="out"><OutLine first>{verb === "Write" ? "Wrote" : "Updated"} <b>{path}</b></OutLine></div>;
    return (
      <div className="out">
        {verb === "Write"
          ? <OutLine first>Wrote <b>{d.add}</b> lines to <b>{path}</b></OutLine>
          : <OutLine first>Updated <b>{path}</b> with <span className="add">{plural(d.add, "addition")}</span> and <span className="del">{plural(d.del, "removal")}</span></OutLine>}
        <Diff id={b.toolUseId} rows={d.rows} path={d.path} />
      </div>
    );
  }
  if (verb === "Read") {
    return <div className="out"><OutLine first>Read <b>{readLines(content)}</b> lines</OutLine></div>;
  }
  if (b.name === "Grep" || b.name === "Glob" || verb === "Search") {
    const n = content.trim() ? content.trim().split("\n").filter((l) => !/^Found \d+/.test(l)).length : 0;
    const found = /^Found (\d+) (files?|match(?:es)?|lines?)/.exec(content);
    return <div className="out"><OutLine first>Found <b>{found ? found[1] : n}</b> {found ? found[2] : n === 1 ? "file" : "files"}</OutLine></div>;
  }
  if (content.length >= DRAW_LIMIT) return <div className="out"><OutLine first>{plural(lineCount(content), "line")} of output</OutLine></div>;
  const text = splitExitCode(content).output.replace(/\n+$/, "");
  if (!text.trim()) return <div className="out"><OutLine first><span className="q">(No output)</span></OutLine></div>;
  return <Clipped id={b.toolUseId} lines={text.split("\n")} render={(l) => l || " "} />;
}

/** One call's line and what it printed. A sub-agent's own calls hang under it, indented, the first
 *  two drawn and the rest counted, and it ends on the line that says it finished. */
function ToolLine({ node, cwd, waiting }: { node: { block: ToolBlock; nested: readonly ToolNode[] }; cwd: string | null; waiting: ReadonlySet<string> }) {
  const b = node.block;
  const agent = termName(b) === "Sub-agent";
  const realm = isDelegationLine(b);
  const constraints = b.input.constraints as { model?: unknown } | undefined;
  const model = agent ? str(b.input.model) ?? str(constraints?.model) : null;
  const state = dotState(b, waiting);
  const lead = useContext(LeadSessionContext);
  const child = realm ? delegatedChildIds(b)[0] ?? null : null;
  const head = <><span className="name">{termName(b)}</span><span className="arg">({termArg(b, cwd)})</span>{model && <span className="who">{model}</span>}</>;
  return (
    <div className="t-block t-tool" data-agent={agent || undefined} title={b.name}>
      <span className="g dot" data-state={state} aria-label={state === "wait" ? "Waiting for you" : state === "run" ? "Running" : state === "err" ? "Failed" : "Done"}>●</span>
      {/* A Realm sub-agent is looked at in one place, its lead's Agents tab, as its chat line opens it. */}
      {lead && child
        ? <OpenSubagent lead={lead} child={child}>{head}</OpenSubagent>
        : <div className="x">{head}</div>}
      {state === "wait" && <div className="out"><OutLine first>Waiting for you</OutLine></div>}
      {node.nested.length > 0 ? <Nested node={node} cwd={cwd} /> : !agent && <ToolOut b={b} cwd={cwd} />}
      {realm && b.result && <div className="out"><OutLine first className="q">Started · its report lands here when it finishes</OutLine></div>}
      {agent && !realm && node.nested.length === 0 && b.result && <Finished b={b} />}
    </div>
  );
}

/** A Realm sub-agent's line, as the control that opens it in its lead's Agents tab. Only a live
 *  session's transcript has a lead to open it in, so the read-only mounts never reach the store here. */
function OpenSubagent({ lead, child, children }: { lead: string; child: string; children: ReactNode }) {
  const openAgentsTab = useApp((s) => s.openAgentsTab);
  const run = useApp((s) => s.run);
  return <button type="button" className="x t-open" title="Open it beside the transcript" onClick={() => run(() => openAgentsTab(lead, { childId: child }))}>{children}</button>;
}

/** A finished sub-agent's closing line: what it reported, and how long it took. */
function Finished({ b, first = true }: { b: ToolBlock; first?: boolean }) {
  const said = b.result ? failureReason(b.result.content) : "";
  const took = b.endedAt ? formatDuration(b.endedAt - b.ts) : null;
  return (
    <div className="out">
      <OutLine first={first} className="done">
        {b.result?.isError ? <span className="del">Sub-agent failed</span> : <span className="ok">Sub-agent finished</span>}
        {said && ` · ${said}`}{took && <span className="q"> · {took}</span>}
      </OutLine>
    </div>
  );
}

function Nested({ node, cwd }: { node: { block: ToolBlock; nested: readonly ToolNode[] }; cwd: string | null }) {
  const shown = node.nested.slice(0, NESTED_SHOWN);
  const more = node.nested.length - shown.length;
  const agent = termName(node.block) === "Sub-agent";
  return (
    <>
      <div className="out nested">
        {shown.map((n, i) => (
          <Fragment key={n.key}>
            <OutLine first={i === 0}><span className="name">{termName(n.block)}</span><span className="arg">({termArg(n.block, cwd)})</span></OutLine>
            {n.block.result && <div className="l sub">{nestedSummary(n.block)}</div>}
          </Fragment>
        ))}
        {more > 0 && <div className="l q">+{plural(more, "more tool use")}</div>}
      </div>
      {agent && node.block.result && <Finished b={node.block} />}
    </>
  );
}

/** A nested call's one quiet line: what it found or did, never its output. */
function nestedSummary(b: ToolBlock): ReactNode {
  const r = b.result!;
  if (r.isError) return failureReason(r.content) || "Failed";
  const verb = toolVerb(b.name, b.toolKind);
  if (verb === "Read") return <>Read <b>{readLines(r.content)}</b> lines</>;
  if (verb === "Search" || verb === "Find files") {
    const found = /^Found (\d+) (\w+)/.exec(r.content);
    const n = found ? Number(found[1]) : r.content.trim() ? r.content.trim().split("\n").length : 0;
    return <>Found <b>{n}</b> {found ? found[2] : n === 1 ? "file" : "files"}</>;
  }
  return <>{plural(lineCount(splitExitCode(r.content).output), "line")}</>;
}

/** A thought, folded to how long it took. Opened, it stays the quiet ink. */
function Thought({ id, text, ms, live }: { id: string; text: string; ms: number | null; live: boolean }) {
  const [open, toggle] = useOpened(id);
  return (
    <div className="t-block t-think" data-open={open || undefined}>
      <span className="g" aria-hidden="true">∴</span>
      <div className="x">
        <button type="button" className="think-toggle" aria-expanded={open} onClick={toggle}>
          {live ? "Thinking…" : ms !== null ? `Thought for ${formatDuration(ms)}` : "Thought"}
        </button>
        <Fold open={open} onOpen={toggle}><div className="think-body">{text}</div></Fold>
      </div>
    </div>
  );
}

/** One quiet line for a note in the log: a handoff, a compaction, a move. */
function Note({ text, title }: { text: string; title?: string }) {
  return <div className="t-block t-note" role="note" title={title}><span className="g" aria-hidden="true">·</span><div className="x">{text}</div></div>;
}

/** What the turn did, on the line that closes it: the run's own words, then its files, commands and
 *  sub-agents. Files and their counts come from the turn's edit card, which git measured. */
function runParts(blocks: readonly Block[], at: number, edited: TurnEdits | undefined): ReactNode[] {
  let commands = 0, agents = 0;
  for (let i = at - 1; i >= 0; i--) {
    const b = blocks[i]!;
    if (b.kind === "user" || b.kind === "run") break;
    if (b.kind !== "tool") continue;
    if (termName(b) === "Bash") commands++;
    else if (termName(b) === "Sub-agent") agents++;
  }
  const parts: ReactNode[] = [];
  if (edited && edited.totalFiles > 0) {
    const add = edited.files.reduce((n, f) => n + (f.additions ?? 0), 0), del = edited.files.reduce((n, f) => n + (f.deletions ?? 0), 0);
    parts.push(<>{plural(edited.totalFiles, "file")}{add > 0 && <> <span className="add">+{add}</span></>}{del > 0 && <> <span className="del">−{del}</span></>}</>);
  }
  if (commands) parts.push(plural(commands, "command"));
  if (agents) parts.push(plural(agents, "sub-agent"));
  return parts;
}

/** A user line's words, with the files it carried named after them. */
function userWords(b: Extract<Block, { kind: "user" }>): string {
  const files = (b.attachments ?? []).map((a) => `@${a.path.split("/").pop()}`);
  return [b.text, ...files].filter(Boolean).join(" ");
}

export type TerminalItem =
  | { kind: "block"; key: string; block: Block; nested: readonly ToolNode[] }
  | { kind: "group"; key: string; steps: readonly ToolNode[] }
  | { kind: "delegation-starts"; key: string; rows: readonly { key: string; block: ToolBlock; nested: readonly ToolNode[] }[] };

/** The session's head line: where it runs, by what, on which branch. */
export function TerminalHead({ cwd, agent, branch }: { cwd: string; agent: string; branch: string | null }) {
  const name = cwd.replace(/\/+$/, "").split("/").pop() || cwd;
  return (
    <div className="t-head">
      <span className="h-name">{name}</span><span className="sep">·</span><span>{agent}</span><span className="sep">·</span>
      <span>{tildePath(cwd)}</span>{branch && <span className="br">{branch}</span>}
    </div>
  );
}

/**
 * The transcript's items as terminal lines. `blocks` is the whole transcript, in order, which a
 * thought reads to know how long it took and a run line reads to count its turn's calls.
 */
export function TerminalLines({ items, blocks, sessionStatus, busy, cwd, waiting, onPath, fileLinks, runText, editsFor, stamp, onOpenSubagent, onRetryReports, retryable, openError, onContinueOn }: {
  items: readonly TerminalItem[];
  blocks: readonly Block[];
  sessionStatus: SessionStatus;
  busy: boolean;
  cwd: string | null;
  waiting: ReadonlySet<string>;
  onPath?: (path: string, at: HTMLElement) => void;
  fileLinks?: FileLinkContext;
  runText: (b: Extract<Block, { kind: "run" }>) => string;
  editsFor: (key: string) => TurnEdits | undefined;
  stamp: (ts: number) => ReactNode;
  onOpenSubagent?: (childId: string) => void;
  onRetryReports?: (groupId: string) => void;
  retryable: (groupId: string) => boolean;
  /** The error the last turn ended on, the one whose offer of another account still stands. */
  openError: Block | null;
  onContinueOn?: (accountId: string) => void;
}) {
  const indexOf = new Map(blocks.map((b, i) => [b, i]));
  const tool = (n: { key: string; block: ToolBlock; nested: readonly ToolNode[] }) => {
    // A call that drew a view keeps it: the view is what the call was for, and no line can hold it.
    if (n.block.view) return <ToolCard key={n.key} block={n.block} sessionStatus={sessionStatus} nested={n.nested.map((x) => ({ ...x, enter: false, nested: [] }))} />;
    return <ToolLine key={n.key} node={n} cwd={cwd} waiting={waiting} />;
  };
  return (
    <>
      {items.map((it, k) => {
        if (it.kind === "group") return <Fragment key={it.key}>{it.steps.map(tool)}</Fragment>;
        if (it.kind === "delegation-starts") return <Fragment key={it.key}>{it.rows.map(tool)}</Fragment>;
        const b = it.block, key = it.key;
        switch (b.kind) {
          case "user":
            if (b.goal) return <Note key={key} text={goalTurnLabel(b.goal)} title={b.text} />;
            return (
              <div key={key} className="t-block t-user" data-prompt={key} data-seq={b.seq}>
                <span className="g" aria-hidden="true">&gt;</span>
                <div className="x">{b.from && <span className="q">{b.fyi || b.board ? creditOf(b, b.from.title) : b.from.title}: </span>}{userWords(b)}</div>
                <span className="ts">{stamp(b.ts)}</span>
              </div>
            );
          case "assistant":
            return (
              <div key={key} className="t-block t-text" data-seq={b.seq} data-streaming={b.streaming || undefined} aria-busy={b.streaming}>
                <span className="g dot" aria-hidden="true">●</span>
                <Markdown className="x t-md" text={b.text} onPath={onPath} files={b.streaming ? undefined : fileLinks} views />
              </div>
            );
          case "thinking": {
            const at = indexOf.get(b) ?? -1;
            const next = at >= 0 ? blocks.slice(at + 1).find((x) => "ts" in x && x.ts >= b.ts) : undefined;
            const live = busy && k === items.length - 1;
            return <Thought key={key} id={key} text={b.text} ms={next && !live ? next.ts - b.ts : null} live={live} />;
          }
          case "tool": return tool({ key, block: b, nested: it.nested });
          case "plan":
            return (
              <div key={key} className="t-block t-plan">
                <span className="g dot" aria-hidden="true">●</span>
                <div className="x"><span className="name">Plan</span></div>
                <div className="out">
                  {b.steps?.length
                    ? b.steps.map((s, i) => <OutLine key={i} first={i === 0} className={s.status === "completed" ? "sub-done" : undefined}>{s.status === "completed" ? "[x]" : s.status === "in_progress" ? "[~]" : "[ ]"} {s.text}</OutLine>)
                    : b.text && <Markdown className="t-md" text={b.text} />}
                </div>
              </div>
            );
          case "question": return b.decision ? <AnsweredLines key={key} card={b.card} decision={b.decision} answers={b.answers} /> : null;
          case "error":
            return (
              <div key={key} className="t-block t-error" role="alert">
                <span className="g dot" data-state="err" aria-hidden="true">●</span>
                <div className="x">{b.message.split("\n")[0]}</div>
                {(b.message.includes("\n") || b.fix?.command) && (
                  <div className="out">
                    {b.message.includes("\n") && <OutLine first>{b.message.split("\n").slice(1).join("\n")}</OutLine>}
                    {b.fix?.command && <OutLine first={!b.message.includes("\n")}>$ {b.fix.command}</OutLine>}
                  </div>
                )}
                {b.accounts && onContinueOn && b === openError && (
                  <div className="out">
                    {b.accounts.map((a, i) => <button key={a.id} type="button" className="l expander" onClick={() => onContinueOn(a.id)}>{i === 0 && <span className="elbow" aria-hidden="true">⎿</span>}Continue on {a.label}</button>)}
                  </div>
                )}
              </div>
            );
          case "run": {
            const parts = [runText(b), ...runParts(blocks, indexOf.get(b) ?? 0, editsFor(key))];
            return (
              <div key={key} className="t-block t-run">
                <span className="g" aria-hidden="true">✻</span>
                <div className="x">{parts.map((p, i) => <Fragment key={i}>{i > 0 && <span className="sep"> · </span>}{p}</Fragment>)}</div>
              </div>
            );
          }
          case "handoff": return <Note key={key} text={b.note} />;
          case "compacted": return <Note key={key} text={b.postTokens !== undefined ? `Context compacted · ${formatTokens(b.preTokens)} → ${formatTokens(b.postTokens)}` : "Context compacted"} />;
          case "context_reset": case "signin_filled": case "access_changed": case "space_made": return <Note key={key} text={b.note} />;
          case "design_edit": return <Note key={key} text={b.label} />;
          case "moved": return <Note key={key} text={movedSentence(b)} title={`${b.from.cwd} → ${b.to.cwd}`} />;
          case "move_failed": return <Note key={key} text={moveFailedSentence(b)} title={b.note} />;
          case "retrying": return <Note key={key} text={b.attempt === 1 ? "Retrying…" : `Retrying (attempt ${b.attempt})…`} />;
          case "unseen-mark": return <div key={key} className="t-unseen" role="separator" aria-label="New since you were here"><span>New since you were here</span></div>;
          case "delegation_completed":
            return <GroupLines key={key} group={b.group} onOpen={onOpenSubagent} onRetry={onRetryReports && retryable(b.group.id) ? () => onRetryReports(b.group.id) : undefined} />;
          case "delegation_report": return null;
        }
      })}
    </>
  );
}

/** An answered question, as the lines a terminal prints: who asked, then each question and its answer. */
function AnsweredLines({ card, decision, answers }: { card: AskCard; decision: "allow" | "allow_always" | "deny"; answers?: AskAnswers }) {
  const skipped = decision === "deny" || !answers || Object.keys(answers).length === 0;
  const outcome = card.refused ? "Declined by Realm" : skipped ? (card.mode === "question" ? "Skipped" : "Declined") : null;
  const said = (q: AskCard["questions"][number], v: string | string[]) => {
    const values = Array.isArray(v) ? v : [v];
    if (q.secret) return "••••";
    return values.map((x) => q.options?.find((o) => o.value === x)?.label ?? x).join(", ");
  };
  return (
    <div className="t-block t-question">
      <span className="g" aria-hidden="true">?</span>
      <div className="x">{askerLine(card.asker, true)}{outcome && <span className="q"> · {outcome}</span>}</div>
      <div className="out">
        {card.refused
          ? <OutLine first>{card.refused}</OutLine>
          : card.questions.map((q, i) => (
            <OutLine key={q.id} first={i === 0}>{q.prompt} <span className="q">→</span> {answers?.[q.id] === undefined ? <span className="q">Not answered</span> : <b>{said(q, answers[q.id]!)}</b>}</OutLine>
          ))}
      </div>
    </div>
  );
}

/** A group of Realm sub-agents that have all reported: one line, then each one and how it ended. */
function GroupLines({ group, onOpen, onRetry }: { group: DelegationGroup; onOpen?: (childId: string) => void; onRetry?: () => void }) {
  return (
    <div className="t-block t-tool" data-agent>
      <span className="g dot" data-state="ok" aria-hidden="true">●</span>
      <div className="x"><span className="name">Sub-agents</span><span className="arg">({plural(group.members.length, "report")})</span><span className="who">{formatDuration(group.elapsedMs)}</span></div>
      <div className="out">
        {group.members.map((m, i) => {
          const state = m.outcome ? OUTCOME_STATE[m.outcome] : "working";
          const label = m.outcome === "gone" ? "Unavailable" : STATE_LABEL[state];
          const takeaway = m.takeaway || m.summary ? withoutLabel(memberTakeaway(m), label) : "";
          const line = <>{i === 0 && <span className="elbow" aria-hidden="true">⎿</span>}{m.title} <span className="q">· {label}{takeaway && ` · ${takeaway}`}</span></>;
          return onOpen && m.outcome !== "gone"
            ? <button key={m.sessionId} type="button" className="l expander t-member" onClick={() => onOpen(m.sessionId)}>{line}</button>
            : <div key={m.sessionId} className="l">{line}</div>;
        })}
        {onRetry && <button type="button" className="l expander" onClick={onRetry}>Try the reports again</button>}
      </div>
    </div>
  );
}

/** Settings ▸ Appearance's three-line preview of Terminal view, drawn by the same lines. */
export function TerminalPreview() {
  const read: ToolBlock = { kind: "tool", toolUseId: "preview", name: "Read", input: { file_path: "src/queue/retry.test.ts" }, result: { content: Array.from({ length: 84 }, (_, i) => `${i + 1}\tline`).join("\n"), isError: false }, ts: 0 };
  return (
    <div className="terminal-view t-preview" aria-hidden="true">
      <div className="t-block t-user"><span className="g">&gt;</span><div className="x">Why is the retry test flaky?</div></div>
      <ToolLine node={{ block: read, nested: [] }} cwd={null} waiting={NO_WAITING} />
    </div>
  );
}
const NO_WAITING: ReadonlySet<string> = new Set();

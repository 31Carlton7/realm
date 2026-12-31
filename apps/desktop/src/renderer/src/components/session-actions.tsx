import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Icon } from "@realm/ui";
import type { Block } from "../panes/session/transcript-model";
import { SECTION_NAME_MAX, type Item } from "@realm/contracts";
import { useApp } from "../state/store";
import { isUnread } from "../state/attention";
import { Menu, type MenuItem } from "./Menu";
import { sectionNames } from "./sidebar/model";
import { listedSessionsOf, useSidebarState } from "./sidebar/use-sidebar-model";

/**
 * What can be done to a session, as menu rows: the session title's menu and the sidebar row's
 * right-click both draw them from here, so the two can never do Pin, Archive or Delete two ways.
 * Each row is built by one hook; a surface picks the rows it shows and the order is the title menu's.
 */
export type SessionActionsInput = {
  item: Item;
  /** How this surface starts the inline rename: the bar's own input, or the sidebar row's. */
  rename: () => void;
  /** The two-step delete's first click, held by the surface, since it rebuilds its rows in place. */
  confirmingDelete: boolean;
  setConfirmingDelete: (v: boolean) => void;
  /** Told after a write that may change what a list shows (pin, archive, delete). */
  onChanged?: () => void;
  /** A peek is for reading and answering its cards: what would change the session waits for Open. */
  peek?: boolean;
  /** Where the share sheet opens, in window coordinates: under the control the menu came from. */
  shareAt?: () => { x: number; y: number } | undefined;
  /** Puts the menu away once a row that kept it open (Share, while it prints) is done. */
  closeMenu?: () => void;
};

export type SessionActionRows = {
  pin: MenuItem; rename: MenuItem; share: MenuItem; copy: MenuItem; markUnread: MenuItem;
  moveToProject: MenuItem; moveToSection: MenuItem | null; fork: MenuItem; window: MenuItem; archive: MenuItem; delete: MenuItem;
};

const PEEK_REASON = "Open the session to change it; a peek is for reading";

/** The words of the newest answer: every assistant block after the last prompt, in order. */
export function lastReply(blocks: readonly Block[]): string {
  const from = blocks.findLastIndex((b) => b.kind === "user") + 1;
  return blocks.slice(from).flatMap((b) => (b.kind === "assistant" && b.text.trim() ? [b.text.trim()] : [])).join("\n\n");
}

export const sessionLink = (sessionId: string): string => `realm://session/${sessionId}`;

const copy = (text: string) => { void navigator.clipboard?.writeText?.(text); };

export function useSessionActionRows(input: SessionActionsInput): SessionActionRows {
  const { item, rename, confirmingDelete, setConfirmingDelete, onChanged, peek = false, shareAt, closeMenu } = input;
  const id = item.refId;
  const confirmDelete = useApp((s) => s.confirmDelete);
  const updateItem = useApp((s) => s.updateItem);
  const archiveItem = useApp((s) => s.archiveItem);
  const deleteItem = useApp((s) => s.deleteItem);
  const shareSessionPdf = useApp((s) => s.shareSessionPdf);
  const sessionMarkdown = useApp((s) => s.sessionMarkdown);
  const forkSessionNow = useApp((s) => s.forkSessionNow);
  const setSessionEnvironment = useApp((s) => s.setSessionEnvironment);
  const projectCheckout = useApp((s) => s.projectCheckout);
  const moveSessionToSpace = useApp((s) => s.moveSessionToSpace);
  const openSheet = useApp((s) => s.openSheet);
  const openSessionInWindow = useApp((s) => s.openSessionInWindow);
  const returnSessionToMainWindow = useApp((s) => s.returnSessionToMainWindow);
  const inOwnWindow = useApp((s) => s.windowSession === id);
  const run = useApp((s) => s.run);
  const markSessionUnread = useApp((s) => s.markSessionUnread);
  const markSessionRead = useApp((s) => s.markSessionRead);
  const row = useApp((s) => (item.kind === "session" ? s.allSessions[item.refId] ?? s.sessions[item.refId] : undefined));
  const session = useApp((s) => (item.kind === "session" ? s.sessions[id] : undefined));
  const blocks = useApp((s) => s.transcripts[id]?.t.blocks);
  const started = useApp((s) => (s.sessions[id]?.lastEventSeq ?? 0) > 0 || (s.transcripts[id]?.lastSeq ?? 0) > 0);
  const moving = useApp((s) => s.pendingMoves[id] !== undefined || (s.sessionStatus[id] ?? s.sessions[id]?.status) === "moving");
  const projects = useApp((s) => s.projects);
  const environments = useApp((s) => s.environments);
  const spaces = useApp((s) => s.spaces);
  const setItemSection = useApp((s) => s.setItemSection);
  const [sharing, setSharing] = useState(false);
  const [namingSection, setNamingSection] = useState(false);
  // A print can outlast this menu; closing on its end would shut a menu opened after it.
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const write = (fn: () => Promise<unknown>) => run(async () => { await fn(); onChanged?.(); });
  const off = peek ? { disabled: true, title: PEEK_REASON } : {};

  const pin: MenuItem = {
    label: item.pinned ? "Unpin" : "Pin", letter: "P",
    icon: <Icon name={item.pinned ? "unpin" : "pin"} size={16} />, ...off,
    onSelect: () => write(() => updateItem({ id: item.id, pinned: !item.pinned })),
  };
  const renameRow: MenuItem = { label: "Rename", letter: "R", icon: <Icon name="edit" size={16} />, ...off, onSelect: rename };

  /* Share prints the chat, which for a long one takes a moment: the row says so and the menu stays
     until the sheet opens, so the press is not lost. */
  const share: MenuItem = {
    label: sharing ? "Making a PDF…" : "Share", noAgent: "session share", icon: <Icon name="share" size={16} />, keepOpen: true,
    disabled: !started || sharing || undefined,
    title: !started ? "Nothing to share until the session has run" : "Share the chat as a PDF",
    onSelect: () => {
      setSharing(true);
      void shareSessionPdf(id, shareAt?.()).finally(() => {
        if (!mounted.current) return;
        setSharing(false);
        closeMenu?.();
      });
    },
  };

  const reply = blocks ? lastReply(blocks) : "";
  const copyRow: MenuItem = {
    kind: "submenu", label: "Copy", icon: <Icon name="copy" size={16} />,
    items: [
      { label: "Conversation as Markdown", disabled: !started || undefined, title: started ? undefined : "Nothing has been said yet",
        onSelect: () => run(async () => { const text = await sessionMarkdown(id); if (text !== null) copy(text); }) },
      { label: "Last reply", disabled: !reply || undefined, title: reply ? undefined : "No reply yet", onSelect: () => copy(reply) },
      { label: "Session link", onSelect: () => copy(sessionLink(id)) },
      { label: "Folder path", disabled: !session?.cwd || undefined, title: session?.cwd ? session.cwd : "This session has no folder",
        onSelect: () => { if (session?.cwd) copy(session.cwd); } },
    ],
  };

  /* A project is a folder of the space, and its checkout is the environment at its root: picking one
     moves the session to that checkout by the path ⋯ Move to takes (the Move sheet once it has run,
     which handles uncommitted work; outright before). The one ticked is the checkout it is in now. */
  const ownProjects = session ? projects.filter((p) => p.spaceId === session.spaceId) : [];
  const envAt = (root: string) => Object.values(environments).find((e) => e.spaceId === session?.spaceId && e.path === root);
  const currentPath = session ? environments[session.environmentId]?.path ?? session.cwd : null;
  const why = peek ? PEEK_REASON : moving ? "A move is already under way" : null;
  const otherSpaces = session ? spaces.filter((sp) => sp.id !== session.spaceId) : [];
  const moveToProject: MenuItem = {
    kind: "submenu", label: "Move to project", icon: <Icon name="moveToProject" size={16} />,
    disabled: !session || undefined,
    items: [
      ...(ownProjects.length > 0 ? ownProjects.map((p): MenuItem => {
        const here = currentPath === p.rootPath;
        return {
          label: p.name, checked: here, title: why ?? p.rootPath,
          disabled: (!here && !!why) || undefined,
          onSelect: () => {
            if (here) return;
            run(async () => {
              const environmentId = envAt(p.rootPath)?.id ?? await projectCheckout(p.id);
              if (started) openSheet({ kind: "move-session", sessionId: id, to: { kind: "environment", environmentId } });
              else await setSessionEnvironment(id, environmentId);
            });
          },
        };
      }) : [{ label: "No projects in this space", disabled: true, onSelect: () => {} }]),
      ...(otherSpaces.length > 0 ? [
        { kind: "separator" as const },
        { kind: "header" as const, label: "Spaces" },
        ...otherSpaces.map((sp): MenuItem => ({
          label: sp.name, noAgent: "move to space", disabled: peek || undefined, title: peek ? PEEK_REASON : undefined,
          onSelect: () => write(() => moveSessionToSpace(id, sp.id)),
        })),
      ] : []),
    ],
  };

  /* The space's sections with the one it is in ticked, then a new one named in place, then the way
     back to the plain list while it is in one. Only for a session the sidebar lists: a teammate's
     is under the teammate and a sub-agent's under its lead, so neither has a section to be in. */
  const listed = listedSessionsOf(useSidebarState());
  const sections = useMemo(() => sectionNames(listed, item.spaceId), [listed, item.spaceId]);
  const fileUnder = (section: string | null) => write(() => setItemSection(item.id, section));
  const moveToSection: MenuItem | null = !listed.some((r) => r.id === id) ? null : {
    kind: "submenu", label: "Move to section", icon: <Icon name="section" size={16} />,
    items: [
      ...sections.map((name): MenuItem => ({
        label: name, checked: item.section === name, ...off, onSelect: () => { if (item.section !== name) fileUnder(name); },
      })),
      ...(sections.length > 0 ? [{ kind: "separator" as const }] : []),
      peek ? { label: "New section…", ...off, onSelect: () => {} }
      : namingSection
        ? { kind: "field", label: "New section name", placeholder: "Section name", maxLength: SECTION_NAME_MAX,
            onSubmit: (name: string) => { setNamingSection(false); fileUnder(name); }, onCancel: () => setNamingSection(false) }
        : { label: "New section…", keepOpen: true, onSelect: () => setNamingSection(true) },
      ...(item.section ? [{ label: "No section", ...off, onSelect: () => fileUnder(null) }] : []),
    ],
  };

  const fork: MenuItem = {
    label: "Fork", icon: <Icon name="fork" size={16} />,
    disabled: !started || peek || undefined,
    title: peek ? PEEK_REASON : started ? "A new session with this conversation, in its own copy of the files" : "Fork once the session has run",
    onSelect: () => run(() => forkSessionNow(id)),
  };

  /* A session is in one place: in its own window the row takes it back to the window showing its
     space, and anywhere else it lifts the session out into a window of its own. */
  const windowRow: MenuItem = inOwnWindow
    ? { label: "Move back to main window", letter: "W", icon: <Icon name="panelLeft" size={16} />,
        title: "Close this window and open the session beside the others",
        onSelect: () => run(() => returnSessionToMainWindow(id)) }
    : { label: "Open in new window", letter: "W", icon: <Icon name="newWindow" size={16} />,
        disabled: item.kind !== "session" || peek || undefined,
        title: peek ? PEEK_REASON : "The session alone in a window of its own, with its draft and its turn",
        onSelect: () => run(() => openSessionInWindow(id)) };

  const archive: MenuItem = {
    label: item.archived ? "Unarchive" : "Archive", letter: "A",
    icon: <Icon name={item.archived ? "unarchive" : "archive"} size={16} />,
    title: peek ? PEEK_REASON : item.archived ? "Put it back in the space list" : "Close the pane and shelve the row; nothing is deleted",
    disabled: peek || undefined,
    onSelect: () => write(() => archiveItem(item.id, !item.archived)),
  };
  /* Unread is a mark on the session, so it is read off the session row the sidebar draws. A
     session with under two events has nothing to be behind, and the row says so rather than going. */
  const unread = row !== undefined && isUnread(row);
  const tooShort = row === undefined || (!unread && row.lastEventSeq < 2);
  const markUnread: MenuItem = unread
    ? { label: "Mark as read", letter: "U", icon: <Icon name="check" size={16} />, ...off, title: peek ? PEEK_REASON : "This session's news counts as read",
        onSelect: () => run(() => markSessionRead(item.refId)) }
    : { label: "Mark as unread", letter: "U", icon: <Icon name="mail" size={16} />,
        title: peek ? PEEK_REASON : tooShort ? "Nothing to come back to yet: the session has said less than two things" : "Bold in the sidebar again, until you leave this session and come back",
        disabled: peek || tooShort || undefined, onSelect: () => run(() => markSessionUnread(item.refId)) };
  /* Two steps unless the person turned the asking off: the first press arms the row in place. */
  const trash = <Icon name="trash" size={16} />;
  const del: MenuItem = peek
    ? { label: "Delete", icon: trash, danger: true, ...off, onSelect: () => {} }
    : confirmingDelete
      ? { label: <strong>Really delete?</strong>, icon: trash, danger: true, onSelect: () => write(() => deleteItem(item.id)) }
      : confirmDelete
        ? { label: "Delete", icon: trash, danger: true, keepOpen: true, onSelect: () => setConfirmingDelete(true) }
        : { label: "Delete", icon: trash, danger: true, onSelect: () => write(() => deleteItem(item.id)) };
  return { pin, rename: renameRow, share, copy: copyRow, markUnread, moveToProject, moveToSection, fork, window: windowRow, archive, delete: del };
}

/** The title menu's rows in the reference's order and groups. A group whose rows are not built yet
 *  is left out with its divider, so no menu starts or ends on a rule. */
export function titleMenuItems(rows: SessionActionRows): MenuItem[] {
  const groups: MenuItem[][] = [
    [rows.pin, rows.rename, rows.share, rows.copy],
    [rows.markUnread, rows.moveToProject, ...(rows.moveToSection ? [rows.moveToSection] : [])],
    [rows.fork],
    [rows.window],
    [rows.archive, rows.delete],
  ];
  return groups.filter((g) => g.length > 0).flatMap((g, i) => (i === 0 ? g : [{ kind: "separator" as const }, ...g]));
}

/** The same row for a menu drawn without glyphs or letters (the sidebar's right-click). */
export function plainRow(row: MenuItem): MenuItem {
  if (row.kind === "separator" || row.kind === "header" || row.kind === "field") return row;
  if (row.kind === "submenu") return { ...row, icon: undefined };
  return { ...row, icon: undefined, letter: undefined };
}

/** The session title's menu, mounted only while open: what it reads (the transcript for Last reply)
 *  changes with every streamed word, and a bar subscribed to it would draw again with each one. */
export function SessionTitleMenu({ item, anchorRef, onClose, rename, peek }: {
  item: Item; anchorRef: RefObject<HTMLElement | null>; onClose: () => void; rename: () => void; peek?: boolean;
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const rows = useSessionActionRows({
    item, rename, peek, confirmingDelete, setConfirmingDelete, closeMenu: onClose,
    shareAt: () => {
      const box = anchorRef.current?.getBoundingClientRect();
      return box ? { x: box.left, y: box.bottom } : undefined;
    },
  });
  return <Menu anchorRef={anchorRef} label={`Actions for ${item.title}`} onClose={onClose} items={titleMenuItems(rows)} />;
}

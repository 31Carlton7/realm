import type { BoardRow, CreateTeammateInput, ReorderTeammatesInput, TeamAccess, TeamAccessMode, Teammate, TeammatePermissionMode, TeammateTaskSession, TeammateUsage, UpdateTeammateInput } from "@realm/contracts";

/** The teammate calls the renderer makes (`teammates.*`, contracts/rpc.ts). */
export type TeammatesApi = {
  teammates(spaceId: string): Promise<Teammate[]>;
  teammateCreate(input: CreateTeammateInput): Promise<Teammate>;
  teammateUpdate(input: UpdateTeammateInput): Promise<Teammate>;
  teammateArchive(id: string, archived: boolean): Promise<Teammate>;
  teammateSetLead(spaceId: string, id: string | null): Promise<Teammate[]>;
  teammatesReorder(input: ReorderTeammatesInput): Promise<Teammate[]>;
  teammateHome(id: string): Promise<{ sessionId: string }>;
  teammateSessions(id: string): Promise<TeammateTaskSession[]>;
  teammateUsage(p: { spaceId: string; id: string | null; from: number; to: number }): Promise<TeammateUsage[]>;
  teamBoard(spaceId: string): Promise<BoardRow[]>;
  teamAccess(spaceId: string): Promise<TeamAccess>;
  setTeamAccess(spaceId: string, mode: TeamAccessMode | null): Promise<TeamAccess>;
  teammateUndoAccess(id: string, from: TeammatePermissionMode, to: TeammatePermissionMode): Promise<Teammate>;
};

/**
 * What the window holds about teammates. `teammates` is every space's Team list, read at boot and
 * again for a space whenever the server says `teammates.changed` — the sidebar, the teammate page's
 * head and the `@` list all read it. A teammate's full list of sessions is held only once its
 * computer has shown it, and re-read on the same event.
 */
export type TeammatesSlice = {
  /** By space, in the Team list's order (the Lead first), archived ones left out. */
  teammates: Record<string, Teammate[]>;
  /** By teammate: every session it started and the ones handed on from them, newest first. */
  teammateSessions: Record<string, TeammateTaskSession[]>;
  /** The sidebar's teammate groups folded shut, as `<spaceId>/<group>` (`ui.sidebarTeamGroupsFolded`). */
  teamGroupsFolded: string[];
  /** Whether the sidebar's Team list draws a hairline above each group (`ui.sidebarTeamDividers`). */
  teamDividers: boolean;
  /** By space: its Team access, held once a control has read it, and read again with its teammates. */
  teamAccess: Record<string, TeamAccess>;
  /** By space: its team board, held wherever there are teammates, and read again when a row changes. */
  teamBoard: Record<string, BoardRow[]>;
  /** How every space's Team page lays its board out, the columns unless the list was picked (`ui.teamBoardView`). */
  teamBoardView: TeamBoardView;

  /** One space's teammates again, or every space's, and the sessions held for them. */
  refreshTeammates(spaceId?: string): Promise<void>;
  createTeammate(input: CreateTeammateInput): Promise<Teammate>;
  updateTeammate(input: UpdateTeammateInput): Promise<Teammate>;
  archiveTeammate(teammate: Teammate, archived?: boolean): Promise<void>;
  /** Makes `id` the space's Lead, or leaves the space with none. */
  setTeamLead(spaceId: string, id: string | null): Promise<void>;
  reorderTeammates(input: ReorderTeammatesInput): Promise<void>;
  loadTeammateSessions(id: string): Promise<void>;
  /** What a space's teammates cost, or `id` alone. Not held: whoever shows it asks for its own range. */
  teammateUsage(p: { spaceId: string; id: string | null; from: number; to: number }): Promise<TeammateUsage[]>;
  hydrateTeamGroupFolds(): Promise<void>;
  setTeamGroupFolded(spaceId: string, group: string, folded: boolean): Promise<void>;
  setTeamDividers(on: boolean): Promise<void>;
  loadTeamBoard(spaceId: string): Promise<void>;
  setTeamBoardView(view: TeamBoardView): Promise<void>;
  /** `teams.board.changed`: read again where held. */
  teamBoardChanged(spaceId: string): Promise<void>;
  loadTeamAccess(spaceId: string): Promise<void>;
  /** `teams.access.changed`: read again where held. */
  teamAccessChanged(spaceId: string): Promise<void>;
  /** For the person's Team access control alone, which must carry `data-no-agent`. */
  setTeamAccess(spaceId: string, mode: TeamAccessMode | null): Promise<void>;
  /** The Undo on a `team_set_access` line, which must carry `data-no-agent` too. */
  undoTeammateAccess(id: string, from: TeammatePermissionMode, to: TeammatePermissionMode): Promise<void>;
};

/** The team board by stage in columns, or under whoever acts next in a list. */
export type TeamBoardView = "board" | "list";

type Host = TeammatesSlice & {
  spaces: readonly { id: string }[];
  /** Sends the read marks still waiting on the chats being watched (the store's `queueRead`). */
  sendReadMarks(): void;
};

/** Where a teammate sits in its space's list: the Lead first, then the person's order. */
const ordered = (list: Teammate[]): Teammate[] =>
  [...list].sort((a, b) => Number(b.lead) - Number(a.lead) || a.sortOrder - b.sortOrder);

export const groupKey = (spaceId: string, group: string) => `${spaceId}/${group}`;

export function teammatesSlice<S extends Host>(
  api: TeammatesApi & { getSetting(key: string): Promise<unknown>; setSetting(key: string, value: unknown): Promise<void> },
  get: () => S,
  set: (partial: Partial<TeammatesSlice>) => void,
): TeammatesSlice {
  const putSpace = (spaceId: string, list: Teammate[]) =>
    set({ teammates: { ...get().teammates, [spaceId]: ordered(list.filter((t) => !t.archived)) } });
  // The board's view is read with the first board, so the page never draws one view and then the other.
  let viewRead: Promise<void> | null = null;
  const readView = () => viewRead ??= api.getSetting("ui.teamBoardView")
    .then((v) => { if (v === "list") set({ teamBoardView: "list" }); }, () => undefined);
  // Written only when the person changes it, and a change made while the setting is read wins.
  let dividersChosen = false;
  return {
    teammates: {}, teammateSessions: {}, teamGroupsFolded: [], teamDividers: false, teamAccess: {}, teamBoard: {}, teamBoardView: "board",

    async refreshTeammates(spaceId) {
      const ids = spaceId ? [spaceId] : get().spaces.map((s) => s.id);
      /* The server works out unread from the read marks it holds, so a mark still waiting would show the
         chat on screen as unread. Sent before the read, and again after it for the events that came in
         while it was out: the list may have counted them. */
      await Promise.all(ids.map(async (id) => {
        get().sendReadMarks();
        const list = await api.teammates(id);
        get().sendReadMarks();
        /* A team's board is held before its teammates are, so the Team page draws both at once. After the
           socket was down it is read again: a row's change went unheard. */
        if (list.some((t) => !t.archived) && !(spaceId && get().teamBoard[id])) await get().loadTeamBoard(id).catch(() => undefined);
        putSpace(id, list);
      }));
      const held = Object.keys(get().teammateSessions)
        .filter((tid) => ids.some((id) => get().teammates[id]?.some((t) => t.id === tid)));
      await Promise.all(held.map((tid) => get().loadTeammateSessions(tid).catch(() => undefined)));
      await Promise.all(ids.filter((id) => get().teamAccess[id]).map((id) => get().loadTeamAccess(id).catch(() => undefined)));
    },
    async createTeammate(input) {
      const made = await api.teammateCreate(input);
      await get().refreshTeammates(input.spaceId);
      return made;
    },
    async updateTeammate(input) {
      const t = await api.teammateUpdate(input);
      await get().refreshTeammates(t.spaceId);
      return t;
    },
    async archiveTeammate(teammate, archived = true) {
      await api.teammateArchive(teammate.id, archived);
      await get().refreshTeammates(teammate.spaceId);
    },
    async setTeamLead(spaceId, id) { putSpace(spaceId, await api.teammateSetLead(spaceId, id)); },
    async reorderTeammates(input) { putSpace(input.spaceId, await api.teammatesReorder(input)); },
    async loadTeammateSessions(id) {
      set({ teammateSessions: { ...get().teammateSessions, [id]: await api.teammateSessions(id) } });
    },
    teammateUsage: (p) => api.teammateUsage(p),
    async loadTeamBoard(spaceId) {
      const [rows] = await Promise.all([api.teamBoard(spaceId), readView()]);
      set({ teamBoard: { ...get().teamBoard, [spaceId]: rows } });
    },
    async setTeamBoardView(view) {
      set({ teamBoardView: view });
      await api.setSetting("ui.teamBoardView", view);
    },
    async teamBoardChanged(spaceId) {
      if (get().teamBoard[spaceId]) await get().loadTeamBoard(spaceId);
    },
    async loadTeamAccess(spaceId) {
      set({ teamAccess: { ...get().teamAccess, [spaceId]: await api.teamAccess(spaceId) } });
    },
    async teamAccessChanged(spaceId) {
      if (get().teamAccess[spaceId]) await get().loadTeamAccess(spaceId);
    },
    async setTeamAccess(spaceId, mode) {
      set({ teamAccess: { ...get().teamAccess, [spaceId]: await api.setTeamAccess(spaceId, mode) } });
    },
    async undoTeammateAccess(id, from, to) {
      const t = await api.teammateUndoAccess(id, from, to);
      await get().refreshTeammates(t.spaceId);
    },
    async hydrateTeamGroupFolds() {
      const [v, dividers] = await Promise.all([api.getSetting("ui.sidebarTeamGroupsFolded"), api.getSetting("ui.sidebarTeamDividers")]);
      set({ teamGroupsFolded: Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [] });
      if (!dividersChosen) set({ teamDividers: dividers === true });
    },
    async setTeamGroupFolded(spaceId, group, folded) {
      const key = groupKey(spaceId, group);
      const known = new Set(get().spaces.map((s) => s.id));
      const kept = get().teamGroupsFolded.filter((k) => k !== key && known.has(k.slice(0, k.indexOf("/"))));
      const next = folded ? [...kept, key] : kept;
      set({ teamGroupsFolded: next });
      await api.setSetting("ui.sidebarTeamGroupsFolded", next);
    },
    async setTeamDividers(on) {
      dividersChosen = true;
      set({ teamDividers: on });
      await api.setSetting("ui.sidebarTeamDividers", on);
    },
  };
}

/** The teammate a session is the chat of, if it is one. */
export function teammateOfHome(teammates: Record<string, Teammate[]>, sessionId: string, spaceId?: string): Teammate | null {
  const lists = spaceId ? [teammates[spaceId] ?? []] : Object.values(teammates);
  for (const list of lists) for (const t of list) if (t.homeSessionId === sessionId) return t;
  return null;
}

/** The first line of what a teammate does, for the one line under its name. */
export function briefLine(brief: string): string {
  return brief.split("\n").map((l) => l.replace(/^[#>*\-\s]+/, "").trim()).find(Boolean) ?? "";
}

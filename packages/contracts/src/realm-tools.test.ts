import { describe, expect, it } from "vitest";
import { REALM_READ_ONLY_TOOLS } from "./realm-tools";

describe("REALM_READ_ONLY_TOOLS", () => {
  it("pins its exact contents — an addition here runs promptless on Claude and Codex both", () => {
    expect([...REALM_READ_ONLY_TOOLS]).toEqual([
      "realm-browser__browser_list", "realm-browser__browser_snapshot", "realm-browser__browser_read",
      "realm-browser__browser_screenshot", "realm-browser__browser_credentials",
      "realm-workspace__workspace_state", "realm-workspace__sessions_list", "realm-workspace__session_read",
      "realm-workspace__space_list", "realm-workspace__project_list", "realm-workspace__settings_get", "realm-workspace__realm_capabilities", "realm-workspace__machine_status",
      "realm-workspace__pr_wait", "realm-workspace__pr_status",
      "realm-agent__agent_peers", "realm-agent__agent_status",
      "realm-schedule__schedule_list",
      "realm-docs__docs_search", "realm-docs__docs_read", "realm-docs__docs_state",
      "realm-team__team_list", "realm-team__teammate_get", "realm-team__teammate_sessions", "realm-team__space_teams", "realm-team__team_board",
      "realm-memory__memory_index", "realm-memory__memory_read", "realm-memory__memory_search",
      "realm-goal__goal_status",
      "realm-canvas__board_state", "realm-canvas__board_read", "realm-canvas__card_picture",
      "realm-schedule__run_list",
      "realm-workspace__environment_list", "realm-workspace__worktree_status",
      "realm-workspace__connection_list", "realm-workspace__connection_tools",
    ]);
  });

  it("holds no tool that changes something, moves the screen, sends something, or hands over a secret", () => {
    for (const changes of [
      "realm-agent__agent_run", "realm-agent__agent_start", "realm-agent__agent_wait", "realm-agent__agent_send", "realm-agent__agent_stop", "realm-agent__agent_ask",
      "realm-agent__agent_answer", "realm-agent__agent_review", "realm-agent__browser_agent_run",
      "realm-schedule__schedule_create", "realm-schedule__schedule_update", "realm-schedule__schedule_pause",
      "realm-schedule__schedule_resume", "realm-schedule__schedule_run_now", "realm-schedule__schedule_delete", "realm-docs__docs_open", "realm-docs__docs_list", "realm-docs__docs_progress",
      "realm-goal__update_goal", "realm-browser__browser_fill_credential", "realm-terminal__terminal_write", "realm-ui__ui_ask", "realm-ui__ui_choose_folder",
      "realm-workspace__pane_show", "realm-workspace__session_open", "realm-workspace__session_fork", "realm-workspace__session_merge_back", "realm-workspace__space_switch", "realm-workspace__space_create", "realm-workspace__settings_set",
      "realm-workspace__project_link", "realm-workspace__project_unlink",
      "realm-team__team_message", "realm-team__team_board_update", "realm-team__team_set_access",
      "realm-memory__memory_save", "realm-memory__memory_remove", "realm-memory__memory_write_file",
      "realm-canvas__card_add", "realm-canvas__card_update", "realm-canvas__card_remove", "realm-canvas__board_flow", "realm-canvas__comment_reply", "realm-canvas__figma_refresh",
      "realm-schedule__run_cancel", "realm-schedule__run_retry",
      "realm-workspace__worktree_create", "realm-workspace__worktree_remove",
      "realm-workspace__notify_user",
      "realm-workspace__connection_test", "realm-workspace__connection_set_enabled", "realm-workspace__connection_add",
    ]) expect(REALM_READ_ONLY_TOOLS).not.toContain(changes);
  });

  it("names every tool by its provider, as the gateway lists it", () => {
    for (const t of REALM_READ_ONLY_TOOLS) expect(t).toMatch(/^realm-[a-z]+__[a-z_]+$/);
  });
});

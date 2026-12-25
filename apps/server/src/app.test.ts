import { describe, it, expect, afterEach } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENT_LOGIN_HINTS } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { createApp, defaultAdapters, type App } from "./app";
import { openDatabase } from "./db/database";
import { dbPath } from "./paths";
import { ProfilesStore } from "./store/profiles";
import { SettingsStore } from "./store/settings";
import { LAST_PROBE_KEY } from "./notifications/service";

const FAKE_ACP = fileURLToPath(new URL("../../../packages/adapters/src/acp/fixtures/fake-acp-agent.mjs", import.meta.url));

/** Runs `fn` with `envVar` pointing at a `name` that answers `--version` and is otherwise the fake ACP agent. */
async function withAcpStub<T>(envVar: string, name: string, version: string, fn: () => Promise<T>): Promise<T> {
  const bin = join(tempDir(`realm-${name}-`), name);
  writeFileSync(bin, `#!/bin/sh\n[ "$1" = --version ] && echo ${version} && exit 0\nexec "${process.execPath}" "${FAKE_ACP}"\n`, { mode: 0o755 });
  const before = process.env[envVar];
  process.env[envVar] = bin;
  try {
    return await fn();
  } finally {
    if (before === undefined) delete process.env[envVar];
    else process.env[envVar] = before;
  }
}
const withGeminiStub = <T>(fn: () => Promise<T>) => withAcpStub("REALM_GEMINI_BIN", "gemini", "0.68.0", fn);
const withAgyStub = <T>(fn: () => Promise<T>) => withAcpStub("REALM_ANTIGRAVITY_BIN", "agy", "1.5.23", fn);

/** The error messages of one Antigravity session that sends `text` once it has started. */
async function antigravityErrors(env: Record<string, string>, text: string | null): Promise<string[]> {
  return withAgyStub(async () => {
    const handle = defaultAdapters()["acp:antigravity"]!.start({ cwd: process.cwd(), mcpServers: [], env });
    const out: string[] = [];
    for await (const e of handle.events) {
      if (e.type === "error") out.push(e.payload.message);
      if (e.type === "init" && text) void handle.send({ text, attachments: [] });
      if (out.length > 0 || (e.type === "status" && e.payload.status === "error")) break;
    }
    await handle.dispose();
    return out;
  });
}

describe("defaultAdapters", () => {
  it("registers claude and codex by default", () => {
    const reg = defaultAdapters();
    expect(Object.keys(reg).sort()).toContain("codex");
    expect(reg.codex?.kind).toBe("codex");
  });
  it("only registers the fake agent behind the env flag", () => {
    const before = process.env.REALM_ENABLE_FAKE_AGENT;
    try {
      delete process.env.REALM_ENABLE_FAKE_AGENT;
      expect(defaultAdapters().fake).toBeUndefined();
      process.env.REALM_ENABLE_FAKE_AGENT = "1";
      expect(defaultAdapters().fake).toBeDefined();
    } finally {
      // A failed assertion would otherwise leave the flag set for every later test in this process.
      if (before === undefined) delete process.env.REALM_ENABLE_FAKE_AGENT;
      else process.env.REALM_ENABLE_FAKE_AGENT = before;
    }
  });

  it("registers both ACP agents with their own launch commands", () => {
    const reg = defaultAdapters();
    expect(reg["acp:cursor"]?.kind).toBe("acp:cursor");
    expect(reg["acp:gemini"]?.kind).toBe("acp:gemini");
  });

  it("probes Gemini's model list off session/new, its current model marked as the default", async () => {
    const probe = await withGeminiStub(() => defaultAdapters()["acp:gemini"]!.probe());
    expect(probe.models).toEqual([{ id: "fake-model-1", label: "Fake 1", isDefault: true }, { id: "fake-model-2", label: "Fake 2" }]);
  });

  it("ends a signed-out Gemini session with the same hint the Engines tab shows", async () => {
    const errors = await withGeminiStub(async () => {
      const handle = defaultAdapters()["acp:gemini"]!.start({ cwd: process.cwd(), mcpServers: [], env: { FAKE_ACP_AUTHFAIL: "1" } });
      const out: string[] = [];
      for await (const e of handle.events) if (e.type === "error") out.push(e.payload.message);
      return out;
    });
    expect(errors[0]).toContain(AGENT_LOGIN_HINTS["acp:gemini"]);
  });

  it("probes Antigravity's model and thinking levels off session/new, its current model the default", async () => {
    process.env.FAKE_ACP_CONFIGOPTIONS = "1";
    try {
      const probe = await withAgyStub(() => defaultAdapters()["acp:antigravity"]!.probe());
      expect(probe).toMatchObject({ kind: "acp:antigravity", available: true, version: "1.5.23" });
      expect(probe.models).toEqual([{ id: "fake-model-1", label: "Fake 1", isDefault: true }, { id: "fake-model-2", label: "Fake 2" }]);
      expect(probe.efforts?.map((e) => e.id)).toEqual(["low", "medium", "high"]);
    } finally {
      delete process.env.FAKE_ACP_CONFIGOPTIONS;
    }
  });

  const AGY_CAPTURE = fileURLToPath(new URL("../../../packages/adapters/src/acp/fixtures/agy-api-key-session.json", import.meta.url));

  it("probes every model in agy's recorded session/new answer, not its thinking-level variants", async () => {
    process.env.FAKE_ACP_REPLAY = AGY_CAPTURE;
    try {
      const probe = await withAgyStub(() => defaultAdapters()["acp:antigravity"]!.probe());
      expect(probe.models?.map((m) => m.id)).toEqual(["gemini-4-neon", "gemini-4-carbon", "gemini-4-hydrogen", "gemini-4-argon",
        "gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.1-pro"]);
      expect(probe.models?.filter((m) => m.isDefault).map((m) => m.label)).toEqual(["Gemini 3.1 Pro"]);
    } finally {
      delete process.env.FAKE_ACP_REPLAY;
    }
  });

  it("tells a signed-out Antigravity to run agy and sign in with a personal Google account", async () => {
    const errors = await antigravityErrors({ FAKE_ACP_AUTHFAIL: "1" }, null);
    expect(errors[0]).toContain("Antigravity needs you to sign in");
    expect(errors[0]).toContain(AGENT_LOGIN_HINTS["acp:antigravity"]);
  });

  it("adds the same hint when Antigravity refuses a Workspace account's prompt", async () => {
    const refusal = "Eligibility check failed: This Google Workspace account can't use Antigravity for individuals.";
    const errors = await antigravityErrors({ FAKE_ACP_PROMPT_ERROR: refusal }, "hi");
    expect(errors).toEqual([`${refusal} ${AGENT_LOGIN_HINTS["acp:antigravity"]}`]);
  });

  it("leaves any other refused prompt in the agent's own words", async () => {
    const errors = await antigravityErrors({ FAKE_ACP_PROMPT_ERROR: "quota exhausted" }, "hi");
    expect(errors).toEqual(["quota exhausted"]);
  });
});

describe("first-boot profile seeding", () => {
  let apps: App[] = [];
  afterEach(async () => { for (const a of apps) await a.close(); apps = []; });

  it("a fresh home boots with exactly one default Personal profile; a second boot does not add another", async () => {
    const home = tempDir("realm-home-");
    const app1 = await createApp({ home, port: 0 }); apps.push(app1);
    const first = new ProfilesStore(app1.db).list();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ name: "Personal", icon: "user", color: "#6b7280" });
    await app1.close(); apps = [];
    const app2 = await createApp({ home, port: 0 }); apps.push(app2);
    expect(new ProfilesStore(app2.db).list()).toHaveLength(1); // idempotent: seeding only when empty
  });

  it("does not seed when a profile already exists (a lone user-created profile is never joined by Personal)", async () => {
    const home = tempDir("realm-home-");
    const db = openDatabase(dbPath(home));
    new ProfilesStore(db).create({ name: "Work", icon: "briefcase", color: "#123456" });
    db.close();
    const app = await createApp({ home, port: 0 }); apps.push(app);
    expect(new ProfilesStore(app.db).list().map((p) => p.name)).toEqual(["Work"]);
  });
});

describe("closing the app", () => {
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

  it("ends an agent probe still running, and what that probe started", async () => {
    // A catalog probe that never answers session/new, ignores its closed stdin, and has started a child
    // of its own, as Hermes and opencode can be at quit. MUTANT: leave probes out of close and both outlive it.
    const marker = join(tempDir("realm-probe-"), "child.pid");
    const set = { FAKE_ACP_MUTE_SESSION_NEW: "1", FAKE_ACP_IGNORE_EOF: "1", FAKE_ACP_CHILD_PID: marker };
    Object.assign(process.env, set);
    try {
      await withGeminiStub(async () => {
        const app = await createApp({ home: tempDir("realm-home-"), port: 0, adapters: { "acp:gemini": defaultAdapters()["acp:gemini"]! } });
        void app.sessions.probe({ force: true }).catch(() => {});
        while (!existsSync(marker) || !readFileSync(marker, "utf8")) await new Promise((r) => setTimeout(r, 20));
        const grandchild = Number(readFileSync(marker, "utf8"));
        const agent = Number(execFileSync("ps", ["-o", "ppid=", "-p", String(grandchild)], { encoding: "utf8" }).trim());
        try {
          await app.close();
          const by = Date.now() + 1_000;
          while ((alive(agent) || alive(grandchild)) && Date.now() < by) await new Promise((r) => setTimeout(r, 20));
          expect({ agent: alive(agent), grandchild: alive(grandchild) }).toEqual({ agent: false, grandchild: false });
        } finally {
          for (const pid of [agent, grandchild]) { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } }
        }
      });
    } finally {
      for (const k of Object.keys(set)) delete process.env[k];
    }
  }, 20_000);

  it("starts no probe once it has begun closing", async () => {
    // MUTANT: drop beginClosing's probe refusal and this probe spawns its agent during close.
    const marker = join(tempDir("realm-probe-"), "child.pid");
    process.env.FAKE_ACP_CHILD_PID = marker;
    try {
      await withGeminiStub(async () => {
        const app = await createApp({ home: tempDir("realm-home-"), port: 0, adapters: { "acp:gemini": defaultAdapters()["acp:gemini"]! } });
        const closing = app.close();
        const rows = await app.sessions.probe({ force: true });
        await closing;
        await new Promise((r) => setTimeout(r, 300));
        expect({ spawned: existsSync(marker), reason: rows[0]?.reason }).toEqual({ spawned: false, reason: "Realm is shutting down" });
      });
    } finally {
      delete process.env.FAKE_ACP_CHILD_PID;
      if (existsSync(marker)) { try { process.kill(Number(readFileSync(marker, "utf8")), "SIGKILL"); } catch { /* gone */ } }
    }
  }, 20_000);

  it("keeps a probe refused at shutdown out of the availability the next launch compares against", async () => {
    // MUTANT: let a stopped probeAll report and Gemini is stored as unavailable, with a feed row saying so.
    const home = tempDir("realm-home-");
    const db = openDatabase(dbPath(home));
    new SettingsStore(db).set(LAST_PROBE_KEY, { "acp:gemini": true });
    db.close();
    await withGeminiStub(async () => {
      const app = await createApp({ home, port: 0, adapters: { "acp:gemini": defaultAdapters()["acp:gemini"]! } });
      const closing = app.close();
      await app.sessions.probe({ force: true });
      await closing;
    });
    const after = openDatabase(dbPath(home));
    try {
      expect(new SettingsStore(after).get(LAST_PROBE_KEY)).toEqual({ "acp:gemini": true });
      expect(after.prepare("SELECT COUNT(*) AS n FROM notifications").get()).toEqual({ n: 0 });
    } finally {
      after.close();
    }
  }, 20_000);
});

# Realm agent guidance

Before designing, building, or substantially revising Realm product UI, documentation, or marketing
surfaces, read `design.md` completely and use it as the source of design judgment.

Keep literal values and implementation mechanics in the owning tokens, styles, and components. When
review feedback reveals a reusable design principle, add the judgment to `design.md`; when it reveals
a repeatable mechanical failure, add a test or deterministic check near the implementation.

Live checks and proof harnesses start Electron only through `apps/desktop/scripts/lib/live-app.mjs`
(`launchLiveApp` / `spawnLiveElectron`), so they run in quiet mode and never put a window, Dock icon
or focus change in front of the person at the Mac. See `apps/desktop/scripts/README.md`.

Run live checks with `pnpm live <check>` while you work: it queues with everyone else on this Mac and
rebuilds only when the source changed. Start `live-check.yml` on GitHub once, for the last run before a
merge, or when `pnpm live` exits 75 and says this Mac has no room.

Live checks of code that signals processes or deletes files stay on GitHub (`live-check.yml`), not `pnpm live`.

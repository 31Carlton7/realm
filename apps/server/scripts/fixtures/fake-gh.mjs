#!/usr/bin/env node
/**
 * A `gh` that is not gh: it answers the calls the Code Review page makes from a fixture file and
 * never touches a network. The unit tests (code-review/*.test.ts) and both live checks run it in
 * place of the real CLI, so nothing they do can reach GitHub.
 *
 *   FAKE_GH_FIXTURE  the fixture JSON (see code-review-fixture.mjs for the shape)
 *   FAKE_GH_LOG      where each call is appended as one JSON line: { args, stdin }
 *   FAKE_GH_STEP     a file holding a number: which of a request's `steps` its `pr view` answers
 *                    with, so a live check can walk a request from queued checks to merged
 *
 * A fixture request may carry `steps` (each laid over its `view`, the first at step 0) and `required`
 * (the check names a branch rule requires). `branches` maps a branch to its request's URL, for the
 * ship flow's `pr view <branch>` and `pr create`. `opens` does the same for a branch with no request
 * yet: `pr create` opens it, and `pr view <branch>` finds it only after that (read off FAKE_GH_LOG).
 * It speaks gh's own shapes — GraphQL search nodes, `pr view --json`, the REST files and reviews
 * endpoints — and gh's exit codes: 4 for "authentication required", 1 for everything else.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
const fixture = JSON.parse(readFileSync(process.env.FAKE_GH_FIXTURE, "utf8"));
const stdin = args.includes("--input") && args[args.indexOf("--input") + 1] === "-" ? readFileSync(0, "utf8") : null;
if (process.env.FAKE_GH_LOG) appendFileSync(process.env.FAKE_GH_LOG, `${JSON.stringify({ args, stdin })}\n`);

const ok = (value) => ({ code: 0, stdout: typeof value === "string" ? value : JSON.stringify(value), stderr: "" });
const no = (code, stderr, stdout = "") => ({ code, stdout, stderr: `${stderr}\n` });

/** The flag's value: `-f q=…` → `q`'s value, `--repo x` → x. */
const field = (name) => {
  for (let i = 0; i < args.length - 1; i++) {
    if ((args[i] === "-f" || args[i] === "-F") && args[i + 1].startsWith(`${name}=`)) return args[i + 1].slice(name.length + 1);
  }
  return null;
};
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const pr = (key) => fixture.prs[key.toLowerCase()] ?? null;

/** Whether an earlier call opened a request for `branch` (`pr create --head <branch>`). */
function created(branch) {
  const log = process.env.FAKE_GH_LOG;
  if (!fixture.opens?.[branch] || !log || !existsSync(log)) return false;
  return readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).args)
    .some((a) => a[0] === "pr" && a[1] === "create" && a[a.indexOf("--head") + 1] === branch);
}

/** The request as it reads at the current step. */
function viewOf(found) {
  if (!found.steps?.length) return found.view;
  const file = process.env.FAKE_GH_STEP;
  const step = file && existsSync(file) ? Number(readFileSync(file, "utf8").trim()) || 0 : 0;
  return { ...found.view, ...found.steps[Math.min(step, found.steps.length - 1)] };
}

function answer() {
  if (fixture.auth === "signed-out") return no(4, "To get started with GitHub CLI, please run:  gh auth login");
  if (fixture.auth === "offline") return no(1, "error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com");
  const [cmd, sub] = args;

  if (cmd === "api" && sub === "user") return ok(fixture.user);

  if (cmd === "api" && sub === "graphql") {
    const q = field("q") ?? "";
    const first = Number(field("first") ?? "10");
    const after = field("after");
    // Which of the page's lists this query is, read the way GitHub would read it.
    const section = q.includes("-user-review-requested:@me") ? "team"
      : q.includes("user-review-requested:@me") ? "review"
        : q.includes("author:@me") ? "authored" : null;
    let keys;
    if (section) keys = fixture.sections?.[section] ?? [];
    else {
      const words = q.split(/\s+/).filter((w) => w && !w.includes(":")).join(" ").toLowerCase();
      keys = Object.keys(fixture.prs).filter((k) => fixture.prs[k].node.title.toLowerCase().includes(words));
    }
    const start = after ? Number(after.replace(/^o/, "")) : 0;
    const slice = keys.slice(start, start + first);
    return ok({ data: { search: {
      issueCount: keys.length,
      pageInfo: { hasNextPage: start + first < keys.length, endCursor: slice.length ? `o${start + slice.length}` : null },
      nodes: slice.map((k) => pr(k).node),
    } } });
  }

  if (cmd === "api" && sub === "rate_limit") return ok({ resources: { graphql: { reset: fixture.rateLimitReset ?? 0 } } });

  // The ship flow names its branch and no repository: gh reads both from the checkout.
  if (cmd === "pr" && sub === "view" && !/^\d+$/.test(args[2] ?? "")) {
    const url = fixture.branches?.[args[2]] ?? (created(args[2]) ? fixture.opens[args[2]] : null);
    return url ? ok({ url }) : no(1, `no pull requests found for branch "${args[2]}"`);
  }
  if (cmd === "pr" && sub === "create") {
    const url = fixture.branches?.[flag("--head")] ?? fixture.opens?.[flag("--head")];
    return url ? ok(`${url}\n`) : no(1, "pull request create failed: no fixture for this branch");
  }

  if (cmd === "pr" && sub === "list") {
    const prefix = `${flag("--repo")}#`.toLowerCase();
    return ok(Object.entries(fixture.prs).filter(([k, p]) => k.toLowerCase().startsWith(prefix) && viewOf(p).state === "OPEN").map(([, p]) => ({ number: p.view.number })));
  }

  if (cmd === "pr" && sub === "checks") {
    const found = pr(`${flag("--repo")}#${args[2]}`);
    if (!found) return no(1, `GraphQL: Could not resolve to a PullRequest with the number of ${args[2]}. (repository.pullRequest)`);
    const names = found.required ?? [];
    if (names.length === 0) return no(1, `no required checks reported on the '${found.view.headRefName}' branch`);
    const rows = (viewOf(found).statusCheckRollup ?? []).filter((c) => names.includes(c.name ?? c.context)).map((c) => ({ name: c.name ?? c.context }));
    // gh's own exit code while any check is still pending.
    const pending = (viewOf(found).statusCheckRollup ?? []).some((c) => (c.status && c.status !== "COMPLETED") || c.state === "PENDING");
    return { ...ok(rows), code: pending ? 8 : 0 };
  }

  if (cmd === "pr" && sub === "view") {
    const found = pr(`${flag("--repo")}#${args[2]}`);
    if (!found) return no(1, `GraphQL: Could not resolve to a PullRequest with the number of ${args[2]}. (repository.pullRequest)`);
    return ok(viewOf(found));
  }

  if (cmd === "api") {
    const route = args.find((a, i) => i > 0 && /^repos\//.test(a)) ?? "";
    const files = /^repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/files\?per_page=(\d+)&page=(\d+)$/.exec(route);
    if (files) {
      const found = pr(`${files[1]}/${files[2]}#${files[3]}`);
      if (!found) return no(1, "gh: Not Found (HTTP 404)", '{"message":"Not Found"}');
      const per = Number(files[4]), page = Number(files[5]);
      return ok(found.files.slice((page - 1) * per, page * per));
    }
    const contents = /^repos\/([^/]+)\/([^/]+)\/contents\/([^?]+)\?ref=(.+)$/.exec(route);
    if (contents) {
      const found = Object.values(fixture.prs).find((p) => p.node.repository.owner.login.toLowerCase() === contents[1].toLowerCase()
        && p.node.repository.name.toLowerCase() === contents[2].toLowerCase() && p.contents);
      const path = contents[3].split("/").map(decodeURIComponent).join("/");
      const text = found?.contents?.[path];
      return text === undefined ? no(1, "gh: Not Found (HTTP 404)", '{"message":"Not Found"}') : ok(text);
    }
    const runs = /^repos\/[^/]+\/[^/]+\/actions\/runs\?(.+)$/.exec(route);
    if (runs) {
      const q = new URLSearchParams(runs[1]);
      const rows = (fixture.runs ?? []).filter((r) => r.head_sha === q.get("head_sha") && (!q.has("event") || r.event === q.get("event")));
      return ok({ total_count: rows.length, workflow_runs: rows });
    }
    const reviews = flag("--method") === "POST" ? /^repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/reviews$/.exec(route) : null;
    if (reviews) {
      if (fixture.refuseReview) return no(1, "gh: Unprocessable Entity (HTTP 422)", JSON.stringify(fixture.refuseReview));
      const body = JSON.parse(stdin ?? "{}");
      const id = fixture.reviewId ?? 1001;
      return ok({ id, state: body.event === "APPROVE" ? "APPROVED" : body.event === "REQUEST_CHANGES" ? "CHANGES_REQUESTED" : "COMMENTED",
        html_url: `https://github.com/${reviews[1]}/${reviews[2]}/pull/${reviews[3]}#pullrequestreview-${id}` });
    }
  }
  return no(1, `fake gh: no answer for ${JSON.stringify(args)}`);
}

// Written, then exited by exit code alone: on macOS a pipe write is asynchronous, and an explicit
// process.exit() can cut a long answer (a page of patches) off mid-JSON.
const r = answer();
process.stdout.write(r.stdout);
process.stderr.write(r.stderr);
process.exitCode = r.code;

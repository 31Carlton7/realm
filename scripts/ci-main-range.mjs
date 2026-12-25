#!/usr/bin/env node
/**
 * Which commits a build of main covers (.github/workflows/build-desktop.yml). A push that lands while a
 * build is running waits, and a newer push takes its place, so one build can cover several commits. This
 * lists them on the run's summary page, back to the last build that finished: the suspects when it fails.
 *
 *   GITHUB_REPOSITORY=<owner/repo> GITHUB_RUN_NUMBER=<n> GITHUB_SHA=<sha> node scripts/ci-main-range.mjs
 *
 * prints the list and appends it to $GITHUB_STEP_SUMMARY.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const LISTED = 20;

/** The newest finished build before this one. A cancelled build proved nothing, so it is never the answer. */
export function lastFinished(runs, runNumber) {
  return runs
    .filter((r) => r.run_number < runNumber && (r.conclusion === "success" || r.conclusion === "failure"))
    .sort((a, b) => b.run_number - a.run_number)[0];
}

export function rangeSummary(last, commits) {
  const listed = commits.slice(0, LISTED);
  if (commits.length > LISTED) listed.push(`and ${commits.length - LISTED} more`);
  const failed = last.conclusion === "failure" ? " That one failed, so a failure here may be older than these commits." : "";
  return [
    `**${commits.length} commit${commits.length === 1 ? "" : "s"}** since the last build of main that finished, [#${last.run_number}](${last.html_url}).${failed}`,
    "```",
    ...listed,
    "```",
  ].join("\n");
}

async function finishedRuns({ GITHUB_API_URL = "https://api.github.com", GITHUB_REPOSITORY, GH_TOKEN }) {
  const lists = await Promise.all(["success", "failure"].map(async (status) => {
    const url = `${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/workflows/build-desktop.yml/runs?branch=main&event=push&status=${status}&per_page=20`;
    const res = await fetch(url, { headers: GH_TOKEN ? { authorization: `Bearer ${GH_TOKEN}` } : {} });
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    return (await res.json()).workflow_runs;
  }));
  return lists.flat();
}

async function main() {
  const { GITHUB_RUN_NUMBER, GITHUB_SHA, GITHUB_STEP_SUMMARY } = process.env;
  const last = lastFinished(await finishedRuns(process.env), Number(GITHUB_RUN_NUMBER));
  if (!last) return console.log("No earlier build of main has finished.");
  const log = execFileSync("git", ["log", "--first-parent", "--format=%h %s", `${last.head_sha}..${GITHUB_SHA}`], { encoding: "utf8" });
  const summary = rangeSummary(last, log.split("\n").filter(Boolean));
  console.log(summary);
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, `${summary}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();

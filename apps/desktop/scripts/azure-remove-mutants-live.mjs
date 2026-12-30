// Mutants of Azure Remove and Made by Realm, for a GitHub runner only: each is applied to its file,
// azure.test.ts runs, and the file is put back. Exits 1 when any mutant survives.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const AZ = "apps/server/src/cloud/azure.ts";
const HOSTS = "apps/server/src/cloud/hosts.ts";
const mutants = [
  ["read-back skipped (group delete)", AZ, "while (await this.group(subscription, group) !== null) {", "while (false) {"],
  ["read-back skipped (one by one)", AZ, "if (left.length > 0) throw", "if (false) throw"],
  ["group deleted although something is foreign", AZ, "if (foreign.length === 0) await this.deleteGroup", "if (true) await this.deleteGroup"],
  ["tag check dropped", AZ, "if (!madeByRealm(found.tags) || tagOf(found.tags, \"realm-host\") !== name) {", "if (tagOf(found.tags, \"realm-host\") !== name) {"],
  ["realm-host check dropped", AZ, "if (!madeByRealm(found.tags) || tagOf(found.tags, \"realm-host\") !== name) {", "if (!madeByRealm(found.tags)) {"],
  ["untagged VM not refused", AZ, "if (vm && !madeByRealm(vm.tags)) {", "if (false) {"],
  ["swapped-in OS disk counted as Realm's", AZ, "return id && same(id.split(\"/\").at(-1), osDiskOf(name)) ? [id] : [];", "return id ? [id] : [];"],
  ["OS disk left out of what the VM's delete takes", AZ, "...osDisk ? [osDisk] : [], ", ""],
  ["group name check dropped", AZ, "if (!same(group, name) || !/^realm-/i.test(group)) {", "if (false) {"],
  ["lock error read as gone", AZ, "if (e instanceof CtlError && LOCKED.test(e.message)) {", "if (e instanceof CtlError && LOCKED.test(e.message)) { return;"],
  ["signed-out read as gone", AZ, "as { tags?: Record<string, string> } | null;\n    } catch (e) {\n      if (notFound(e)) return null;",
    "as { tags?: Record<string, string> } | null;\n    } catch (e) {\n      if (notFound(e) || (e instanceof CtlError && e.code === \"CLOUD_SIGNED_OUT\")) return null;"],
  ["failed read during poll read as gone", AZ, "while (await this.group(subscription, group) !== null) {", "while (await this.group(subscription, group).catch(() => null) !== null) {"],
  ["non-list read as empty", AZ, "if (!Array.isArray(listed)) throw new CtlError(\"CLOUD_PROVIDER_FAILED\", `Azure did not list what ${group} holds`);", "if (!Array.isArray(listed)) return [];"],
  ["foreign disk deleted (VM delete options unchecked)", AZ, "const takes = attached.filter(", "const takes = [].filter("],
  ["foreign disk deleted (one by one takes everything)", AZ, "else await this.deleteRealms(subscription, group, things.filter(realms));", "else await this.deleteRealms(subscription, group, things);"],
  ["untagged child not Realm's", AZ, "id === mine || id.startsWith(`${mine}/`)", "id === mine"],
  ["OS disk of Realm's VM not Realm's", AZ, "|| osDisks.some((disk) => same(disk, id))", ""],
  ["ids compared with case", AZ, "const id = t.id?.toLowerCase();", "const id = t.id;"],
  ["force deletion added", AZ, "\"--yes\", \"--no-wait\"]", "\"--yes\", \"--no-wait\", \"--force-deletion-types\", \"Microsoft.Compute/virtualMachines\"]"],
  ["no --subscription on group delete", AZ, "[\"group\", \"delete\", \"--name\", group, \"--subscription\", subscription, ", "[\"group\", \"delete\", \"--name\", group, "],
  ["no --subscription on one by one", AZ, "\"--resource-group\", group, \"--subscription\", subscription]).catch(", "\"--resource-group\", group]).catch("],
  ["no --subscription on listing groups", AZ, "\"--tag\", MADE_BY_REALM, \"--subscription\", subscription]", "\"--tag\", MADE_BY_REALM]"],
  ["state null for a group with Realm's piece", AZ, "return things.length > 0 && !things.some((t) => realms(t) || osDisk(t)) ? null : \"failed\";", "return things.some((t) => !realms(t)) ? null : \"failed\";"],
  ["state null for an empty group", AZ, "return things.length > 0 && !things.some(", "return !things.some("],
  ["foreign thing listed", AZ, "same(t.type, DISK_TYPE) && realms(t))", "same(t.type, DISK_TYPE))"],
  ["failed listing swallowed", AZ, "made.push(...await this.madeIn(subscription, g.name));", "made.push(...await this.madeIn(subscription, g.name).catch(() => []));"],
  ["non-list group listing read as empty", AZ, "if (!Array.isArray(groups)) throw new CtlError(\"CLOUD_PROVIDER_FAILED\", \"Azure did not list Realm's resource groups\");", "if (!Array.isArray(groups)) return [];"],
  ["machine's disk listed twice", AZ, "if (machines.length > 0) return made;", ""],
  ["no-ref row dropped without asking", HOSTS, "if (host.neverMade) return null;", "return null;"],
  ["no-ref look-up failure drops the row", HOSTS, "return await p.findByName(host.name);\n    } catch (e) {", "return await p.findByName(host.name);\n    } catch (e) { return null;"],
];

const results = [];
for (const [name, file, from, to] of mutants) {
  const original = readFileSync(file, "utf8");
  if (original.split(from).length !== 2) {
    results.push([name, "NOT APPLIED (text not found once)"]);
    continue;
  }
  writeFileSync(file, original.replace(from, to));
  let killed;
  try {
    execFileSync("pnpm", ["vitest", "run", "apps/server/src/cloud/azure.test.ts", "--maxWorkers=2"], { stdio: "ignore", env: { ...process.env, SHELL: "/bin/bash" } });
    killed = false;
  } catch {
    killed = true;
  } finally {
    writeFileSync(file, original);
  }
  results.push([name, killed ? "KILLED" : "SURVIVED"]);
  console.log(`${killed ? "KILLED" : "SURVIVED"} ${name}`);
}
let baseline = true;
try {
  execFileSync("pnpm", ["vitest", "run", "apps/server/src/cloud/azure.test.ts", "--maxWorkers=2"], { stdio: "inherit", env: { ...process.env, SHELL: "/bin/bash" } });
} catch {
  baseline = false;
}
console.log(`baseline ${baseline ? "passes" : "FAILS"}`);
console.log(results.map(([n, r]) => `${r}\t${n}`).join("\n"));
process.exit(baseline && results.every(([, r]) => r === "KILLED") ? 0 : 1);

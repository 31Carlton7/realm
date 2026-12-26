import { LOCAL_HOST, hostLine, type Host } from "@realm/contracts";
import { Icon } from "@realm/ui";
import type { MenuItem } from "../../components/Menu";
import { ChipMenu } from "./Composer";

/** A host's mark: the Apple for a Mac, its driver's logo for the rest. */
const markOf = (h: Pick<Host, "kind" | "driver">) => (h.kind === "mac" ? "apple" : h.driver?.logo ?? "cloud");

export function HostMark({ logo, size }: { logo: string; size: number }) {
  return <Icon name={logo} size={size} colored />;
}

/** The menu's rows: this Mac and any other Mac, then the cloud hosts under their own head, then
 *  "Add a computer…". A host Realm cannot run a turn on yet is listed, greyed, with its state. Once
 *  the session has run (`onPick` absent) it stays where it is, and the others are greyed. */
export function machineMenuItems(hosts: readonly Host[], current: string, onAddComputer: () => void, onPick?: (hostId: string) => void): MenuItem[] {
  const row = (h: Host): MenuItem => ({
    label: h.name, detail: hostLine(h), icon: <HostMark logo={markOf(h)} size={20} />, noAgent: "computer choice",
    checked: h.id === current, disabled: !h.available || (!onPick && h.id !== current),
    title: !h.available ? `Realm cannot run sessions on ${h.name} yet` : !onPick && h.id !== current ? "A session stays on the computer it started on" : undefined,
    onSelect: () => { if (h.id !== current) onPick?.(h.id); },
  });
  const macs = hosts.filter((h) => h.kind === "mac");
  const cloud = hosts.filter((h) => h.kind !== "mac");
  return [
    { kind: "header", label: "Run this session on" },
    ...macs.map(row),
    ...(cloud.length > 0 ? [{ kind: "header", label: "Cloud" } as const, ...cloud.map(row)] : []),
    { kind: "separator" },
    { label: "Add a computer…", icon: <Icon name="add" size={16} />, noAgent: "computer choice", onSelect: onAddComputer },
  ];
}

/** The machine chip under the prompter: which computer this session's turns run on, and the others it
 *  could, picked from until the session has run. A session on another computer keeps its chip on a
 *  narrow pane (`strip-elsewhere`, connections.css), since nothing else on the strip says where it runs. */
export function MachineChip({ hosts, current, onAddComputer, onPick }: { hosts: readonly Host[]; current: string; onAddComputer: () => void; onPick?: (hostId: string) => void }) {
  const here = hosts.find((h) => h.id === current);
  const name = here?.name ?? (current === LOCAL_HOST ? "This Mac" : "Another computer");
  return (
    <ChipMenu ariaLabel={`Computer: ${name}`} title={`Runs on ${name}`} className={current === LOCAL_HOST ? "strip-machine" : "strip-machine strip-elsewhere"} menuClassName="machine-menu"
      icon={<HostMark logo={here ? markOf(here) : "apple"} size={12} />} label={name}
      items={machineMenuItems(hosts, current, onAddComputer, onPick)} />
  );
}

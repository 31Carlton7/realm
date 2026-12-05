import { LOCAL_HOST, hostLine, type Host, type HostKind } from "@realm/contracts";
import { Icon } from "@realm/ui";
import type { MenuItem } from "../../components/Menu";
import { ChipMenu } from "./Composer";

const MARK: Record<HostKind, string> = { mac: "apple", gcp: "googleCloud", aws: "aws", blaxel: "blaxel", azure: "cloud" };

export function HostMark({ kind, size }: { kind: HostKind; size: number }) {
  return <Icon name={MARK[kind]} size={size} colored />;
}

/** The menu's rows: this Mac and any other Mac, then the cloud hosts under their own head, then
 *  "Add a computer…". A host Realm cannot run a turn on yet is listed, greyed, with its state. */
export function machineMenuItems(hosts: readonly Host[], current: string, onAddComputer: () => void): MenuItem[] {
  const row = (h: Host): MenuItem => ({
    label: h.name, detail: hostLine(h), icon: <HostMark kind={h.kind} size={20} />,
    checked: h.id === current, disabled: !h.available,
    title: h.available ? undefined : `Realm cannot run sessions on ${h.name} yet`,
    onSelect: () => {},
  });
  const macs = hosts.filter((h) => h.kind === "mac");
  const cloud = hosts.filter((h) => h.kind !== "mac");
  return [
    { kind: "header", label: "Run the next turn on" },
    ...macs.map(row),
    ...(cloud.length > 0 ? [{ kind: "header", label: "Cloud" } as const, ...cloud.map(row)] : []),
    { kind: "separator" },
    { label: "Add a computer…", icon: <Icon name="add" size={16} />, onSelect: onAddComputer },
  ];
}

/** The machine chip under the prompter: which computer this session's turns run on, and the others it
 *  could. Only this Mac can run a turn today, so picking is limited to it. */
export function MachineChip({ hosts, current, onAddComputer }: { hosts: readonly Host[]; current: string; onAddComputer: () => void }) {
  const here = hosts.find((h) => h.id === current);
  const name = here?.name ?? (current === LOCAL_HOST ? "This Mac" : "Another computer");
  return (
    <ChipMenu ariaLabel="Computer" title={`Runs on ${name}`} className="strip-machine" inApp menuClassName="machine-menu"
      icon={<HostMark kind={here?.kind ?? "mac"} size={14} />} label={name}
      items={machineMenuItems(hosts, current, onAddComputer)} />
  );
}

import type { HostKind } from "@realm/contracts";
import { useApp } from "../state/store";
import { HostMark } from "../panes/session/MachineChip";
import { Sheet } from "./Sheet";

const KINDS: { kind: HostKind; name: string; line: string }[] = [
  { kind: "mac", name: "A Mac on this network", line: "Paired with a code Realm shows on it." },
  { kind: "gcp", name: "Google Cloud", line: "A VM in your own project, from your gcloud sign-in." },
  { kind: "aws", name: "AWS", line: "An EC2 instance on your account, from your aws sign-in." },
  { kind: "blaxel", name: "Blaxel", line: "A sandbox that sleeps when idle and wakes on send." },
];

/** "Add a computer…" from the machine chip. Realm runs sessions on this Mac only for now, so this says
 *  which computers come next rather than offering controls that could only refuse. */
export function AddComputerSheet() {
  const closeSheet = useApp((s) => s.closeSheet);
  return (
    <Sheet title="Add a computer" onClose={closeSheet} width={440}>
      <div className="form">
        <p className="sheet-lede">Sessions run on this Mac for now. These are the computers they can run on next, each on your own sign-in.</p>
        <ul className="add-computer-kinds">
          {KINDS.map((k) => (
            <li key={k.kind}>
              <HostMark kind={k.kind} size={20} />
              <span><b>{k.name}</b><span>{k.line}</span></span>
            </li>
          ))}
        </ul>
        <div className="sheet-actions">
          <button type="button" className="btn primary" onClick={closeSheet}>Done</button>
        </div>
      </div>
    </Sheet>
  );
}

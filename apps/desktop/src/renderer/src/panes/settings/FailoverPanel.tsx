import { AGENT_META, SELECTABLE_AGENT_KINDS, type AgentKind, type FailoverPolicy } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useRef, useState } from "react";
import { Menu, type MenuItem } from "../../components/Menu";
import { useApp } from "../../state/store";
import { agentAvailability, isBlocked } from "../../state/agent-availability";

/**
 * Failover: what happens to a turn the agent could not finish.
 *
 * Two settings, and they are deliberately unequal. The retry switch is on by default and cannot
 * surprise anyone — it finishes the turn on the agent the user picked, after a wait. The chain is
 * empty by default and stays empty until someone fills it, because handing work to another agent
 * changes who is doing it and who is billed for it, and that is a decision to make once rather than
 * one Realm makes silently at the worst possible moment.
 *
 * The chain is drawn as what it is, an order: one chip per engine, numbered, with an arrow between
 * them. A chip is dragged along the row or opened for Ask earlier, Ask later and Remove. Add offers
 * every engine not in it, an uninstalled one too, labelled: someone who installs Codex tomorrow should
 * find the chain they configured today still meaning what they wrote.
 */
export function FailoverPanel() {
  const policy = useApp((s) => s.failover);
  const loadFailover = useApp((s) => s.loadFailover);
  const setFailover = useApp((s) => s.setFailover);
  const agentProbe = useApp((s) => s.agentProbe);
  const run = useApp((s) => s.run);
  const addRef = useRef<HTMLButtonElement>(null);
  const [adding, setAdding] = useState(false);
  const [dragged, setDragged] = useState<AgentKind | null>(null);
  useEffect(() => { void run(() => loadFailover()); }, [run, loadFailover]);

  // Null is "not read yet", not "off" — a switch drawn off against an unread row would lie for a
  // frame and then jump.
  if (!policy) return <p className="env-empty">Reading this space's failover policy…</p>;

  const save = (next: FailoverPolicy) => run(() => setFailover(next));
  const place = (k: AgentKind, to: number) => {
    const chain = policy.chain.filter((x) => x !== k);
    chain.splice(Math.max(0, Math.min(to, chain.length)), 0, k);
    save({ ...policy, chain });
  };
  // `unknown` (the probe has not answered yet) is deliberately not "unavailable": labelling an engine
  // "not ready" on no evidence is worse than saying nothing for a second.
  const notReady = (k: AgentKind) => isBlocked(agentAvailability(k, agentProbe));
  const rest = SELECTABLE_AGENT_KINDS.filter((k) => !policy.chain.includes(k));
  // Appended at the end rather than inserted in the list's own order: the chain is an ORDER, and the
  // order someone adds in is the order they meant.
  const addItems: MenuItem[] = rest.map((k) => ({
    label: AGENT_META[k].label, noAgent: "failover engine",
    icon: <Icon name={AGENT_META[k].icon} size={16} colored />,
    detail: notReady(k) ? "Not ready on this Mac" : undefined,
    onSelect: () => save({ ...policy, chain: [...policy.chain, k] }),
  }));

  return (
    <section className="failover sp-failover">
      <div className="sp-card group">
        <div className="sp-set">
          <span className="txt">
            <span className="lbl">Retry a stalled turn</span>
            <span className="cap" title="A dropped connection or an overloaded provider is a turn that has not finished, not one that failed.">
              Waits and asks the same agent again, up to three times.
            </span>
          </span>
          <input type="checkbox" role="switch" className="switch" aria-label="Retry a stalled turn"
            checked={policy.retry} onChange={(e) => save({ ...policy, retry: e.target.checked })} />
        </div>
      </div>

      <div className="sp-card sp-pad sp-chain-card">
        <div className="sp-chain-head">
          <span className="lbl">Hand over to</span>
          <span className="cap">
            {policy.chain.length === 0
              ? "Nothing. When this space's agent hits its usage limit or cannot be reached, the turn stops and says so."
              : "Asked in this order. The conversation is carried across as text, with a briefing and the same files."}
          </span>
        </div>
        <ol className="sp-chain" aria-label="Hand over to, in order">
          {policy.chain.map((k, i) => (
            <ChainChip key={k} kind={k} pos={i} last={i === policy.chain.length - 1} notReady={notReady(k)} dragged={dragged === k}
                onDrag={setDragged} onDrop={() => { if (dragged && dragged !== k) place(dragged, i); setDragged(null); }}
                onMove={(to) => place(k, to)} onRemove={() => save({ ...policy, chain: policy.chain.filter((x) => x !== k) })} />
          ))}
          {rest.length > 0 && (
            <li className="sp-chain-add">
              <button ref={addRef} type="button" className="btn-quiet" aria-haspopup="menu" aria-expanded={adding}
                onClick={() => setAdding(true)}>
                <Icon name="add" size={14} />{policy.chain.length === 0 ? "Add an engine" : "Add"}
              </button>
            </li>
          )}
        </ol>
        {adding && <Menu anchorRef={addRef} label="Hand over to" onClose={() => setAdding(false)} items={addItems} />}
      </div>
    </section>
  );
}

function ChainChip({ kind, pos, last, notReady, dragged, onDrag, onDrop, onMove, onRemove }: {
  kind: AgentKind; pos: number; last: boolean; notReady: boolean; dragged: boolean;
  onDrag: (k: AgentKind | null) => void; onDrop: () => void; onMove: (to: number) => void; onRemove: () => void;
}) {
  const meta = AGENT_META[kind];
  const chip = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const items: MenuItem[] = [
    { label: "Ask earlier", disabled: pos === 0, onSelect: () => onMove(pos - 1) },
    { label: "Ask later", disabled: last, onSelect: () => onMove(pos + 1) },
    { kind: "separator" },
    { label: `Remove ${meta.label}`, danger: true, onSelect: onRemove },
  ];
  return (
    <li className="sp-chain-item" data-dragged={dragged || undefined} draggable
      onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; onDrag(kind); }}
      onDragEnd={() => onDrag(null)}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); onDrop(); }}>
      {pos > 0 && <span className="sp-chain-arrow" aria-hidden="true"><Icon name="arrowRight" size={14} /></span>}
      <button ref={chip} type="button" className="sp-chain-chip" aria-haspopup="menu" aria-expanded={open}
        aria-label={`${pos + 1}. ${meta.label}${notReady ? ", not ready" : ""}`}
        title="Drag to change the order, or click for more." onClick={() => setOpen(true)}>
        <span className="pos" aria-hidden="true">{pos + 1}</span>
        <Icon name={meta.icon} size={16} colored />
        <span className="nm">{meta.label}</span>
        {notReady && <span className="note">Not ready</span>}
      </button>
      {open && <Menu anchorRef={chip} label={meta.label} onClose={() => setOpen(false)} items={items} />}
    </li>
  );
}

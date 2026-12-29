import { Icon } from "@realm/ui";
import type { DriverOption } from "@realm/contracts";

/** Stop when idle, as the mockup draws it: what idle means, after how long, and a switch. `minutes`
 *  is null when it is off; turning it on again takes the driver's default. */
export function IdleStopRow({ option, minutes, onChange, disabled, changed }: {
  option: DriverOption; minutes: number | null; onChange: (minutes: number | null) => void; disabled?: string; changed?: boolean;
}) {
  const on = minutes !== null;
  const fallback = typeof option.default === "number" ? option.default : Number(option.choices?.[0]?.value ?? 30);
  return (
    <div className="cc-togrow">
      <span className="cc-tx">
        <span className="cc-nm">{option.label}{changed && <span className="cc-hint">· changed</span>}</span>
        <span className="cc-ln">{disabled ?? "No turn running or waiting on you, and no terminal busy. A session left open does not count."}</span>
      </span>
      {on && (
        <span className="cc-selwrap cc-mini">
          <select aria-label={`${option.label} after`} value={String(minutes)} disabled={disabled !== undefined} onChange={(e) => onChange(Number(e.target.value))}>
            {(option.choices ?? []).map((c) => <option key={c.value} value={c.value}>After {c.label}</option>)}
          </select>
          <Icon name="chevronDown" size={14} />
        </span>
      )}
      <input type="checkbox" role="switch" className="switch" aria-label={option.label} checked={on} disabled={disabled !== undefined}
        onChange={(e) => onChange(e.target.checked ? fallback : null)} />
    </div>
  );
}

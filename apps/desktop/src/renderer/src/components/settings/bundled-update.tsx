import type { Skill } from "@realm/contracts";
import { useState, type ReactNode } from "react";
import { useApp } from "../../state/store";
import { ConfirmSheet } from "../ConfirmSheet";
import type { MenuItem } from "../Menu";

export const NEWER_VERSION_NOTE = "Realm has a newer version.";

/** The ⋯ rows and the confirm for a bundled skill the person edited while Realm shipped a newer one.
 *  Nothing for any other skill. */
export function useBundledUpdate(spaceId: string, sk: Skill): { items: MenuItem[]; sheet: ReactNode } {
  const updateBundledSkill = useApp((s) => s.updateBundledSkill);
  const keepEditedSkill = useApp((s) => s.keepEditedSkill);
  const run = useApp((s) => s.run);
  const [confirming, setConfirming] = useState(false);
  if (!sk.updateAvailable) return { items: [], sheet: null };
  return {
    items: [
      { label: "Update to Realm’s version…", noAgent: "replaces an edited skill", onSelect: () => setConfirming(true) },
      { label: "Keep mine", onSelect: () => run(() => keepEditedSkill(spaceId, sk.id)) },
    ],
    sheet: confirming && (
      <ConfirmSheet title="Update to Realm’s version?" line={sk.name}
        body="Your copy moves to skills-replaced in Realm’s folder." confirmLabel="Update"
        onCancel={() => setConfirming(false)}
        onConfirm={() => { setConfirming(false); run(() => updateBundledSkill(spaceId, sk.id)); }} />
    ),
  };
}

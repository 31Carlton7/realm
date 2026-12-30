import { Icon } from "@realm/ui";
import { useCallback, useEffect, useState } from "react";
import { useApp } from "../../state/store";
import { PairPhone } from "../OnboardingExtras";
import { OnboardingGlyph as Glyph } from "../OnboardingGlyph";
import { phoneCardShown } from "./phone-card";

/** Whether Home draws the iPhone card, and the pairing it opens, which outlives the card while it is up. */
export function usePhoneCard() {
  const card = useApp((s) => s.phoneCard);
  const home = useApp((s) => s.home);
  const phones = useApp((s) => s.remote?.phones.length ?? 0);
  const setPhoneCard = useApp((s) => s.setPhoneCard);
  const refreshRemote = useApp((s) => s.refreshRemote);
  const run = useApp((s) => s.run);
  const [pairing, setPairing] = useState(false);
  const due = card?.at === "due";
  /* A phone paired from Settings, or before this window opened, ends the card as surely as one paired
     here: ask once whether there is one, and put the card away for good when there is. */
  useEffect(() => { if (due) run(() => refreshRemote()); }, [due, refreshRemote, run]);
  useEffect(() => { if (due && phones > 0 && !pairing) run(() => setPhoneCard({ at: "done" })); }, [due, phones, pairing, setPhoneCard, run]);
  return { shown: pairing || phoneCardShown({ card, home, phones }), pairing, setPairing };
}

/** Home's one quiet card after the first answer: pair an iPhone, one line, one button, and a way to
 *  put it away for good. It sits under the groups, so what needs an answer stays above it. */
export function PhoneCard({ pairing, setPairing }: { pairing: boolean; setPairing: (open: boolean) => void }) {
  const setPhoneCard = useApp((s) => s.setPhoneCard);
  const run = useApp((s) => s.run);
  const [paired, setPaired] = useState(false);
  const close = useCallback(() => {
    setPairing(false);
    if (paired) run(() => setPhoneCard({ at: "done" }));
  }, [paired, setPairing, setPhoneCard, run]);
  return (
    <section className="phone-card" aria-label="Pair an iPhone">
      <span className="phone-card-glyph"><Glyph name="SmartPhone01" size={20} /></span>
      <span className="phone-card-copy">
        <strong>Pair an iPhone</strong>
        <small>Follow sessions and reply from your phone.</small>
      </span>
      <button type="button" className="btn" onClick={() => setPairing(true)}>Pair…</button>
      <button type="button" className="icon-btn phone-card-close" aria-label="Don’t show again" title="Don’t show again"
        onClick={() => run(() => setPhoneCard({ at: "done" }))}>
        <Icon name="close" size={14} />
      </button>
      {pairing && <PairPhone onClose={close} paired={paired} onPaired={() => setPaired(true)} />}
    </section>
  );
}

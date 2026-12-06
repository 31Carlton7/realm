import { CLOUD_PROVIDER_LABEL, type CloudSpendProviderId } from "@realm/contracts";
import { ConfirmSheet } from "../../components/ConfirmSheet";

const SIGN_IN: Record<CloudSpendProviderId, string> = { gcp: "gcloud", aws: "aws", blaxel: "bl" };

/** Asks before deleting Realm's Keychain key for a provider. Usage ▸ Cloud and Settings ▸ Devices
 *  both show it, so the two say the same thing. */
export function DisconnectCloudSheet({ provider, onCancel, onConfirm }: { provider: CloudSpendProviderId; onCancel: () => void; onConfirm: () => void }) {
  const label = CLOUD_PROVIDER_LABEL[provider];
  return (
    <ConfirmSheet title={`Disconnect ${label}?`}
      line={`Deletes the realm-cloud-${provider} key from your Keychain, so Usage stops reading ${label} spend.`}
      body={`Your ${SIGN_IN[provider]} sign-in and your machines stay.`}
      confirmLabel="Disconnect" onCancel={onCancel} onConfirm={onConfirm} />
  );
}

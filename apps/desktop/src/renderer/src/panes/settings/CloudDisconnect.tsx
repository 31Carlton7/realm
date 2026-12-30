import { CLOUD_PROVIDER_LABEL, type CloudSpendProviderId } from "@realm/contracts";
import { ConfirmSheet } from "../../components/ConfirmSheet";

const SIGN_IN: Record<CloudSpendProviderId, string> = { gcp: "gcloud", aws: "aws", blaxel: "bl", azure: "az" };

/** Asks before deleting Realm's Keychain key for a provider. Usage ▸ Cloud and Settings ▸ Devices
 *  both show it, so the two say the same thing. */
export function DisconnectCloudSheet({ provider, keyName, onCancel, onConfirm }: {
  provider: CloudSpendProviderId; keyName: string; onCancel: () => void; onConfirm: () => void;
}) {
  const label = CLOUD_PROVIDER_LABEL[provider];
  return (
    <ConfirmSheet title={`Disconnect ${label}?`}
      line={`Deletes the ${keyName} key from your Keychain, so Usage stops reading ${label} spend.`}
      body={`Your ${SIGN_IN[provider]} sign-in and your machines stay.`}
      confirmLabel="Disconnect" onCancel={onCancel} onConfirm={onConfirm} />
  );
}

const SIGN_OUT: Record<CloudSpendProviderId, string> = {
  gcp: "Run gcloud auth revoke yourself to sign out of gcloud.",
  aws: "Remove its keys from ~/.aws yourself to sign out of aws.",
  blaxel: "Run bl logout yourself to sign out of bl.",
  azure: "Run az logout yourself to sign out of az.",
};

/** Asks before Realm stops using the account a CLI is signed in to, and deletes Realm's own key for
 *  the provider too where there is one (`keyName`). Says plainly that the CLI stays signed in. */
export function DisconnectAccountSheet({ provider, account, keyName, onCancel, onConfirm }: {
  provider: CloudSpendProviderId; account: string; keyName: string | null; onCancel: () => void; onConfirm: () => void;
}) {
  return (
    <ConfirmSheet title={`Disconnect ${CLOUD_PROVIDER_LABEL[provider]}?`}
      info="Machines on this account are hidden, not deleted. Reconnect brings them back."
      line={keyName
        ? `Realm stops using ${account} and deletes the ${keyName} key from your Keychain.`
        : `Realm stops using ${account}. Its machines are hidden, not deleted.`}
      body={`Your ${SIGN_IN[provider]} sign-in stays. ${SIGN_OUT[provider]}`}
      confirmLabel="Disconnect" onCancel={onCancel} onConfirm={onConfirm} />
  );
}

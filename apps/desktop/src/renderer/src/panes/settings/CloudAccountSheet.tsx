import { CLOUD_PROVIDER_LABEL, type CloudAccountAdd } from "@realm/contracts";
import { useState } from "react";
import { Radio } from "../../components/Radio";
import { Sheet } from "../../components/Sheet";
import type { CloudAddProvider } from "./cloud-add";

const CLI: Record<CloudAddProvider, string> = { gcp: "gcloud", aws: "aws", blaxel: "bl", azure: "az" };

/** AWS has no browser sign-in Realm can keep apart from ~/.aws, so it takes a key only. */
const BROWSER: Record<CloudAddProvider, boolean> = { gcp: true, aws: false, blaxel: true, azure: false };

/**
 * Adds a cloud account Realm stores itself: a browser sign-in through the provider's CLI, kept in a
 * folder of Realm's own, or a key, kept in the Keychain. Neither touches the CLI's own sign-in.
 */
export function CloudAccountSheet({ provider, onClose, onConfirm }: {
  provider: CloudAddProvider; onClose: () => void; onConfirm: (input: CloudAccountAdd) => void;
}) {
  const [method, setMethod] = useState<"browser" | "key">(BROWSER[provider] ? "browser" : "key");
  const [keyId, setKeyId] = useState("");
  const [secret, setSecret] = useState("");
  const [project, setProject] = useState("");
  const label = CLOUD_PROVIDER_LABEL[provider];
  const ready = method === "browser" || (secret.trim() !== "" && (provider === "gcp" || keyId.trim() !== ""));
  const submit = () => onConfirm({
    provider, method,
    ...(method === "key" ? { secret: secret.trim(), ...(provider === "gcp" ? {} : { keyId: keyId.trim() }) } : {}),
    ...(provider === "gcp" && project.trim() !== "" ? { project: project.trim() } : {}),
  });
  return (
    <Sheet title={`Add ${provider === "aws" ? "an" : "a"} ${label} account`} onClose={onClose} width={460} tone="confirm"
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="btn primary" disabled={!ready} onClick={submit}>
          {method === "browser" ? "Sign in in browser" : "Add account"}
        </button>
      </>}>
      <div className="confirm-stack">
        <p className="confirm-line">
          {method === "browser"
            ? `${CLI[provider]} opens your browser to sign in. Realm keeps the sign-in in a folder of its own, apart from yours.`
            : provider === "gcp"
              ? "Realm keeps the key in your Keychain. gcloud keeps a copy in a folder of Realm's own, apart from yours."
              : "Realm keeps the key in your Keychain and hands it to the CLI only for its own calls."}
        </p>
        {BROWSER[provider] && (
          <div className="field"><span>Sign in with</span>
            <div className="mcp-auth-choice" role="radiogroup" aria-label="Sign in with">
              <label><Radio name="cloud-account-method" checked={method === "browser"} onChange={() => setMethod("browser")} /> Browser</label>
              <label><Radio name="cloud-account-method" checked={method === "key"} onChange={() => setMethod("key")} />
                {provider === "gcp" ? " Service account key" : " API key"}</label>
            </div>
          </div>
        )}
        {method === "key" && provider === "gcp" && (
          <label className="field"><span>JSON key</span>
            <textarea aria-label="JSON key" rows={4} spellCheck={false} value={secret} onChange={(e) => setSecret(e.target.value)} />
          </label>
        )}
        {method === "key" && provider !== "gcp" && (
          <>
            <label className="field"><span>{provider === "aws" ? "Access key ID" : "Workspace"}</span>
              <input aria-label={provider === "aws" ? "Access key ID" : "Workspace"} spellCheck={false} value={keyId} onChange={(e) => setKeyId(e.target.value)} />
            </label>
            <label className="field"><span>{provider === "aws" ? "Secret access key" : "API key"}</span>
              <input type="password" aria-label={provider === "aws" ? "Secret access key" : "API key"} value={secret} onChange={(e) => setSecret(e.target.value)} />
            </label>
          </>
        )}
        {provider === "gcp" && (
          <label className="field"><span>{method === "key" ? "Project · The key's own when left empty" : "Project"}</span>
            <input aria-label="Project" spellCheck={false} value={project} onChange={(e) => setProject(e.target.value)} />
          </label>
        )}
      </div>
    </Sheet>
  );
}

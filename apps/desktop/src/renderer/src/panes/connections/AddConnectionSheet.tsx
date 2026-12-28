import { Icon } from "@realm/ui";
import { CONNECTORS, connectorById, connectorServerName, type Connector, type McpServer } from "@realm/contracts";
import { useState } from "react";
import { Sheet } from "../../components/Sheet";
import { ConnectionMark } from "./ConnectionMark";
import { addressUrl, looksLikeAddress } from "./connection-state";

/** One line under an app's name in the grid. */
const TAGLINE: Record<string, string> = {
  linear: "Issues", notion: "Docs and wikis", slack: "Channels and threads", github: "Repos and PRs",
  atlassian: "Jira and Confluence", figma: "Designs", "figma-desktop": "Desktop app",
  paper: "Designs", "paper-desktop": "Desktop app", sentry: "Errors",
};

/**
 * Add a connection: the apps Realm connects in one click, a search that also takes a server's
 * address, and "Your own server" for everything else. An app already added shows a tick and opens
 * its detail; the rest start their sign-in from here.
 */
export function AddConnectionSheet({ spaceName, servers, refused, onClose, onOpen, onConnect, onServer, onImport }: {
  spaceName: string; servers: readonly McpServer[]; refused: Readonly<Record<string, string | undefined>>;
  onClose: () => void; onOpen: (serverId: string) => void;
  onConnect: (c: Connector, addTo: "every" | "space") => void;
  /** Open the form for a server of one's own; `url` when an address was pasted. */
  onServer: (url: string | undefined, addTo: "every" | "space") => void;
  /** Open the list of servers the user's other tools are set up with. */
  onImport: (addTo: "every" | "space") => void;
}) {
  const [query, setQuery] = useState("");
  const [addTo, setAddTo] = useState<"every" | "space">("space");
  const q = query.trim();
  const address = looksLikeAddress(q);
  const tiles = CONNECTORS.filter((c) => !q || address || c.name.toLowerCase().includes(q.toLowerCase()));
  const refusedHere = CONNECTORS.filter((c) => refused[c.id] && !servers.some((s) => s.name === connectorServerName(c) && s.oauthStatus === "connected"));
  return (
    <Sheet bare title="Add a connection" onClose={onClose} width={640}>
      <div className="cx-sheet">
        <label className="cx-field">
          <Icon name="search" size={16} />
          <input aria-label="Search apps, or paste a server address" placeholder="Search apps, or paste a server address" value={query} autoFocus
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && address) onServer(addressUrl(q), addTo); }} />
        </label>
        {address && (
          <div className="cx-custom">
            <span className="tile"><Icon name="plug-01" size={16} /></span>
            <div className="b"><div className="n">{q}</div><div className="a">A server at this address. Realm works out how it signs in.</div></div>
            <button type="button" className="cx-btn" onClick={() => onServer(addressUrl(q), addTo)}>Add</button>
          </div>
        )}
        {tiles.length > 0 && <>
          <div className="lab">Popular</div>
          <div className="grid">
            {tiles.map((c) => {
              const row = servers.find((s) => s.name === connectorServerName(c));
              const added = row !== undefined && (c.oauth === "none" || row.oauthStatus === "connected");
              return (
                <button key={c.id} type="button" className="tilec" aria-label={added ? `${c.name}, added` : c.name}
                  onClick={() => (added && row ? onOpen(row.id) : onConnect(c, addTo))}>
                  <ConnectionMark icon={c.icon} size={32} />
                  <div><div className="n">{c.name.replace(" (desktop app)", " desktop")}</div><div className="a">{TAGLINE[c.id] ?? c.blurb}</div></div>
                  {added && <Icon name="check" size={16} className="added" />}
                </button>
              );
            })}
          </div>
        </>}
        {refusedHere.map((c) => {
          const desktop = c.desktop ? connectorById(c.desktop) : undefined;
          const offerDesktop = desktop && !servers.some((s) => s.name === connectorServerName(desktop));
          return (
            <p key={c.id} className="cx-note err" role="status">
              {refused[c.id]}
              {c.claudeAi && ` Claude sessions can use ${c.name} through claude.ai's own connector, connected in your claude.ai account settings.`}
              {offerDesktop && <> <button type="button" className="cx-btn" onClick={() => onConnect(desktop, addTo)}>Use {c.name} desktop app</button></>}
            </p>
          );
        })}
        <div className="lab">Something else</div>
        <div className="cx-custom">
          <span className="tile"><Icon name="plug-01" size={16} /></span>
          <div className="b"><div className="n">Your own server</div><div className="a">A URL or a command. Realm works out how it signs in.</div></div>
          <button type="button" className="cx-btn" onClick={() => onServer(undefined, addTo)}>Add</button>
        </div>
        <div className="cx-custom">
          <span className="tile"><Icon name="download" size={16} /></span>
          <div className="b"><div className="n">From your other tools</div><div className="a">The servers Claude Code, Codex, Cursor and others are set up with.</div></div>
          <button type="button" className="cx-btn" onClick={() => onImport(addTo)}>Review</button>
        </div>
        <div className="cx-addto">
          <div className="t">Add it to</div>
          <div className="seg" role="radiogroup" aria-label="Add it to">
            {([["every", "Every space"], ["space", spaceName]] as const).map(([id, label]) => (
              <label key={id} className="seg-opt" data-selected={addTo === id || undefined}>
                <input type="radio" name="cx-addto" className="visually-hidden" checked={addTo === id} onChange={() => setAddTo(id)} />{label}
              </label>
            ))}
          </div>
        </div>
      </div>
    </Sheet>
  );
}

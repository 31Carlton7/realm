import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { DESIGN_CONTEXT_MAX, connectorById, connectorServerName, figmaLink, type DesignFrame, type McpServer } from "@realm/contracts";
import { prefixedAttachmentName, tempAttachmentDir } from "@realm/contracts/src/temp-attachments";
import { RpcError } from "../store/rows";

/** The tools a frame is read with, as Figma's desktop server names them. */
export const FRAME_TOOLS = ["get_metadata", "get_screenshot", "get_design_context"] as const;

export type DesignFrameDeps = {
  /** The space's servers, as `mcp.list` reports them. */
  servers: readonly McpServer[];
  /** `McpHub.call`. */
  call(serverId: string, tool: string, args: unknown): Promise<CallToolResult>;
  /** Realm's home, for the attachments folder the screenshot is written to. */
  home: string;
};

const say = (sentence: string) => new RpcError("DESIGN_FRAME", sentence);
const textOf = (r: CallToolResult): string => r.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n").trim();

/** A tool's own failure as a sentence Realm writes: nothing selected, a node the open file does not have. */
function failure(r: CallToolResult, selection: boolean): RpcError {
  const said = textOf(r);
  if (selection && /select/i.test(said)) return say("Nothing is selected in Figma. Select a frame and try again.");
  if (!selection && /not (be )?found|no node|does not exist|invalid node/i.test(said)) {
    return say("That frame isn't in the file open in Figma. Open its file in the Figma app and try again.");
  }
  return say(`Figma couldn't read the frame${said ? `: ${said}` : "."}`);
}

/** The frame's name and id off `get_metadata`'s outline, whose first element is the node asked for. */
function outlineHead(xml: string): { name: string | null; nodeId: string | null; width: number | null } {
  const head = /<[a-z-]+\b([^>]*)>/i.exec(xml)?.[1] ?? "";
  const attr = (key: string) => new RegExp(`\\b${key}="([^"]*)"`).exec(head)?.[1] ?? null;
  const width = Number(attr("width"));
  return { name: attr("name"), nodeId: attr("id"), width: width > 0 ? width : null };
}

/**
 * A Figma frame read through the space's Figma desktop server: by a pasted link's node, or the Figma
 * app's selection. Its screenshot is written to the attachments folder, so an ask can hand the agent
 * the same picture the row shows. Every failure is a sentence for the Design tab.
 */
export async function readDesignFrame(d: DesignFrameDeps, input: { link: string } | { selection: true }): Promise<DesignFrame> {
  const desktop = connectorById("figma-desktop")!;
  const server = d.servers.find((s) => s.name === connectorServerName(desktop) && s.enabled);
  if (!server) throw say("Connect Figma desktop to bring a frame in.");
  const off = FRAME_TOOLS.filter((t) => server.allowedTools !== null && !server.allowedTools.includes(t));
  if (off.length) throw say(`Figma desktop's ${off.join(" and ")} ${off.length === 1 ? "is" : "are"} turned off in this space's tools.`);

  const selection = "selection" in input;
  const link = selection ? null : figmaLink(input.link);
  if (!selection && !link) throw say("That isn't a Figma link. Copy a frame's link in Figma with Copy link to selection.");
  if (link && !link.nodeId) throw say("That link is to a whole file. Copy a frame's link in Figma with Copy link to selection.");

  const args = link ? { nodeId: link.nodeId } : {};
  const call = async (tool: (typeof FRAME_TOOLS)[number]) => {
    let r: CallToolResult;
    try { r = await d.call(server.id, tool, args); }
    catch (error) { throw say(error instanceof Error ? error.message : String(error)); }
    if (r.isError) throw failure(r, selection);
    return r;
  };
  // The outline first: it is the cheapest call, and the one that says whether the node is there at all.
  const outline = outlineHead(textOf(await call("get_metadata")));
  const [shot, context] = await Promise.all([call("get_screenshot"), call("get_design_context")]);

  const picture = shot.content.find((c) => c.type === "image");
  let image: DesignFrame["image"] = null;
  const name = outline.name || link?.file || "Figma selection";
  if (picture?.type === "image") {
    const dir = tempAttachmentDir(d.home);
    await mkdir(dir, { recursive: true });
    const ext = picture.mimeType === "image/jpeg" ? "jpg" : "png";
    const path = join(dir, prefixedAttachmentName(`${name}.${ext}`.replace(/[/\\:]/g, "-")));
    await writeFile(path, Buffer.from(picture.data, "base64"));
    image = { path, mime: picture.mimeType };
  }
  const code = textOf(context);
  return {
    link: link?.url ?? null,
    name,
    file: link?.file ?? null,
    nodeId: outline.nodeId ?? link?.nodeId ?? null,
    image,
    thumbnail: picture?.type === "image" ? `data:${picture.mimeType};base64,${picture.data}` : null,
    context: code ? code.slice(0, DESIGN_CONTEXT_MAX) : null,
    width: outline.width,
  };
}

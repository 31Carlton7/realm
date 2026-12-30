import { startMcpStub, stopMcpStub } from "./mcp-stub.mjs";

/** Paper Desktop's MCP port, which the stub stands in on. */
export const PAPER_PORT = 29979;

/** The stub server on Paper Desktop's port (`mcp-stub.mjs`), serving one tool. */
export function startPaperStub(scratch) {
  return startMcpStub(scratch, { name: "paper", port: PAPER_PORT,
    tools: [{ name: "get_basic_info", description: "The file Paper Desktop has open.", inputSchema: { type: "object" } }] });
}

/** Stops the stub and frees its port. */
export function stopPaperStub(stub) {
  stopMcpStub(stub);
}

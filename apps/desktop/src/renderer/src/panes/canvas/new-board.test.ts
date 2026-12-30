import { describe, expect, it, vi } from "vitest";
import type { DocumentEntry } from "@realm/contracts";

vi.mock("../../rpc/client", async (real) => ({
  ...(await real<typeof import("../../rpc/client")>()),
  rpc: () => ({ call: async () => ({ rev: 1, cards: [], inverse: null, conflict: null }) }),
}));

import { RpcError } from "../../rpc/client";
import { createBoard } from "./new-board";

const none = async (): Promise<DocumentEntry[]> => [];

describe("createBoard", () => {
  it("goes on when the boards folder appeared since the list was read", async () => {
    const made: string[] = [];
    const createFolder = async (p: string) => {
      if (p === "boards") throw new RpcError("EXISTS", "boards already exists");
      made.push(p);
    };
    await expect(createBoard("s1", "/space", { list: none, createFolder })).resolves.toBe("boards/Untitled board.board");
    expect(made).toEqual(["boards/Untitled board.board"]);
  });

  it("shows any other failure to make the boards folder as it is", async () => {
    const createFolder = async (p: string) => {
      if (p === "boards") throw new RpcError("DENIED", "boards: permission denied");
    };
    await expect(createBoard("s1", "/space", { list: none, createFolder })).rejects.toThrow("boards: permission denied");
  });
});

import { freeFileName, type DocumentEntry } from "@realm/contracts";
import { rpc, RpcError } from "../../rpc/client";

export const BOARDS_FOLDER = "boards";
export const NEW_BOARD_STEM = "Untitled board";

export type NewBoardDeps = {
  list: (dir: string) => Promise<DocumentEntry[]>;
  createFolder: (path: string) => Promise<unknown>;
};

/**
 * A new, empty board under `boards/` in the documents' folder: its folder, then its board.json written
 * by the board service as its first change, so the folder is a board from the moment it exists. The
 * documents' `createFile` refuses boards, and the board service opens only a folder that is there, so
 * the folder is made as any folder in the pane is. Answers with the board's path in that folder.
 */
export async function createBoard(spaceId: string, root: string, d: NewBoardDeps): Promise<string> {
  const top = await d.list("").catch(() => [] as DocumentEntry[]);
  // A boards folder made since the list was read is the folder wanted; any other failure is the person's to see.
  if (!top.some((e) => e.isDir && e.name === BOARDS_FOLDER)) {
    await d.createFolder(BOARDS_FOLDER).catch((e) => { if (!(e instanceof RpcError && e.code === "EXISTS")) throw e; });
  }
  const there = await d.list(BOARDS_FOLDER).catch(() => [] as DocumentEntry[]);
  const path = `${BOARDS_FOLDER}/${freeFileName(NEW_BOARD_STEM, "board", there.map((e) => e.name))}`;
  await d.createFolder(path);
  await rpc().call("canvas.apply", {
    spaceId, board: `${root.replace(/\/$/, "")}/${path}`, by: "you",
    op: { op: "board.set", title: NEW_BOARD_STEM },
  });
  return path;
}

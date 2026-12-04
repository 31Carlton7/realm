import type { FakeScript } from "@realm/adapters";

/**
 * The scripted agent's file-making turns, for the file cards (F14a) and anyone developing them
 * offline. "make the launch files" writes a video, a PDF, a page and 40 small support files and says
 * where the video is; "make the report" writes a PDF and names it in a `realm-file` fence.
 */
const write = (path: string, content: string) =>
  ({ kind: "tool", name: "Write", apply: true, result: `File created successfully at: ${path}`, input: { file_path: path, content } }) as const;

export const FAKE_FILE_SCRIPT: FakeScript = [{
  on: "make the launch files", emit: [
    write("launch/launch-teaser.mp4", "not a real video, a stand-in that is 1.7 MB in the mockup\n".repeat(40)),
    write("launch/press-kit.pdf", "%PDF-1.4\n% a stand-in press kit\n".repeat(20)),
    write("launch/index.html", "<!doctype html><title>Launch</title><h1>Launch</h1>\n".repeat(8)),
    ...Array.from({ length: 37 }, (_, i) => write(`launch/assets/asset-${String(i + 1).padStart(2, "0")}.js`, `export const asset${i + 1} = ${i + 1};\n`)),
    { kind: "text", text: "The teaser is ready for review. The launch page builds clean, and the press kit includes the approved quotes." },
  ],
}, {
  on: "make the report", emit: [
    write("out/review-notes.pdf", "%PDF-1.4\n% a stand-in report\n".repeat(30)),
    { kind: "text", text: "The review notes are ready:\n\n```realm-file\nout/review-notes.pdf\nout/not-written-yet.mp4\n```\n" },
  ],
}];

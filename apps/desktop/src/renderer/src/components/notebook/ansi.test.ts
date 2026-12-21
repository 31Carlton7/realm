import { describe, expect, it } from "vitest";
import { ansiToSpans } from "./ansi";

const esc = (codes: string) => `\x1b[${codes}m`;

describe("ansiToSpans", () => {
  it("returns text with no escapes whole", () => {
    expect(ansiToSpans("plain [1] text")).toEqual([{ text: "plain [1] text" }]);
    expect(ansiToSpans("")).toEqual([]);
  });

  it("colours the sixteen foreground and background", () => {
    expect(ansiToSpans(`${esc("31")}red${esc("39")} ${esc("44")}on blue${esc("49")}`)).toEqual([
      { text: "red", fg: 1 }, { text: " " }, { text: "on blue", bg: 4 },
    ]);
    expect(ansiToSpans(`${esc("92")}bright${esc("0;107")}ground`)).toEqual([{ text: "bright", fg: 10 }, { text: "ground", bg: 15 }]);
  });

  it("turns bold on and off, and resets everything", () => {
    expect(ansiToSpans(`${esc("1;32")}a${esc("22")}b${esc("0")}c${esc("1;33")}d${esc("")}e`)).toEqual([
      { text: "a", fg: 2, bold: true }, { text: "b", fg: 2 }, { text: "c" }, { text: "d", fg: 3, bold: true }, { text: "e" },
    ]);
  });

  it("draws 256-colour and truecolour as given", () => {
    expect(ansiToSpans(`${esc("38;5;9")}a${esc("38;5;196")}b${esc("48;5;244")}c`)).toEqual([
      { text: "a", fg: 9 }, { text: "b", fg: "#ff0000" }, { text: "c", fg: "#ff0000", bg: "#808080" },
    ]);
    expect(ansiToSpans(`${esc("38;2;18;52;86;1")}a${esc("48;2;1;2")}b`)).toEqual([{ text: "ab", fg: "#123456", bold: true }]);
  });

  it("strips cursor moves, erases and OSC", () => {
    expect(ansiToSpans("one\x1b[2K\x1b[1Atwo\x1b]0;title\x07three\x1b]8;;http://x\x1b\\link")).toEqual([{ text: "onetwothreelink" }]);
  });

  it("reads an IPython traceback line", () => {
    expect(ansiToSpans("\x1b[0;31mZeroDivisionError\x1b[0m: division by zero")).toEqual([
      { text: "ZeroDivisionError", fg: 1 }, { text: ": division by zero" },
    ]);
  });
});

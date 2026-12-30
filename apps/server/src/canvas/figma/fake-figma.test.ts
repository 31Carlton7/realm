import { describe, expect, it } from "vitest";
import { fakeFigma } from "./fake-figma";

describe("a fake Figma for live checks", () => {
  it("is used only by a server booted as a harness", () => {
    expect(fakeFigma({ REALM_FAKE_FIGMA: "http://127.0.0.1:4100" }, "/scratch")).toBeNull();
    expect(fakeFigma({ REALM_ENABLE_FAKE_AGENT: "0", REALM_FAKE_FIGMA: "http://127.0.0.1:4100" }, "/scratch")).toBeNull();
    expect(fakeFigma({ REALM_ENABLE_FAKE_AGENT: "1" }, "/scratch")).toBeNull();
    expect(fakeFigma({ REALM_ENABLE_FAKE_AGENT: "1", REALM_FAKE_FIGMA: "http://127.0.0.1:4100/" }, "/scratch")?.api).toBe("http://127.0.0.1:4100");
  });

  it("is refused anywhere but this Mac, and its pictures come from loopback alone", () => {
    expect(() => fakeFigma({ REALM_ENABLE_FAKE_AGENT: "1", REALM_FAKE_FIGMA: "http://figma.example:80" }, "/scratch")).toThrow(/not an http address on this Mac/);
    expect(() => fakeFigma({ REALM_ENABLE_FAKE_AGENT: "1", REALM_FAKE_FIGMA: "https://127.0.0.1:4100" }, "/scratch")).toThrow();
    const fake = fakeFigma({ REALM_ENABLE_FAKE_AGENT: "1", REALM_FAKE_FIGMA: "http://localhost:4100" }, "/scratch")!;
    expect(fake.pictures.allowAddress!("127.0.0.1", "localhost")).toBe(true);
    expect(fake.pictures.allowAddress!("10.0.0.2", "figma-alpha-api.s3.us-west-2.amazonaws.com")).toBe(false);
  });
});

// @vitest-environment jsdom
import { createRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SearchField } from "./SearchField";

describe("SearchField", () => {
  it("is a compact box holding the magnifier and the field, with the caller's class on the box", () => {
    render(<SearchField aria-label="Find" placeholder="Find" className="settings-search" />);
    const input = screen.getByRole("searchbox", { name: "Find" });
    const box = input.parentElement!;
    expect(box.tagName).toBe("LABEL");
    expect(box.className).toBe("search-field settings-search");
    expect(box.getAttribute("data-size")).toBe("compact");
    expect(box.querySelector(".search-field-glyph")).not.toBeNull();
    expect(input.className).toBe("search-field-input");
    expect(box.querySelector("kbd")).toBeNull();
  });

  it("takes the tall rung, draws its chord as a key, and forwards its ref and onChange", () => {
    const onChange = vi.fn();
    const ref = createRef<HTMLInputElement>();
    render(<SearchField ref={ref} size="tall" shortcut="⌘F" aria-label="Find" onChange={onChange} />);
    const input = screen.getByRole("searchbox");
    expect(input.parentElement!.getAttribute("data-size")).toBe("tall");
    expect(input.parentElement!.querySelector("kbd")!.textContent).toBe("⌘F");
    expect(ref.current).toBe(input);
    fireEvent.change(input, { target: { value: "x" } });
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

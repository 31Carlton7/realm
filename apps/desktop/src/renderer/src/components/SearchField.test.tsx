// @vitest-environment jsdom
import { createRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SearchField } from "./SearchField";

describe("SearchField", () => {
  it("is a compact search input by default and keeps the caller's class", () => {
    render(<SearchField aria-label="Find" placeholder="Find" className="settings-search" />);
    const input = screen.getByRole("searchbox", { name: "Find" });
    expect(input.className).toBe("search-field settings-search");
    expect(input.getAttribute("data-size")).toBe("compact");
  });

  it("takes the tall rung and forwards its ref and onChange", () => {
    const onChange = vi.fn();
    const ref = createRef<HTMLInputElement>();
    render(<SearchField ref={ref} size="tall" aria-label="Find" onChange={onChange} />);
    const input = screen.getByRole("searchbox");
    expect(input.getAttribute("data-size")).toBe("tall");
    expect(ref.current).toBe(input);
    fireEvent.change(input, { target: { value: "x" } });
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

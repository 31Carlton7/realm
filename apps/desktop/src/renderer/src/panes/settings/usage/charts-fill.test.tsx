import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LineChart, PlotFills, StackedColumns } from "./Charts";

/** Every live observer, so a test can say what the layout measured. */
const observers = new Set<ResizeObserverCallback>();

beforeEach(() => {
  observers.clear();
  vi.stubGlobal("ResizeObserver", class {
    constructor(private cb: ResizeObserverCallback) {}
    observe() { observers.add(this.cb); }
    unobserve() {}
    disconnect() { observers.delete(this.cb); }
  });
});
afterEach(() => vi.unstubAllGlobals());

const measure = (width: number, height: number) => act(() => {
  for (const cb of [...observers]) cb([{ contentRect: { width, height } } as ResizeObserverEntry], {} as ResizeObserver);
});

const series = [{ key: "0", label: "Site", colorIndex: 0, values: [32, 41, 58] }];
const labels = ["W1", "W2", "W3"];
const charts = {
  columns: <StackedColumns labels={labels} series={series} format={String} label="Sign-ups" minWidth={240} />,
  lines: <LineChart labels={labels} series={series} format={String} label="Sign-ups" minWidth={240} />,
};
const viewBox = (el: HTMLElement) => el.querySelector(".chart")!.getAttribute("viewBox");

describe.each(Object.entries(charts))("the height of a chart's plot: %s", (_, chart) => {
  it("is its own 240px, whatever its wrapper measures", () => {
    const { container } = render(chart);
    measure(384, 180);
    expect(viewBox(container)).toBe("0 0 384 240");
  });

  it("is the height it is given where charts fill, down to a floor", () => {
    const { container } = render(<PlotFills.Provider value={true}>{chart}</PlotFills.Provider>);
    measure(384, 180);
    expect(viewBox(container)).toBe("0 0 384 180");
    measure(384, 40);
    expect(viewBox(container)).toBe("0 0 384 120");
  });
});

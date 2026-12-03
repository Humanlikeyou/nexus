import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { MetricReading } from "../../src-console/lib/mindBodyDeep";
import { DeltaBar } from "../../src-console/screens/MindBodyCharts";

const reading = (key: string, unit: string, value: number | null, mean: number | null, z: number | null = null) => ({
  def: { key, label: key.toUpperCase(), unit, format: (v: number) => `${v}${unit}` },
  value, base: mean === null ? null : { mean, sd: 1 }, delta: null, z,
}) as unknown as MetricReading;

describe("DeltaBar", () => {
  it("draws nothing without a z score", () => {
    const { container } = render(<DeltaBar reading={reading("hrv", "ms", 1, 1, null)} />);
    expect(container.querySelector(".mb-delta__fill")).toBeNull();
  });
  it("fills to the right above usual, to the left below, and caps at 2.5 sd", () => {
    const up = render(<DeltaBar reading={reading("hrv", "ms", 1, 1, 1.25)} />);
    const fill = up.container.querySelector<HTMLElement>(".mb-delta__fill")!;
    expect(fill.dataset.side).toBe("right");
    expect(fill.style.width).toBe("25%");
    const down = render(<DeltaBar reading={reading("hrv", "ms", 1, 1, -9)} />);
    const low = down.container.querySelector<HTMLElement>(".mb-delta__fill")!;
    expect(low.dataset.side).toBe("left");
    expect(low.style.width).toBe("50%");
  });
});

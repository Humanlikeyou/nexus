import { render, screen } from "@testing-library/react";
import { Heart } from "lucide-react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { TrendsTab } from "./InsightsR7";

const day = (m: number, d: number) => new Date(Date.UTC(2026, m, d)).toISOString().slice(0, 10);
const recent = (key: string) => ({ key, points: Array.from({ length: 40 }, (_, i) => ({ day: day(9, 1 + i), value: 50 + (i % 9) })) });
// Real store 2026-12-09: SpO₂ has daily values only through 2026-05-26 (WHOOP cloud history); NOOP doesn't score it since.
const spo2Old = { key: "spo2", points: Array.from({ length: 10 }, (_, i) => ({ day: day(4, 17 + i), value: 96 })) };

beforeEach(() => {
  invoke.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  invoke.mockImplementation(async (_c: string, a?: { args?: { key: string } }) => {
    const key = a?.args?.key;
    if (!key) throw new Error("not mocked");
    if (key === "spo2") return spo2Old;
    if (key === "steps") return { key, points: [] };
    return recent(key);
  });
});

describe("Insights › Trends metric list", () => {
  it("a metric whose readings all fall before the range names its last day; one with none says No readings", async () => {
    render(<TrendsTab days={[]} insights={[]} insightIcon={() => Heart} />);
    await screen.findByRole("img", { name: /^Recovery, last 30 days/ });
    expect(screen.getByRole("button", { name: /^Blood oxygen\s*Last May 26/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Steps\s*No readings/ })).toBeInTheDocument();
  });
});

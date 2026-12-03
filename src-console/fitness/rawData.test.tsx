import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import type { RawExport, RawFrames_Serialize } from "../bindings.gen";
import { RawDataCard } from "./RawDataCard";
import { hasRaw, MOTION_NOTE, motionLine, RAW_EMPTY, RAW_LIVE_NOTE, rawExportName, rawFigures, rawSavedMessage, sizeLabel } from "./rawDataModel";
// @ts-expect-error vite ?raw import (no ambient type in this project; same as helpCopy.test.tsx)
import viewRaw from "../settings/HealthDataView.tsx?raw";

const view = viewRaw as string;
const T = Date.parse("2026-12-03T10:00:00+09:00") / 1000;
const frames = (over: Partial<RawFrames_Serialize> = {}): RawFrames_Serialize => ({ batches: 3, frames: 1200, bytes: 2_400_000, firstTs: T - 7200, lastTs: T, lastCapturedAt: T + 60, export: null, ...over });
const exp = (over: Partial<RawExport> = {}): RawExport => ({ csv: "batch_id\nb1\n", batches: 2, frames: 800, bytes: 1_600_000, fromTs: T - 900, toTs: T, coveredTo: T, truncated: false, ...over });

beforeEach(() => invoke.mockReset());

describe("Raw data collector model (NOOP #21)", () => {
  it("says plainly whether rawBatch has data", () => {
    expect(hasRaw(frames())).toBe(true);
    expect(hasRaw(frames({ batches: 0, lastTs: null }))).toBe(false);
    expect(hasRaw(null)).toBe(false);
    const f = rawFigures(frames());
    expect(f.map((x) => x.label)).toEqual(["Batches", "Frames", "Size", "Covers"]);
    expect(f[1].value).toBe("1,200");
    expect(f[2].value).toBe("2.4 MB");
    expect(f[3].value).toMatch(/08:00 JST to .*10:00 JST/);
  });

  it("sizes never show NaN or negatives", () => {
    expect(sizeLabel(null)).toBe("0 B");
    expect(sizeLabel(Number.NaN)).toBe("0 B");
    expect(sizeLabel(512)).toBe("512 B");
    expect(sizeLabel(4_200)).toBe("4 KB");
  });

  it("names the file by the Tokyo time the window ends", () => {
    expect(rawExportName(exp(), "60")).toBe("amara-raw-2026-12-03-1000-60min.csv");
  });

  it("a cut-short export says where it stopped", () => {
    expect(rawSavedMessage("/tmp/a.csv", exp())).toBe("Saved to /tmp/a.csv · 2 batches, 1.6 MB of frames.");
    const cut = rawSavedMessage("/tmp/a.csv", exp({ truncated: true, batches: 1, coveredTo: T - 300 }));
    expect(cut).toMatch(/1 batch, .*The 6 MB limit stopped it at .*09:55 JST; pick a shorter window/);
  });
});

describe("Raw data collector card", () => {
  it("appears once, in Checks and strap-only controls beside the Test Centre", () => {
    expect(view.match(/<RawDataCard \/>/g)).toHaveLength(1);
    const more = view.slice(view.indexOf('<More label="Checks and strap-only controls">'));
    expect(more.indexOf("<TestCentreCard />")).toBeLessThan(more.indexOf("<RawDataCard />"));
  });

  it("with no raw frames it says so, offers no export and starts nothing", async () => {
    invoke.mockImplementation((cmd: string) => Promise.resolve(cmd === "noop_raw_frames" ? frames({ batches: 0, frames: 0, bytes: 0, firstTs: null, lastTs: null, lastCapturedAt: null }) : null));
    render(<RawDataCard />);
    expect(await screen.findByText(RAW_EMPTY)).toBeInTheDocument();
    expect(screen.getByText("No raw frames")).toBeInTheDocument();
    expect(screen.getByText(RAW_LIVE_NOTE)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /export csv/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /record|capture|start/i })).toBeNull();
    expect(invoke.mock.calls.map((c) => c[0]).filter((c) => c !== "whoop_sync_status")).toEqual(["noop_raw_frames"]);
    expect(invoke.mock.calls.find((c) => c[0] === "noop_raw_frames")?.[1]).toEqual({ minutes: null });
  });

  it("exports only when asked, for the chosen bounded window, through the save dialog", async () => {
    invoke.mockImplementation((cmd: string, a?: { minutes?: number | null }) => {
      if (cmd === "noop_raw_frames") return Promise.resolve(a?.minutes ? frames({ export: exp() }) : frames());
      if (cmd === "noop_save_csv") return Promise.resolve("/Users/me/raw.csv");
      return Promise.resolve(null);
    });
    render(<RawDataCard />);
    expect(await screen.findByText("Has raw frames")).toBeInTheDocument();
    expect(invoke.mock.calls.filter((c) => c[0] === "noop_raw_frames")).toHaveLength(1);
    fireEvent.click(screen.getByRole("radio", { name: "1 hour" }));
    fireEvent.click(screen.getByRole("button", { name: /export csv/i }));
    expect(await screen.findByText("Saved to /Users/me/raw.csv · 2 batches, 1.6 MB of frames.")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("noop_raw_frames", { minutes: 60 }, undefined);
    expect(invoke).toHaveBeenCalledWith("noop_save_csv", { name: "amara-raw-2026-12-03-1000-60min.csv", text: "batch_id\nb1\n" }, undefined);
  });

  it("a failed export reads as friendly text", async () => {
    invoke.mockImplementation((cmd: string, a?: { minutes?: number | null }) => (cmd === "noop_raw_frames" ? (a?.minutes ? Promise.reject("That export is too big.") : Promise.resolve(frames())) : Promise.resolve(null)));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    render(<RawDataCard />);
    fireEvent.click(await screen.findByRole("button", { name: /export csv/i }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/\S/));
    expect(screen.getByRole("status").textContent).not.toMatch(/undefined|Error:|panicked/);
  });

  it("motion recording: hidden unless Amara is connected; bounded and started only by the button", async () => {
    const st = { state: "live", amaraOwns: true, enabled: true, motionUntil: null as number | null, motionFrames: 0 };
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "noop_raw_frames") return Promise.resolve(frames());
      if (cmd === "whoop_sync_status") return Promise.resolve({ ...st });
      if (cmd === "whoop_strap") { st.motionUntil = Date.now() / 1000 + 60; return Promise.resolve({ message: "Recording motion. It stops by itself at the end.", name: null, firmware: null, flags: [], flagsComplete: false, rawHex: null }); }
      return Promise.resolve(null);
    });
    render(<RawDataCard />);
    expect(await screen.findByText(MOTION_NOTE)).toBeInTheDocument();
    expect(invoke.mock.calls.map((c) => c[0])).not.toContain("whoop_strap");
    fireEvent.click(screen.getByRole("button", { name: "Record motion" }));
    expect(await screen.findByText("Recording motion. It stops by itself at the end.")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("whoop_strap", { action: { kind: "recordMotion", seconds: 60 } }, undefined);
    expect(await screen.findByRole("button", { name: "Stop now" })).toBeInTheDocument();
  });
});

describe("motion recording line", () => {
  it("counts frames and time left, and is empty when idle", () => {
    expect(motionLine({ motionUntil: 1_000_042, motionFrames: 1234 }, 1_000_000)).toBe("Recording · 1,234 frames · stops in 0:42");
    expect(motionLine({ motionUntil: 999_000, motionFrames: 0 }, 1_000_000)).toBe("Recording · 0 frames · stops in 0:00");
    expect(motionLine({ motionUntil: null, motionFrames: 0 }, 1)).toBeNull();
    expect(motionLine(null, 1)).toBeNull();
  });
});

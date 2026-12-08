import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { holdBoxes, parseStartState, reverseHoldMap, shortId } from "../src/scene";
import { describeStatus } from "../src/api";
import { mockBeta } from "../mock/planner";
import type { AnalysisStatus } from "../src/types";

describe("holdBoxes", () => {
  it("uses each hold's first observation box and sorts large boxes first", () => {
    const analysis = {
      id: "a", mode: "2d", status: "succeeded", image: { width: 100, height: 50 },
      scene: {
        schema_version: "5.0", analysis_mode: "2d", units: "normalized_image", up_axis: null,
        holds: [
          { id: "small", position: [0.1, 0.1], observation_ids: ["o1"], object_kind: "hold" },
          { id: "big", position: [0.5, 0.5], observation_ids: ["o2"], object_kind: "volume" },
          { id: "nobox", position: [0.2, 0.4], observation_ids: [] },
          { id: "unmapped", position: null, observation_ids: [] },
        ],
        observations: [{ id: "o1", bbox_xyxy: [5, 2, 15, 8] }, { id: "o2", bbox_xyxy: [20, 10, 80, 40] }],
      },
    } as unknown as AnalysisStatus;
    const boxes = holdBoxes(analysis);
    expect(boxes.map((b) => b.id)).toEqual(["big", "nobox", "small"]);
    expect(boxes[0]).toMatchObject({ kind: "volume", cx: 50, cy: 25 });
    expect(boxes[1]).toMatchObject({ x1: 8, y1: 8, x2: 32, y2: 32 });
  });
});

describe("planner start state", () => {
  it("uses the planner's short labels", () => {
    expect(shortId("yellow_v3_holds.005")).toBe("005");
    expect(shortId("hold_4983a8d0acac")).toBe("d0acac");
  });
  it("maps unambiguous short labels to hold IDs", () => {
    const ids = ["route.005", "route.002", "route.001"];
    expect(parseStartState("LH 005 RH 005 LF 002 RF 001", ids)).toEqual({ LH: "route.005", RH: "route.005", LF: "route.002", RF: "route.001" });
  });
  it("gives up on ambiguous labels", () => {
    expect(parseStartState("LH 005 RH 005", ["a.005", "b.005"])).toBeNull();
  });
  it("keeps the first 2D hold for a 3D hold", () => {
    const map = reverseHoldMap([
      { frontal_hold_id: "f1", hold_id: "h", method: "box", iou: 0.9 },
      { frontal_hold_id: "f2", hold_id: "h", method: "projection", iou: null },
    ]);
    expect(map.get("h")).toBe("f1");
  });
});

describe("errors", () => {
  it("explains a too-large upload", () => {
    expect(describeStatus(413, "Upload exceeds the configured limit", "Close-up upload")).toMatch(/200 MiB/);
  });
});

describe("mock planner", () => {
  it("climbs the wall C yellow route to a matched finish", () => {
    const fixture = JSON.parse(readFileSync(new URL("../mock/fixtures/wall.json", import.meta.url), "utf-8"));
    const holds = fixture.scene3d.holds.filter((h: { id: string }) => h.id.startsWith("yellow"));
    const beta = mockBeta({ ...fixture.scene3d, holds, start_hold_ids: ["yellow_v3_holds.005"], top_hold_id: "yellow_v3_holds.013" });
    const moves = beta.betas[0].moves as { limbs: string[]; to_hold: string }[];
    const last = moves.filter((m) => m.limbs[0].endsWith("H")).slice(-2);
    expect(last.map((m) => m.to_hold)).toEqual(["yellow_v3_holds.013", "yellow_v3_holds.013"]);
  });
});

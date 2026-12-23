// Tests for the route library (server/library): saving, listing, loading and deleting routes, that
// a failed or interrupted save leaves no partial route, that IDs and paths are safe, and the
// planner's own route check through library_tools.py. Every test works in its own temporary
// folder with small made-up data; nothing touches the app's library/.
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  LibraryError, newRouteId, photoExtension, ROUTE_ID, RouteLibrary, safeFileName, STALE_SESSION_MS,
} from "../server/library/store";
import { parseSaveRequest, saveRoute, thumbnailBox, type SaveDeps, type SaveRequest, type WallApi } from "../server/library/save";
import { checkRoute, makeThumbnail, type ToolConfig } from "../server/library/tools";

const ID_2D = "11111111-1111-4111-8111-111111111111";
const ID_3D = "22222222-2222-4222-8222-222222222222";

/**
 * A minimal schema 5.0 route JSON with two holds that passes the planner's check.
 *
 * @returns The route.
 */
function plannerRoute() {
  const hold = (id: string, y: number, start: boolean, top: boolean) => ({
    id, position: [0, y, 0], height_m: y, facing: null, wall_normal: [0, 0, 1], wall_angle_deg: 0, wall_kind: "vertical",
    protrusion_m: 0.05, footprint_m: [0.1, 0.08], grip_area_m2: null, slope_deg: null, incut_angle_deg: null, edge_depth_m: null,
    two_hands: null, mean_color: [40, 90, 220], is_start: start, is_top: top, flags: ["grip_surface_metrics_unavailable"],
    hold_type: null, hold_type_confidence: null, hold_type_source: null, geometry_reliable: false, geometry_status: "test",
    needs_review: false, wall_angle_deg_extra: undefined, position_glb: [0, y, 0],
  });
  return {
    schema_version: "5.0", units: "meters", up_axis: "y", source_file: "test.glb", wall_object: "wall", wall_bottom_height: 0,
    height_reference: "test", limitations: [], analysis_mode: "3d",
    holds: [hold("h3d_a", 0.6, true, false), hold("h3d_b", 1.6, false, true)],
    start_hold_ids: ["h3d_a"], top_hold_id: "h3d_b",
    frontal_camera: { width: 100, height: 120, fx: 90, fy: 90, cx: 50, cy: 60, rotation: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], translation: [0, 0, 3] },
    wall: { reconstruction_to_glb: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]] },
  };
}

/** The 2D analysis of the made-up frontal photo: three holds with boxes. */
const ANALYSIS_2D = {
  id: ID_2D, mode: "2d", status: "succeeded", image: { width: 100, height: 120 }, image_url: `/api/v1/analyses/${ID_2D}/image.jpg`,
  scene: {
    holds: ["f_a", "f_b", "f_c"].map((id, i) => ({ id, position: [0.2 + 0.2 * i, 0.8 - 0.3 * i], observation_ids: [`o_${id}`] })),
    observations: ["f_a", "f_b", "f_c"].map((id, i) => ({ id: `o_${id}`, bbox_xyxy: [10 + 20 * i, 80 - 30 * i, 20 + 20 * i, 90 - 30 * i] })),
  },
};

/** What frontal-planner-input answers for the picks f_a (start) and f_b (finish). */
const LINKED = {
  scene: plannerRoute(),
  hold_map: [{ frontal_hold_id: "f_a", hold_id: "h3d_a", method: "box", iou: 0.9 }, { frontal_hold_id: "f_b", hold_id: "h3d_b", method: "box", iou: 0.8 }],
  unmatched_frontal_hold_ids: [],
  calibration: { scale_source: "bolt_grid", up_source: "photo_gravity" },
  result_source: "inference",
};

/**
 * A wall API that answers like the real one, optionally failing one call.
 *
 * @param fail - A path fragment whose call fails, such as "wall.glb", or null.
 * @returns The client and the paths it was asked for.
 */
function fakeWallApi(fail: string | null = null): WallApi & { calls: string[] } {
  const calls: string[] = [];
  const check = (p: string) => {
    calls.push(p);
    if (fail && p.includes(fail)) throw new LibraryError(`wall API failed on ${p}`, 502);
  };
  return {
    calls,
    getJson: async (p) => (check(p), structuredClone(ANALYSIS_2D)),
    postJson: async (p) => (check(p), structuredClone(LINKED)),
    download: async (p) => (check(p), Readable.from([Buffer.from(p.endsWith(".glb") ? "glTF-binary" : "jpeg-bytes")])),
  };
}

/**
 * Everything a save needs, with the wall API and planner check replaced.
 *
 * @param wallApi - The wall API to use.
 * @param ok - Whether the planner check passes.
 * @returns The dependencies.
 */
function deps(wallApi: WallApi, ok = true): SaveDeps {
  return {
    wallApi,
    checkRoute: async () => (ok ? { ok: true, warnings: ["a warning"] } : { ok: false, error: "units must be 'meters'" }),
    thumbnail: async (source, target) => copyFile(source, target),
    versions: async () => ({
      meshProcessing: { commit: "abc", describe: "abc-dirty", dirty: true, source: "git" },
      planner: { commit: "def", describe: "def", dirty: false, source: "git" },
    }),
    now: () => new Date("2026-12-18T12:00:00Z"),
  };
}

const REQUEST: SaveRequest = {
  name: "Blue V5", grade: "V5", color: "blue", gym: "Test gym", wall: "Wall C", uploaded_by: null,
  analysis_2d_id: ID_2D, analysis_3d_id: ID_3D,
  selection: { hold_ids: ["f_a", "f_b", "f_c"], start_hold_ids: ["f_a"], top_hold_id: "f_b" },
  sent_closeups: ["IMG_1.HEIC"], replaces: null,
};

let root: string;
let library: RouteLibrary;

/**
 * Open a session with a frontal photo and two close-ups, one of them sent to 3D.
 *
 * @returns The session ID.
 */
async function sessionWithPhotos(): Promise<string> {
  const id = await library.createSession();
  await library.addPhoto(id, "frontal", "blue_v5.HEIC", Buffer.from("frontal"));
  await library.addPhoto(id, "closeup", "IMG_1.HEIC", Buffer.from("one"));
  await library.addPhoto(id, "closeup", "IMG_2.HEIC", Buffer.from("two"));
  return id;
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "route-library-"));
  library = new RouteLibrary(root);
  await library.init();
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("route IDs and file names", () => {
  it("makes dated, random IDs that are safe as folder names", () => {
    const ids = new Set(Array.from({ length: 200 }, () => newRouteId(new Date("2026-12-18T23:59:00Z"))));
    expect(ids.size).toBe(200);
    for (const id of ids) {
      expect(id).toMatch(ROUTE_ID);
      expect(id.startsWith("route-20261218-")).toBe(true);
    }
  });

  it("dates IDs by the upload day in Eastern Time", () => {
    // 02:30 UTC on the 19th is still the evening of the 18th in New York.
    expect(newRouteId(new Date("2026-12-19T02:30:00Z")).startsWith("route-20261218-")).toBe(true);
    expect(newRouteId(new Date("2026-07-04T03:59:00Z")).startsWith("route-20260703-")).toBe(true);
    expect(newRouteId(new Date("2026-07-04T04:00:00Z")).startsWith("route-20260704-")).toBe(true);
  });

  it("refuses IDs that aren't route IDs", () => {
    for (const bad of ["../routes", "route-20261218-ABCDEFGH", "route-20261218-abcdefgh/..", "Blue V5", ""]) expect(ROUTE_ID.test(bad)).toBe(false);
  });

  it("keeps only safe characters of uploaded names, and only photo extensions", () => {
    expect(safeFileName("../../etc/pass wd.HEIC")).toBe("pass_wd.heic");
    expect(safeFileName("C:\\photos\\..IMG 1..jpg")).toBe("IMG_1.jpg");
    expect(photoExtension("a.HEIC")).toBe(".heic");
    expect(() => photoExtension("run.exe")).toThrow(LibraryError);
  });
});

describe("saving, listing, loading and deleting", () => {
  it("stores a complete route and lists, loads and deletes it", async () => {
    const session = await sessionWithPhotos();
    const api = fakeWallApi();
    const record = await saveRoute(library, session, REQUEST, deps(api));

    expect(record.id).toMatch(ROUTE_ID);
    expect(record).toMatchObject({
      format: "demosearch-route/1", name: "Blue V5", grade: "V5", color: "blue", gym: "Test gym", wall: "Wall C", uploaded_by: null,
      uploaded_at: "2026-12-18T07:00:00.000-05:00", wall_angle_deg: 0,
      holds: { count: 2, frontal_hold_ids: ["f_a", "f_b", "f_c"], start_frontal_hold_ids: ["f_a"], top_frontal_hold_id: "f_b",
        hold_ids: ["h3d_a", "h3d_b"], start_hold_ids: ["h3d_a"], top_hold_id: "h3d_b", unmatched_frontal_hold_ids: [] },
      versions: { route_schema: "5.0", mesh_processing: { describe: "abc-dirty" }, planner_check: { commit: "def" } },
      source: { pipeline: "full", wall_api: { analysis_2d_id: ID_2D, analysis_3d_id: ID_3D, result_source: "inference" } },
      files: { frontal_original: "frontal/original.heic", closeups: 2, closeups_sent_to_3d: 1 },
      route_check_warnings: ["a warning"],
    });
    expect(record.frontal_camera).toMatchObject({ fx: 90 });
    expect(record.reconstruction_to_glb).toHaveLength(4);

    expect((await library.list()).map((r) => r.id)).toEqual([record.id]);
    expect(await library.get(record.id)).toEqual(record);
    const route = JSON.parse(await readFile((await library.file(record.id, "planner_input.json")).path, "utf-8"));
    expect(route).toEqual(plannerRoute() && JSON.parse(JSON.stringify(plannerRoute())));
    const picks = JSON.parse(await readFile((await library.file(record.id, "picks.json")).path, "utf-8"));
    expect(picks.holds.map((h: { role: string; hold_id: string | null }) => [h.role, h.hold_id])).toEqual([["start", "h3d_a"], ["finish", "h3d_b"], ["hold", null]]);
    expect(picks.holds[0].bbox_xyxy).toEqual([10, 80, 20, 90]);
    const closeups = JSON.parse(await readFile((await library.file(record.id, "closeups.json")).path, "utf-8"));
    expect(closeups.closeups.map((c: { original: string; sent_to_3d: boolean }) => [c.original, c.sent_to_3d])).toEqual([["IMG_1.HEIC", true], ["IMG_2.HEIC", false]]);
    expect(await readFile((await library.file(record.id, "wall.glb")).path, "utf-8")).toBe("glTF-binary");
    expect(existsSync(path.join(library.routesDir, record.id, "frontal", "original.heic"))).toBe(true);
    expect(existsSync(path.join(library.routesDir, record.id, "closeups", "001_IMG_2.heic"))).toBe(true);
    expect(api.calls).toEqual([
      `/api/v1/analyses/${ID_2D}`, `/api/v1/analyses/${ID_3D}/frontal-planner-input`,
      `/api/v1/analyses/${ID_2D}/image.jpg`, `/api/v1/analyses/${ID_3D}/wall.glb`,
    ]);

    await library.delete(record.id);
    expect(await library.list()).toEqual([]);
    expect(await readdir(library.routesDir)).toEqual([]);
    await expect(library.get(record.id)).rejects.toMatchObject({ status: 404 });
  });

  it("keeps the photos of a saved route when its upload session is thrown away", async () => {
    const session = await sessionWithPhotos();
    const record = await saveRoute(library, session, REQUEST, deps(fakeWallApi()));
    await library.abort(session);
    expect(await readFile(path.join(library.routesDir, record.id, "frontal", "original.heic"), "utf-8")).toBe("frontal");
  });

  it("replaces the route saved earlier from the same upload when the picks change", async () => {
    const session = await sessionWithPhotos();
    const first = await saveRoute(library, session, REQUEST, deps(fakeWallApi()));
    const second = await saveRoute(library, session, { ...REQUEST, name: "Blue V5 again", replaces: first.id }, deps(fakeWallApi()));
    expect((await library.list()).map((r) => r.name)).toEqual(["Blue V5 again"]);
    expect(second.id).not.toBe(first.id);
  });

  it("lists newest first and skips folders that aren't routes", async () => {
    const session = await sessionWithPhotos();
    const old = await saveRoute(library, session, { ...REQUEST, name: "Old" }, { ...deps(fakeWallApi()), now: () => new Date("2026-11-01T00:00:00Z") });
    const recent = await saveRoute(library, session, { ...REQUEST, name: "New" }, deps(fakeWallApi()));
    await writeFile(path.join(library.routesDir, "notes.txt"), "not a route");
    expect((await library.list()).map((r) => r.id)).toEqual([recent.id, old.id]);
  });
});

describe("a failed or interrupted save leaves no partial route", () => {
  for (const step of ["frontal-planner-input", "image.jpg", "wall.glb"]) {
    it(`when the wall API fails at ${step}`, async () => {
      const session = await sessionWithPhotos();
      await expect(saveRoute(library, session, REQUEST, deps(fakeWallApi(step)))).rejects.toThrow(LibraryError);
      expect(await library.list()).toEqual([]);
      expect(await readdir(library.routesDir)).toEqual([]);
      // The upload survives, so the save can be tried again.
      const record = await saveRoute(library, session, REQUEST, deps(fakeWallApi()));
      expect((await library.list()).map((r) => r.id)).toEqual([record.id]);
    });
  }

  it("when the route JSON fails the planner's check", async () => {
    const session = await sessionWithPhotos();
    await expect(saveRoute(library, session, REQUEST, deps(fakeWallApi(), false))).rejects.toMatchObject({ status: 422 });
    expect(await readdir(library.routesDir)).toEqual([]);
  });

  it("when the picks aren't holds of the frontal photo", async () => {
    const session = await sessionWithPhotos();
    const request = { ...REQUEST, selection: { ...REQUEST.selection, hold_ids: ["f_a", "f_b", "someone_else"] } };
    await expect(saveRoute(library, session, request, deps(fakeWallApi()))).rejects.toMatchObject({ status: 422 });
    expect(await readdir(library.routesDir)).toEqual([]);
  });

  it("when the frontal photo never arrived", async () => {
    const session = await library.createSession();
    await expect(saveRoute(library, session, REQUEST, deps(fakeWallApi()))).rejects.toMatchObject({ status: 409 });
    expect(await readdir(library.routesDir)).toEqual([]);
  });

  it("when the server stops in the middle of a save", async () => {
    const session = await sessionWithPhotos();
    await library.beginSave(session);
    await library.writeBuildFile(session, "planner_input.json", "{}");
    await library.writeBuildFile(session, "wall.glb", "half a mesh");
    // The server restarts: a new library object over the same folder.
    const restarted = new RouteLibrary(root);
    await restarted.init();
    expect(await restarted.list()).toEqual([]);
    expect(await readdir(restarted.routesDir)).toEqual([]);
  });

  it("refuses to commit a build with a missing file", async () => {
    const session = await sessionWithPhotos();
    await library.beginSave(session);
    await library.writeBuildFile(session, "planner_input.json", "{}");
    const record = { files: { frontal_original: "frontal/original.heic" } } as Parameters<RouteLibrary["commit"]>[1];
    await expect(library.commit(session, record)).rejects.toMatchObject({ status: 422 });
    expect(await readdir(library.routesDir)).toEqual([]);
  });

  it("removes upload sessions that are older than a few hours", async () => {
    const session = await sessionWithPhotos();
    const marker = path.join(library.stagingDir, session, ".session.json");
    await writeFile(marker, JSON.stringify({ created_at: new Date(Date.now() - STALE_SESSION_MS - 1000).toISOString() }));
    await utimes(marker, new Date(0), new Date(0));
    await new RouteLibrary(root).init();
    expect(await readdir(library.stagingDir)).toEqual([]);
  });
});

describe("unsafe IDs and paths", () => {
  it("answers 404 for anything that isn't a stored route or served file", async () => {
    const session = await sessionWithPhotos();
    const record = await saveRoute(library, session, REQUEST, deps(fakeWallApi()));
    for (const id of ["../.staging", "..", "route-20261218-abcdefgh/../..", `${record.id}/..`])
      await expect(library.get(id)).rejects.toMatchObject({ status: 404 });
    await expect(library.delete("../routes")).rejects.toMatchObject({ status: 404 });
    for (const name of ["../route.json", "frontal/original.heic", "closeups/000_IMG_1.heic", "..\\..\\x", "/etc/passwd"])
      await expect(library.file(record.id, name)).rejects.toMatchObject({ status: 404 });
    await expect(library.sessionDir("../routes")).rejects.toMatchObject({ status: 404 });
  });

  it("stores uploads under safe names inside the session", async () => {
    const session = await library.createSession();
    const photo = await library.addPhoto(session, "closeup", "../../../outside.HEIC", Buffer.from("x"));
    expect(photo.stored).toBe("closeups/000_outside.heic");
    expect(photo.original).toBe("outside.HEIC");
    await expect(library.addPhoto(session, "closeup", "script.sh", Buffer.from("x"))).rejects.toMatchObject({ status: 415 });
    expect(existsSync(path.join(root, "outside.HEIC"))).toBe(false);
  });

  it("checks the save request's fields", () => {
    expect(() => parseSaveRequest({ ...REQUEST, name: "  " })).toThrow("name");
    expect(() => parseSaveRequest({ ...REQUEST, analysis_3d_id: "../x" })).toThrow("analysis_3d_id");
    expect(() => parseSaveRequest({ ...REQUEST, selection: { ...REQUEST.selection, hold_ids: ["../a", "b"] } })).toThrow("hold_ids");
    expect(() => parseSaveRequest({ ...REQUEST, replaces: "../../routes" })).toThrow("replaces");
    expect(parseSaveRequest({ ...REQUEST, gym: "  Brooklyn   Boulders " }).gym).toBe("Brooklyn Boulders");
  });
});

describe("thumbnail box", () => {
  it("frames the picked holds as a 4:5 portrait on the photo", () => {
    const [x1, y1, x2, y2] = thumbnailBox([[400, 300, 450, 340], [500, 900, 560, 950]], { width: 1200, height: 1600 });
    expect((x2 - x1) / (y2 - y1)).toBeCloseTo(0.8, 2);
    expect(x1).toBeLessThanOrEqual(400);
    expect(y2).toBeGreaterThanOrEqual(950);
  });
});

// The planner's own check and Pillow, when this computer has them (PLANNER_DIR, PLANNER_PYTHON).
const tools: ToolConfig = {
  python: process.env.PLANNER_PYTHON || "python",
  plannerDir: path.resolve(process.env.PLANNER_DIR || "../DeMoSearch-planner"),
  meshProcessingDir: "",
};
let pythonTools = false;
try {
  execFileSync(tools.python, ["-c", "import PIL, pydantic, numpy, yaml"], { stdio: "ignore" });
  pythonTools = existsSync(path.join(tools.plannerDir, "planner", "schema.py"));
} catch {
  pythonTools = false;
}

describe.skipIf(!pythonTools)("library_tools.py (needs the planner checkout and Python)", () => {
  it("passes a valid route JSON with the planner's validate_route_dict", async () => {
    const result = await checkRoute(tools, plannerRoute());
    expect(result.ok).toBe(true);
  });

  it("rejects a route JSON the planner would reject, with its message", async () => {
    const result = await checkRoute(tools, { ...plannerRoute(), units: "millimeters" });
    expect(result).toMatchObject({ ok: false });
    expect(result.ok === false && result.error).toContain("units must be 'meters'");
    const flipped = plannerRoute();
    flipped.holds[1].height_m = 3;
    expect((await checkRoute(tools, flipped)).ok).toBe(false);
  });

  it("writes a JPEG thumbnail of a box of a photo", async () => {
    const source = path.join(root, "photo.png"), target = path.join(root, "thumb.jpg");
    execFileSync(tools.python, ["-c", "import sys; from PIL import Image; Image.new('RGB', (40, 60), (40, 90, 220)).save(sys.argv[1])", source]);
    await makeThumbnail(tools, source, target, [5, 5, 25, 30], 16);
    const bytes = await readFile(target);
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
  });
});

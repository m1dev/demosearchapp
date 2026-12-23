/**
 * The route library's outside helpers: the planner's own route check and thumbnails (both through
 * library_tools.py), and the code versions of the mesh-processing and planner checkouts (git).
 */
import { execFile, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { CodeVersion } from "./store.ts";

const SCRIPT = fileURLToPath(new URL("./library_tools.py", import.meta.url));

/** Where the helpers find Python, the planner and the mesh-processing checkout. */
export interface ToolConfig {
  /** The Python that can import the planner's package (pydantic, numpy, PyYAML) and Pillow. */
  python: string;
  /** The planner checkout (DeMoSearch-planner). */
  plannerDir: string;
  /** The mesh-processing checkout (hold_detection), for its code version. */
  meshProcessingDir: string;
  /** Overrides the mesh-processing version, such as the Docker image's tag. */
  meshProcessingVersion?: string;
}

/** The result of the planner's route check. */
export type RouteCheck = { ok: true; warnings: string[] } | { ok: false; error: string };

/**
 * Run library_tools.py and parse its JSON output.
 *
 * @param python - The Python executable.
 * @param args - The command and its arguments.
 * @param input - Text for standard input, or undefined.
 * @param timeoutMs - How long it may take.
 * @returns The parsed output.
 * @throws Error when Python can't be started, exits with an error or prints no JSON.
 */
export function runTool<T>(python: string, args: string[], input?: string, timeoutMs = 120_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const child = spawn(python, [SCRIPT, ...args], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const out: Buffer[] = [], err: Buffer[] = [];
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`Could not run ${python}: ${error.message}. Set PLANNER_PYTHON in .env.local.`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const text = Buffer.concat(out).toString("utf-8");
      if (code !== 0) {
        const detail = Buffer.concat(err).toString("utf-8").trim().split("\n").slice(-3).join(" ");
        return reject(new Error(`library_tools.py ${args[0]} failed (exit ${code}): ${detail || "no message"}`));
      }
      try {
        resolve(JSON.parse(text) as T);
      } catch {
        reject(new Error(`library_tools.py ${args[0]} printed no JSON: ${text.slice(0, 200)}`));
      }
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(input ?? "");
  });
}

/**
 * Check a route JSON with the planner's validate_route_dict, the check POST /plans runs.
 *
 * @param config - Where Python and the planner are.
 * @param route - The route JSON.
 * @returns Pass with the planner's warnings, or fail with its message.
 */
export function checkRoute(config: ToolConfig, route: unknown): Promise<RouteCheck> {
  return runTool<RouteCheck>(config.python, ["validate", config.plannerDir], JSON.stringify(route));
}

/**
 * Write a JPEG thumbnail of part of a photo.
 *
 * @param config - Where Python is.
 * @param source - The photo.
 * @param target - The JPEG to write.
 * @param box - Left, top, right and bottom in the photo's pixels.
 * @param width - The thumbnail's width in pixels.
 * @returns Nothing.
 */
export async function makeThumbnail(config: ToolConfig, source: string, target: string, box: [number, number, number, number],
  width = 480): Promise<void> {
  await runTool(config.python, ["thumbnail", source, target, ...box.map(String), String(width)], undefined, 60_000);
}

/**
 * Run git in a folder.
 *
 * @param dir - The checkout.
 * @param args - The git arguments.
 * @returns Its trimmed output, or null when git fails.
 */
function git(dir: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("git", ["-C", dir, ...args], { windowsHide: true, timeout: 15_000 }, (error, stdout) => resolve(error ? null : stdout.trim()));
  });
}

/**
 * The code version of a checkout: its commit, `git describe --always --dirty`, and whether it
 * has uncommitted changes.
 *
 * @param dir - The checkout.
 * @param override - A version to record instead, such as a Docker image tag.
 * @returns The version; every field null when the folder isn't a git checkout.
 */
export async function codeVersion(dir: string, override?: string): Promise<CodeVersion> {
  if (override) return { commit: null, describe: override, dirty: null, source: "env" };
  const [commit, describe] = await Promise.all([git(dir, ["rev-parse", "HEAD"]), git(dir, ["describe", "--always", "--dirty", "--abbrev=12"])]);
  if (!commit) return { commit: null, describe: null, dirty: null, source: "unknown" };
  return { commit, describe, dirty: describe?.endsWith("-dirty") ?? null, source: "git" };
}

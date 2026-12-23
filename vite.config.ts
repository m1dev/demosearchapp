import { defineConfig, loadEnv, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";
import { mockApis } from "./mock/plugin.ts";
import { libraryOptionsFromEnv, routeLibrary } from "./server/library/plugin.ts";

// The browser only talks to this server. It forwards /api/v1 to the wall API and /planner to the
// planner API, adding the bearer tokens from server-side environment variables, so no token ever
// reaches the browser. See README.md and hold_detection's docs/web-app-spec.md.
export default defineConfig(({ mode }) => {
  // Load every variable (no VITE_ prefix), but only this file reads them: none is exposed to the
  // client bundle, because client code only sees import.meta.env.VITE_*.
  const env = { ...loadEnv(mode, process.cwd(), ""), ...process.env };
  const mockWall = env.MOCK_WALL_API === "1";
  const mockPlanner = env.MOCK_PLANNER === "1";
  const wallUrl = env.WALL_API_URL || "http://127.0.0.1:8000";
  const plannerUrl = env.PLANNER_API_URL || "http://127.0.0.1:8001";

  const withToken = (token: string | undefined, name: string): ProxyOptions["configure"] => (proxy) => {
    proxy.on("proxyReq", (req) => {
      req.removeHeader("cookie");
      if (token) req.setHeader("Authorization", `Bearer ${token}`);
    });
    proxy.on("error", (error, _req, res) => {
      // Answer the browser with a readable error when the API is down.
      if ("writeHead" in res && !res.headersSent) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ detail: `${name} is unreachable (${error.message}). Is it running?` }));
      }
    });
  };

  const proxy: Record<string, ProxyOptions> = {};
  if (!mockWall) {
    proxy["/api/v1"] = {
      target: wallUrl,
      changeOrigin: true,
      // 3D uploads are up to ~200 MB: no proxy timeout while the body streams through.
      timeout: 0,
      proxyTimeout: 15 * 60 * 1000,
      configure: withToken(env.DEMO_API_TOKEN, "The wall API"),
    };
  }
  if (!mockPlanner) {
    proxy["/planner"] = {
      target: plannerUrl,
      changeOrigin: true,
      rewrite: (path) => path.replace(/^\/planner/, ""),
      proxyTimeout: 5 * 60 * 1000,
      configure: withToken(env.PLANNER_API_TOKEN, "The planner API"),
    };
  }
  if (!mockWall && !env.DEMO_API_TOKEN) console.warn("[demosearch] DEMO_API_TOKEN is not set: the wall API will answer 401.");
  if (!mockPlanner && !env.PLANNER_API_TOKEN) console.warn("[demosearch] PLANNER_API_TOKEN is not set: the planner API will answer 401.");

  // The route library (server/library): stored routes under library/, served at /library. Not in
  // Vitest, whose server must not touch the real library.
  const library = env.VITEST ? [] : [routeLibrary(libraryOptionsFromEnv(env, process.cwd(), mockWall))];

  return {
    plugins: [react(), mockApis({ wall: mockWall, planner: mockPlanner, env }), ...library],
    server: { proxy, host: true },
    preview: { proxy, host: true },
  };
});

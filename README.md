# DeMoSearch demo web app

A climber uploads photos of one wall, taps the holds of one route on the frontal photo, and gets a
planned beta drawn on that photo.

The app talks to two existing services and changes neither:

- the **wall API** from [hold_detection](https://github.com/DiasKzStrong/hold_detection)
  (hold detection and 3D reconstruction, GPU, Docker). Its contract for this app is
  `docs/web-app-spec.md` there; the OpenAPI file is `docs/openapi.json`.
- the **planner API** from [DeMoSearch-planner](https://github.com/NarezIn/DeMoSearch-planner)
  (`POST /plans`, `GET /plans/{id}`, CPU).

## How it works

```text
phone or laptop browser
        │  same origin, no tokens in the browser
        ▼
this app's server (Vite dev or preview server)
        ├── /api/v1/*   → wall API      WALL_API_URL     (default http://127.0.0.1:8000)
        └── /planner/*  → planner API   PLANNER_API_URL  (default http://127.0.0.1:8001), /planner stripped
```

Neither API sends CORS headers, so the browser only talks to this app's own origin and the server
proxies both APIs, adding `Authorization: Bearer …` from `DEMO_API_TOKEN` and `PLANNER_API_TOKEN`.
The tokens never reach the browser. Uploads stream through the proxy without a size limit of its
own (the wall API allows 200 MiB per upload).

The flow, as in the spec:

1. **Upload.** One frontal photo and 3–48 close-ups (20–40 is best), as PNG or JPEG. Files are
   checked by extension (`.png .jpg .jpeg`), never by MIME type, and sent with their original
   names. iPhone uploads arrive as `.jpeg` and keep the gravity reading the 3D job uses.
2. **2D analysis** of the frontal photo (`POST /api/v1/analyses`, `mode=2d`), polled once a second.
3. **3D analysis** starts as soon as 2D succeeds, in the background (`mode=3d`,
   `frontal_analysis_id`, one `photos` part per close-up), with an upload progress bar.
4. **Hold picker** on the prepared image (`image_url`), full screen: tap route holds, then one or
   two starts and a finish. "Same colour" adds holds whose `mean_color` is close to the last
   tapped hold. Pinch (or ctrl + scroll) to zoom. The 3D chip opens the 3D job's progress.
   The wall API reports only `queued` and `running`, so the 3D percentage and stages are an
   estimate from the typical run time (about 5 minutes); they hold at 95% until the job ends.
5. **Plan my beta** waits for 3D if needed, then calls
   `POST /api/v1/analyses/{3d id}/frontal-planner-input` with the 2D hold IDs, and sends the
   returned scene to `POST /planner/plans`. When picked holds are missing in 3D, the Linking
   screen names them ("the small yellow foot chip at the bottom") and offers "Plan without it" or
   "Add close-ups of that spot", which uploads the extra photos and runs 3D again. A start or finish
   hold without a 3D match sends the climber back to the picker with that hold marked.
6. **Your beta.** `beta.betas[0]` on the frontal photo through `hold_map`, one step per hand move
   with the foot moves before it folded in ("Right foot to the sloper, then right hand to the
   edge."), as in the design: a stick climber at each position, the target hold, the path so far
   and technique labels. Share sends the move list; the last step links to the 3D wall. On `no_route` it shows the planner's message and
   its best partial attempt.
7. **3D wall.** The `wall.glb` from the 3D job (`glb_url`) in a three.js viewer, with the route's
   holds marked at their `position_glb`.

The look follows the DeMo design (canvas and PDF): dark, frosted-glass panels over the wall, lime accent,
blue for start holds and the right hand, orange for the finish and the left hand. It is built
for phones and sits in a centred column on a laptop.

The planner runs with its defaults: the demo climber profile and a budget of 100 search states.

## Run it

Needs Node 20 or newer.

```bash
npm install
cp .env.example .env.local     # then fill in the URLs and tokens
npm run dev                    # http://localhost:5173, and on the LAN for phones
```

Start the APIs first, on the GPU laptop: the wall API with `docker compose up -d` in hold_detection,
and the planner with the uvicorn command in the planner README. Use the same tokens in
`.env.local`.

To serve a production build instead of the dev server: `npm run build && npm run preview`
(port 4173, same proxy).

### Without the GPU laptop

| Command | Wall API | Planner API |
|---|---|---|
| `npm run dev:mock` | mock | mock |
| `npm run dev:mockwall` | mock | real (`PLANNER_API_URL`, `PLANNER_API_TOKEN`) |
| `npm run dev` | real | real |

The **mock wall API** serves a fixed wall whatever you upload: a drawn "frontal photo" with 67
holds and the 3D scene of the wall C yellow and blue routes from the planner's test data
(`mock/fixtures/wall.json`, built by `scripts/build_mock_fixture.py`), and a simple `wall.glb`
of those holds (`scripts/build_mock_glb.py`). It answers with the same
shapes and error codes as the real API, marks results as saved (`result_source: "replay"`), and
leaves one yellow hold out of "3D" so the unmatched-hold handling shows. 2D takes 3 s and 3D 20 s
(`MOCK_2D_SECONDS`, `MOCK_3D_SECONDS`).

The **mock planner** climbs the selected holds bottom to top with simple rules and returns the
planner's `beta.json` shape. It is only for UI work.

The real planner runs fine on a laptop CPU (`pip install -r requirements-api.txt` in the planner
repository), so `dev:mockwall` gives real betas for the wall C routes. With the default budget of
100 states it took about 3 minutes on the yellow route and returned `no_route` with a best partial
attempt; raise the budget under "Climber and search settings" for real routes.

The wall API also has its own replay mode (`DEMO_API_REPLAY_ROOT`, see hold_detection's
`docs/demo-api.md`), which works with `npm run dev` too.

## Code

| Path | What |
|---|---|
| `vite.config.ts` | the proxy and token injection, and the mock switch |
| `src/api.ts` | uploads with progress, polling, frontal-planner-input, plans with `Retry-After` |
| `src/App.tsx` | the flow and its state |
| `src/components/` | upload, hold picker, progress, link, beta, 3D viewer, climber settings, the shared wall view |
| `src/scene.ts` | hold boxes, hold-map lookups, start-state parsing |
| `mock/` | mock wall and planner APIs (a Vite plugin) and the fixture |
| `tests/` | `npm test` (Vitest) |

`npm run typecheck` runs TypeScript, `npm test` the unit tests.

## Known gaps

- The planner's start position is only the string `start.state` with short hold labels. The app
  draws it when every label maps to one selected hold, otherwise it marks the picked start holds.
  A structured start is planned in the planner.
- Smears (feet on the bare wall) have no 2D position and are listed as text only.
- Not built yet, as in the spec: the bolt-tap and vertical-line calibration fallbacks.
- Nothing is stored between visits: reloading the page starts over.

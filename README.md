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

1. **Upload.** One frontal photo and at least 3 close-ups (20–40 is best), as HEIC, JPEG, PNG or
   WebP. Files are checked by extension (`.heic .heif .jpg .jpeg .png .webp`), never by MIME type
   (Chrome reports none for HEIC), and sent unchanged with their original names, so iPhone HEIC
   photos keep the gravity reading the 3D job uses for up. Chrome can't preview HEIC: the tile
   shows the file name. Any number of close-ups can be added; when there are more than 48, the
   app sends 48 spread evenly in file-name order (the wall API's COLMAP aborts with 50+ photos).
2. **2D analysis** of the frontal photo (`POST /api/v1/analyses`, `mode=2d`), polled once a second.
3. **3D analysis** starts as soon as 2D succeeds, in the background (`mode=3d`,
   `frontal_analysis_id`, one `photos` part per close-up), with an upload progress bar.
4. **Hold picker** on the prepared image (`image_url`), full screen: tap route holds, then one or
   two starts and a finish. "Same colour" adds holds whose `mean_color` is close to the last
   tapped hold. Pinch (or ctrl + scroll) to zoom. The 3D chip opens the 3D job's progress.
   The wall API reports only `queued` and `running`, so the 3D percentage and stages are an
   estimate from the typical run time (about 6 minutes); they hold at 95% until the job ends.
5. **Plan my beta** waits for 3D if needed, then calls
   `POST /api/v1/analyses/{3d id}/frontal-planner-input` with the 2D hold IDs, and sends the
   returned scene to `POST /planner/plans`. When picked holds are missing in 3D, the Linking
   screen names them ("the small yellow foot chip at the bottom") and offers "Plan without it" or
   "Add close-ups of that spot", which uploads the extra photos and runs 3D again. A start or finish
   hold without a 3D match sends the climber back to the picker with that hold marked.
6. **Your beta.** `beta.betas[0]` on the frontal photo through `hold_map`, one step per hand move
   with the foot moves before it folded in ("Right foot to the sloper, then right hand to the
   edge."), as in the design: a stick climber at each position, the target hold, the path so far
   and technique labels. Each limb's hold comes from the planner's `start.contacts` and
   `moves[].contacts_after`, so a foot that flags or feet that cut loose come off the wall. Share
   sends the move list; the 3D chip opens the current step on the 3D wall. On `no_route` it shows
   the planner's message and its best partial attempt.
7. **3D wall.** The `wall.glb` from the 3D job (`glb_url`) in a three.js viewer, with the route's
   holds marked at their `position_glb` and the planner's climber as a stick figure: previous,
   play and next step through the moves, animating through each move's in-between pose, with the
   limbs' holds marked and the centre-of-mass arc of dynamic moves dashed. Poses, holds and the GLB
   share one frame (metres, Y up); `scene_scale` is not applied. The wall is drawn unlit in its own
   photo colours (`src/wallMesh.ts`): the GLB has vertex colours but no material, and three.js's
   default for that is a metallic material that shows the wall almost black.

The look follows the DeMo design (canvas and PDF): dark, frosted-glass panels over the wall, lime accent,
blue for start holds and the right hand, orange for the finish and the left hand. It is built
for phones and sits in a centred column on a laptop.

The planner runs with the demo climber profile and a budget of 500 search states, the planner API's
maximum and default.

## Run it

Needs Node 20.19+ or 22.12+ (Vite 8). With an older Node, `npm install` skips Vite's native
binding and `npm run dev` stops with "Cannot find native binding"; upgrade Node, delete
`node_modules` and install again.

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
repository), so `dev:mockwall` gives real betas for the wall C routes. On 2026-12-08 the wall C
routes needed 361 (yellow), 67 (green) and 187 (blue) search states and took about 3.5, 1 and 2.5
minutes. With 100 states yellow and blue end in `no_route`, so the app sends 500 (`budget` in
`src/App.tsx`, at most 500).

The wall API also has its own replay mode (`DEMO_API_REPLAY_ROOT`, see hold_detection's
`docs/demo-api.md`), which works with `npm run dev` too.

## Code

| Path | What |
|---|---|
| `vite.config.ts` | the proxy and token injection, and the mock switch |
| `src/api.ts` | uploads with progress, polling, frontal-planner-input, plans with `Retry-After` |
| `src/App.tsx` | the flow and its state |
| `src/components/` | upload, hold picker, progress, link, beta, 3D viewer, the shared wall view |
| `src/scene.ts` | hold boxes, hold-map lookups, each limb's hold at every step |
| `src/pose3d.ts` | the 3D climber: keyframes, bone colours, contact points, camera, move captions |
| `src/wallMesh.ts` | the 3D wall in its own photo colours |
| `mock/` | mock wall and planner APIs (a Vite plugin) and the fixture |
| `tests/` | `npm test` (Vitest) |

`npm run typecheck` runs TypeScript, `npm test` the unit tests.

## Known gaps

- Betas without `start.contacts` (older files, the mock planner) fall back to the short labels of
  `start.state`, else to the picked start holds; the mock planner has no poses, so its 3D wall
  shows the holds only.
- Smears (feet on the bare wall) have no 2D position and are listed as text only.
- Not built yet, as in the spec: the bolt-tap and vertical-line calibration fallbacks.
- Nothing is stored between visits: reloading the page starts over.

## Later

- **Climber profile.** To build when there is time.
  - **A screen for the climber's body and strength.** The values are remembered between visits and
    sent as `body` with `POST /planner/plans`. Today `src/App.tsx` sends no `body`, so the
    planner plans for its demo climber.
  - **Body fields** (the planner's `planner/body.py`, example `bodies/me.json`): height, weight, arm
    span, leg length (floor to hip joint, about 0.53 × height) and sex.
  - **Strength fields**, each optional and estimated from body weight when left blank: added kg for
    one pull-up, squat 1RM, leg press 1RM, added kg for a two-hand hang on a 20 mm edge, and strict
    hanging leg raises. The planner has no push-up input. `BodyProfile` in `src/types.ts` still
    lacks the strength fields.
  - **Planned-beta views, 2D and 3D:** show the height and weight the plan was made for. The default
    is 1.70 m and 68 kg.

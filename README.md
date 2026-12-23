# DeMoSearch demo web app

A climber uploads photos of one wall, taps the holds of one route on the frontal photo, and gets a
planned beta drawn on that photo. Each new route is kept in a local route library, so it can be
planned again later without scanning.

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
        ├── /planner/*  → planner API   PLANNER_API_URL  (default http://127.0.0.1:8001), /planner stripped
        └── /library/*  → route library LIBRARY_DIR      (default library/, on this computer)
```

Neither API sends CORS headers, so the browser only talks to this app's own origin and the server
proxies both APIs, adding `Authorization: Bearer …` from `DEMO_API_TOKEN` and `PLANNER_API_TOKEN`.
The tokens never reach the browser. Uploads stream through the proxy without a size limit of its
own (the wall API allows 200 MiB per upload).

The flow, as in the spec:

0. **Your routes.** The start screen lists the stored routes, newest first: thumbnail, name, grade,
   colour, gym and wall, hold count and upload date and time ("18 Dec 2026, 18:36"), with a
   warning when a route is over 30 days old (gyms reset their holds). Route dates and times are in US Eastern Time on the 24-hour clock, whatever the
   phone's time zone (`src/routeTime.ts`). Tapping one sends its stored route JSON straight to the planner and
   opens the beta and the 3D wall from the stored files, with no 2D, 3D or linking. Delete asks for
   confirmation first. "New route" starts the steps below.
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
5. **Plan my beta** asks once for the route's details (name, grade, colour prefilled from the
   picks, gym, wall and the climber's name; gym, wall and name are remembered on the device), waits
   for 3D if needed, then calls
   `POST /api/v1/analyses/{3d id}/frontal-planner-input` with the 2D hold IDs, and sends the
   returned scene to `POST /planner/plans`. When picked holds are missing in 3D, the Linking
   screen names them ("the small yellow foot chip at the bottom") and offers "Plan without it" or
   "Add close-ups of that spot", which uploads the extra photos and runs 3D again. A start or finish
   hold without a 3D match sends the climber back to the picker with that hold marked.
   Once the picks are linked, the route is saved to the library while the planner runs (see
   [Route library](#route-library)); changing the picks and planning again replaces it.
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

DeMoSearch has three parts, each in its own repository:

| Part | Repository | Address | Needs |
|---|---|---|---|
| 3D reconstruction and hold detection (the wall API) | [hold_detection](https://github.com/DiasKzStrong/hold_detection) | `http://127.0.0.1:8000` | NVIDIA GPU, Docker |
| Planner | [DeMoSearch-planner](https://github.com/NarezIn/DeMoSearch-planner) | `http://127.0.0.1:8001` | CPU, Python 3.11 or newer |
| Web app | [demosearchapp](https://github.com/m1dev/demosearchapp) | `http://localhost:5173` | Node 20.19+ or 22.12+ |

**To try only the app**, with made-up data and no GPU, APIs or tokens:

```bash
git clone https://github.com/m1dev/demosearchapp.git
cd demosearchapp
npm install
npm run dev:mock               # http://localhost:5173
```

**To run the full system**, on the GPU laptop:

1. Start the wall API: follow "How to run the wall API" in the
   [hold_detection README](https://github.com/DiasKzStrong/hold_detection#how-to-run-the-wall-api).
2. Start the planner API: follow "How to run" in the
   [planner README](https://github.com/NarezIn/DeMoSearch-planner#how-to-run).
3. In this repository, run `npm install`, then `cp .env.example .env.local`. In `.env.local`, set
   `DEMO_API_TOKEN` to the token in hold_detection's `.env`, and `PLANNER_API_TOKEN` to the token
   the planner was started with. The default URLs fit when all three run on one computer.
4. Run `npm run dev` and open <http://localhost:5173>. Phones on the same network can use the
   "Network" address that the command prints.

**Example route: Blue V5 on wall C.** With all three running:

1. Download `demo_inputs/wallC_raw_data/` from
   [Google Drive](https://drive.google.com/drive/folders/1PP_QdRUEPK0zoLALmLHmdHpjyGnwLQiK?usp=drive_link).
   Also open `input/route_blue_v5.png` from the
   [planner's Drive folder](https://drive.google.com/drive/folders/1bsia5KknBB14_2ZzS5ixtczGhQtCD0VG?usp=drive_link):
   it shows the route's nine holds, numbered.
2. In the app, add `frontal_images/blue_v5.HEIC` as the frontal photo and all the `.jpg` files in
   `wallC_raw_data/` as close-ups, then press "Find holds".
3. Tap the nine numbered holds. Mark holds 3 and 4 as "Start" and hold 9 as "Finish".
4. Press "Plan my beta". The 3D analysis takes 6 to 7 minutes on our laptop, and the plan up to a few
   minutes more. The app then shows the moves on the photo and on the 3D wall.

The demo mode needs no particular photos: add any frontal photo and three close-ups, and the app
shows its made-up wall. Tap holds of one colour, mark a start and a finish, and plan.

To serve a production build instead of the dev server: `npm run build && npm run preview`
(port 4173, same proxy).

### Route library

Routes are stored on the computer that runs the app server, in `library/` (gitignored; set
`LIBRARY_DIR` to move it). The browser reaches it only through `/library`, served by
`server/library/plugin.ts`; `server/library/store.ts` is the only code that touches the files.

```text
library/
  routes/route-20261218-z6i47kbu/    one folder per route, ID = upload date (ET) + 8 random characters
    route.json                       the record: details, upload time (ET, with its offset), picks (2D and 3D IDs),
                                     frontal camera, versions, source jobs, check warnings
    planner_input.json               the route JSON sent to the planner (checked before saving)
    link.json                        hold_map, unmatched holds, calibration (frontal-planner-input)
    picks.json                       each pick's role, box on the photo, 3D hold and match
    closeups.json                    the close-ups, and which went to 3D
    frontal/original.heic            the frontal photo as uploaded
    frontal/prepared.jpg             the wall API's prepared photo, which the picks refer to
    frontal/analysis2d.json          the 2D analysis (hold boxes)
    closeups/000_<name>.jpg …        every close-up as uploaded
    thumb.jpg                        the start screen's thumbnail, cropped to the picks
    wall.glb                         the 3D wall (each route keeps its own copy)
  .staging/<session>/                photos of a route still being picked (removed after 6 hours)
```

How a route is saved:

- The browser sends the original photos to an upload session in the background while the climber
  picks holds (`src/library.ts`, the only module the screens use).
- At "Plan my beta" the server, not the browser, fetches the 2D analysis, the route JSON
  (frontal-planner-input), the prepared photo and `wall.glb` from the wall API. It checks the route
  JSON with the planner's own `planner.schema.validate_route_dict` and makes the thumbnail with
  Pillow (`server/library/library_tools.py`, run with `PLANNER_PYTHON`).
- Everything is written to a build folder, which is moved into `routes/` in one rename at the end.
  A failed check, an unreachable wall API or a server stop leaves no partial route; the upload
  session stays, so saving can be tried again.
- Route IDs are made by the server, never from what the climber types. File requests only serve
  the files listed above.
- Saving is off with the mock wall API, and when `PLANNER_DIR` has no `planner/schema.py`. The
  start screen then says why, and new routes are still planned.

Saving needs the planner checkout next to this repository (`PLANNER_DIR`, default
`../DeMoSearch-planner`) and a Python with pydantic, numpy, PyYAML and Pillow (`PLANNER_PYTHON`,
default `python`). `route.json` records the git version of the planner checkout and of hold_detection
(`HOLD_DETECTION_DIR`), with `-dirty` when they have uncommitted changes. The wall API runs from its
Docker image, built from the checkout at build time: after committing hold-detection changes,
rebuild it (`docker compose up -d --build` there) so the recorded version is the one that runs, or
set `MESH_PROCESSING_VERSION` to the image's version.

`scripts/library_e2e.ts` checks the whole path against the running app (`npm run dev` with the real
APIs). `seed` adds a route as the app does; with `--jobs` it uses finished wall API jobs instead of
running 2D and 3D again. `plan` plans a stored route through `/library` and `/planner` only; with
`--expect-wall-down` it first checks that the wall API is stopped.

```bash
node scripts/library_e2e.ts seed --frontal blue_v5.HEIC --closeups wallC_raw_data --picks picks.json \
  --name "Blue V5" --grade V5 --color blue --wall "Wall C"
node scripts/library_e2e.ts plan --expect-wall-down
```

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
| `vite.config.ts` | the proxy and token injection, the mock switch and the route library |
| `src/api.ts` | uploads with progress, polling, frontal-planner-input, plans with `Retry-After` |
| `src/App.tsx` | the flow and its state |
| `src/library.ts` | the route library for the screens: list, open, delete, upload and save |
| `server/library/` | the route library's server: storage, saving, the planner check, thumbnails |
| `src/components/` | start, upload, hold picker, route details, progress, link, beta, 3D viewer, the shared wall view |
| `src/scene.ts` | hold boxes, hold-map lookups, each limb's hold at every step |
| `src/pose3d.ts` | the 3D climber: keyframes, bone colours, contact points, camera, move captions |
| `src/wallMesh.ts` | the 3D wall in its own photo colours |
| `mock/` | mock wall and planner APIs (a Vite plugin) and the fixture |
| `scripts/library_e2e.ts` | end-to-end check of the route library against the running app |
| `tests/` | `npm test` (Vitest) |

`npm run typecheck` runs TypeScript, `npm test` the unit tests.

## Known gaps

- Betas without `start.contacts` (older files, the mock planner) fall back to the short labels of
  `start.state`, else to the picked start holds; the mock planner has no poses, so its 3D wall
  shows the holds only.
- Smears (feet on the bare wall) have no 2D position and are listed as text only.
- Not built yet, as in the spec: the bolt-tap and vertical-line calibration fallbacks.
- Reloading the page during a new route starts it over; finished routes are kept in the library.
  The browser drives the save, so a new route is saved only if its tab stays open and the app
  server keeps running until 3D finishes and "Plan my beta" links the picks. A production version
  would let the server finish the save on its own and resume unfinished saves after a restart.
- A new photo can't be planned on a stored wall: the frontal photo only links to 3D as a frame of
  its own 3D job, so every route is scanned once with its own close-ups.
- The library stores hold boxes, not masks: the wall API doesn't serve masks.
- The library has no login. `npm run dev` listens on the local network, so anyone on it can open,
  add and delete routes.

Ideas for later are in [`docs/TODO.md`](docs/TODO.md).

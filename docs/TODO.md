# Web app: later work

Moved from the README on 2026-12-22. Paths are relative to the repository root.

## Later

- **Routes in the cloud, so others can see the preloaded routes.** Move the route library from
  `library/` to a private Google Cloud Storage bucket (GCP), one folder per route as today.
  - A bucket alone is enough while people only view routes: a small `index.json` can list them
    for the start screen. Add a database such as Firestore for the records (name, grade, gym,
    upload time, holds) once many people add routes, or for search and accounts. Keep the big
    files (mesh, photos, route JSON) in the bucket either way: a Firestore document holds at most
    1 MB, and the route JSON alone is about 1.8 MB.
  - Only `server/library/store.ts` changes: bucket (and database) calls instead of disk reads and
    writes. The app's server holds the cloud credentials, like the API tokens today, so they never
    reach the browser.
  - Before sharing: the original iPhone photos keep their EXIF data (GPS location, time) and may
    show people, so keep the bucket private or strip that data. Each 3D view downloads the 34 MB
    mesh, and cloud traffic costs money past the free amount: compress the GLB (Draco or meshopt).
  - Pick a US East region, and check which regions the current free tier covers.
- **Hold masks.** The bigger idea is to turn photos into a 3D wall that captures more of each
  hold's features, so the planner can plan better betas. Masks are part of that.
  - **What exists today.** SAM 3 in the wall API draws a mask (the hold's exact outline, pixel by
    pixel) for every hold in the frontal photo and in every close-up. The pipeline uses them
    inside: each hold's colour, its place in 3D and its grip features on the mesh. The wall API
    keeps them in its job folder (`/runs/<job>/result/inference/<photo>/masks/` in the `demo-runs`
    Docker volume) but sends the app only a box (an upright rectangle) per hold, so the route
    library stores boxes. The planner doesn't need either: it reads the 3D features in
    `planner_input.json`, which the masks already helped measure.
  - **First step for everything below:** the wall API sends masks (a hold-detection change, for
    example an outline per observation), and the library stores the frontal photo's masks with
    each route. Until then, a route's masks can be found through the job IDs in its `route.json`,
    as long as the Docker volume is kept.
  - **Exact outlines** instead of rectangles in the hold picker, on the beta and in the thumbnail.
  - **Tapping the right hold where rectangles overlap**, such as a foot chip inside a volume's
    rectangle: test the tap against the outlines.
  - **Linking picks to 3D by outline** instead of box overlap, and relinking stored routes that
    way without a new scan.
  - **Measuring more hold features, and re-measuring stored routes with newer methods.** 3D
    features come from the close-ups' masks and the 3D reconstruction, not from the frontal photo
    alone. The library keeps every original photo, so a stored route can be run through a newer
    pipeline again; keeping each 3D job's masks with the route would be the alternative.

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

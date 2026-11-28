# Minez performance and JacobCode review

## Scope and result

The original Minez project remains the canonical application. The supplied JacobCode project was compared against Minez before changes. Its traffic and violation features were already integrated in the supplied Minez archive, so no second detector, API, database, or portal was added.

The implemented changes target avoidable website rendering and streaming work, plus Raspberry Pi CPU scheduling:

- `Website/Components/RelayCameraFeed.jsx` now keeps live MJPEG requests active only while their camera card is near the viewport and the browser tab is visible. It reconnects when the card or tab becomes visible again.
- Feed load/error notifications now fire once per stream connection, rather than once for every MJPEG frame.
- `Website/Pages/AdminLiveMonitoringPage.jsx` now uses identity-preserving state updates, so repeated load/error callbacks do not trigger React renders when stream status has not changed.
- `Website/Pages/AdminOverviewPage.jsx` no longer opens two live camera streams on the Overview dashboard. It shows camera status and links to the dedicated Live AI Monitoring page instead. The one-second clock rerender was removed, and the extra camera-detection history request now refreshes every 30 seconds and pauses while the tab is hidden.
- `Website/public/legacy/assets/js/admin-inline-01.js` polls detailed AI state every two seconds only on Live Monitoring and Pedestrian pages. Overview refreshes AI status every 15 seconds instead of every five seconds.
- `Website/Styles/dashboard-lite.css` removes decorative animation, transitions, blur, shadows, text shadows, and gradient/image backgrounds on the admin and signed-in portal dashboards. Keyboard focus outlines remain visible.
- `Website/Published Website` was rebuilt so the Raspberry Pi's static web server serves the updated source behavior.
- `Start VERITAS on Raspberry Pi.sh` launches both camera inference workers with Linux `nice 5` by default (`VERITAS_DETECTION_NICE` can override it). This gives the desktop, browser, and API a scheduling advantage under CPU contention. The model, input size, and detection thresholds are unchanged; detector throughput can fall further while interactive work is competing for CPU.

The detection model, detector input, thresholds, camera capture dimensions, OCR, tracker, APIs, and database schemas were not changed. No migrations or dependency changes were made.

## Current Minez architecture

1. Two `Camera Bridge/veritascli.py` workers capture FOOT and TOPDOWN camera frames, run the existing YOLO tracking model, perform plate OCR where available, and publish camera/detection state to the local ZeroMQ broker.
2. The broker owns the traffic checker/GPIO flow, associates FOOT plate observations with TOPDOWN tracked vehicles, detects collisions, and produces traffic and violation events.
3. FastAPI validates and deduplicates camera records, persists them in SQLite, and relays appropriate detection and violation events through a retryable SQLite outbox to Google Apps Script.
4. The React website and legacy portal views use the existing Apps Script and FastAPI endpoints. The driver portal filters confirmed violations through verified plate ownership.

A separate `Camera Bridge/veritas_bridge.py` implementation is present in the archive; the normal Raspberry Pi launcher does not start it. It must not be started alongside the two existing workers, since that would open cameras and run another model pipeline.

### Raspberry Pi model duplication found

The Raspberry Pi launcher starts `veritascli.py` once for FOOT and once for TOPDOWN. Each process independently executes `YOLO(model_path)`, so both load `best.pt` into their own address space and maintain independent persistent tracker state. This duplicates model memory and startup work. The processes analyze different cameras, so they are not redundant duplicate inference of the same frames. The current patch does not remove this model duplication. The new scheduler priority can improve interface responsiveness during CPU contention, but does not reduce total inference work or duplicate model memory. Sharing one model would require a coordinated inference worker and camera-specific tracker contexts; that refactor needs targeted tests to ensure stable per-camera IDs, detection cadence, and violation/plate association. Do not start the separate `veritas_bridge.py` as a workaround; it is not a drop-in two-camera replacement.

## JacobCode comparison

Already present in Minez:

- ByteTrack identity and vehicle tracking, TOPDOWN/FOOT association, plate detection/OCR and evidence capture.
- Collision detection in `Camera Bridge/veritasbroker.py`; its tracked-box collision logic matches the supplied JacobCode broker logic.
- Red-light violation detection, road-zone processing, pedestrian detection, traffic checker controls, and GPIO broker support.
- Jacob's local Leanbot approval view, stored through Minez's SQLite-backed API, alongside Minez's canonical vehicle and violation workflows.
- Violation delivery to FastAPI/SQLite and Apps Script with source-event deduplication, review/audit history, and existing portal owner filtering.

JacobCode's stand-alone client, separate portal and independent database application were not copied over. Minez already has the equivalent admin/portal flows and adapting a second application would create duplicate user-facing systems and persistence paths.

## Verification

- Production website build: passed. Vite transformed 64 modules and generated all six existing site entry pages and route chunks.
- The updated dashboard production build passed after the Overview and polling changes.
- Production build passed again with the lightweight dashboard styles included (65 modules transformed).
- The build used the locally bundled React 19.3.1 and Vite 8.4.0 packages in JacobCode because npm registry access was unavailable. React matches Minez's lockfile; Vite is a patch-level newer local build tool. The downloaded Minez lockfile was not changed.
- A normal `npm ci` could not complete because `registry.npmjs.org` was unreachable. The build was then completed with the bundled local dependencies; the temporary copied `node_modules` directory was removed.
- Raspberry Pi camera, OCR, GPIO, live Apps Script delivery, and browser responsiveness could not be exercised on this Windows environment. The Python runtime and camera hardware are not available here. The build does not prove those hardware-dependent paths.
- Shell launcher syntax was inspected, but could not be run through `bash -n` in this Windows environment because Bash is unavailable.
- The two-process model-memory cost described above remains and should be measured on the target Pi. It is a known unresolved performance issue in this deliverable.
- No database schema change was made. Existing SQLite compatibility is therefore unchanged by this patch; live database I/O was not exercised here.

## Files changed

- `Website/Components/RelayCameraFeed.jsx`
- `Website/Pages/AdminLiveMonitoringPage.jsx`
- `Website/Pages/AdminOverviewPage.jsx`
- `Website/Styles/dashboard-lite.css`
- `Website/Components/LegacyRuntime.jsx`
- `Website/Pages/AdminDashboard.jsx` and `Website/Pages/PortalRouter.jsx`
- `Website/public/legacy/assets/js/admin-inline-01.js`
- `Start VERITAS on Raspberry Pi.sh`
- `Website/Published Website/` generated build assets and entry pages
- This review document

## Raspberry Pi validation still needed

On the target Pi, compare UI responsiveness and CPU use before/after while viewing the Overview page, while opening Live AI Monitoring, and after switching browser tabs. Confirm each stream pauses when offscreen/backgrounded and resumes when visible. Measure memory with both camera workers running, since each currently loads its own model. Then check camera initialization/shutdown, detector FPS and accuracy at the existing capture/model settings, collision and red-light events, OCR evidence, SQLite and Apps Script deduplication, and portal visibility of reviewed records.

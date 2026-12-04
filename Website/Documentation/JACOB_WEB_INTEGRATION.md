# Jacob camera and violation integration

## Preserved website and Jacob features

- The existing VERITAS React admin and driver portal remain the main site. Jacob's separate web app is not launched or substituted for VERITAS.
- Smart Traffic Signals renders Jacob's road-checker controls inside the existing admin route. It reads the checker state from FastAPI and sends RED/GREEN changes through the local ZeroMQ broker.
- Jacob's vehicle panel stays beside the original VERITAS Sheet-backed Vehicle Database on wide screens and below it on narrow screens.
- Recent Activity remains the existing dashboard component. Live polling updates the dashboard snapshot and the activity rows still come from saved vehicle detection records; the camera stream does not replace the component.
- The Windows and Raspberry Pi launchers start the camera/API services before serving the existing website. Calibrate.bat creates the two camera warp files before the first run. Calibrate.bat creates the two camera warp files before the first run.

## Camera and detection path

1. `veritascli.py` captures the FOOT and TOPDOWN USB camera feeds, runs the supplied `best.pt` model/OCR pipeline, and posts detections with a per-process `run_id` to FastAPI.
2. FastAPI saves the vehicle detection locally and relays each track update to the configured Apps Script URL without blocking camera capture. Apps Script upserts the Sheet record by camera and stable run/track identity, enriching it with OCR and evidence when those arrive.
3. The broker publishes JPEG frames and state over ZeroMQ; FastAPI forwards them to the connected dashboard. `VERITAS_PUBLIC_API_URL` is used to make locally stored `/captures/...` evidence reachable from another browser. Windows defaults to loopback; the Pi launcher derives the Pi's LAN address unless it is explicitly configured.
4. TOPDOWN snapshot violation events include a stable `JAC-` source event ID, event time, camera, location, TOPDOWN track, and available broker evidence. The broker keeps the first event timestamp for a track/rule pair, so subsequent state snapshots do not create a new event each frame.
5. FastAPI uses FOOT/TOPDOWN association when available to attach the matching FOOT OCR plate and plate image. Without a confident OCR result, the plate stays blank; it is never guessed.

## Shared violation record and review

- FastAPI persists candidates to its local database and relays them to Apps Script as `ingest/violation`. The Apps Script `Violations` sheet is the canonical store read by the existing admin UI and driver portal.
- The Apps Script endpoint is idempotent on `source_event_id`. It creates a **Pending** candidate, and repeated events can only add missing OCR/evidence while pending. A reviewed row is not modified by later camera snapshots.
- The review queue displays the crop as **plate evidence only**. An administrator must type the exact plate and use **Match**. Apps Script normalizes that value, checks the central `Vehicles` registry, then requires exactly one verified owner link that covers the incident time. It records the result on the pending row (`plate_match_status`) and in `AuditLog`.
- Confirmation is blocked until the administrator has entered and saved an exact plate. A registered vehicle and verified driver are required only for driver-portal visibility; an unregistered or unassigned plate can still be confirmed as an admin-only record. Confirmation/rejection is saved to Sheets, along with reviewer, timestamp, remarks, and an AuditLog entry. Duplicate reviews return a conflict instead of issuing another approval.
- Jacob's checker currently produces a possible `RUNNING_RED_LIGHT` event when a tracked TOPDOWN Leanbot enters the configured intersection from a RED approach. Geometry and hardware behavior still need validation on the actual deployment.
- A candidate is not a verdict. It does not create a payment, penalty, or legal notice. The existing portal only shows **Confirmed** violations for a normalized plate whose verified owner link covers the incident timestamp. Unread, unregistered, and unassigned records stay admin-only. The portal reads this as an in-account violation record; this integration does not send separate Gmail/SMS alerts.
- The Apps Script confirmation bumps the portal snapshot version so its next read uses the fresh owner-filtered data. Portal lookup also requires exactly one active verified owner link, which prevents a record being visible to two accounts if historic ownership data becomes ambiguous.

## Signal state

- Traffic checker configuration remains in `Server & Connections/Camera Bridge/traffic_checkers.json`. The broker owns configured GPIO outputs on Raspberry Pi; Windows uses software mode. Signal states are runtime state and are not saved as SQL records.
- No Supabase schema or functions are required for this integration.

## Run and validate

- Windows: run `Start VERITAS.bat`. It starts `Start Camera Services.bat` first, waits for the local FastAPI health endpoint, then starts the Vite-hosted main website. Camera 1 is FOOT USB device 0 by default; Camera 2 is TOPDOWN USB device 1 by default. Set the documented `VERITAS_*_CAMERA` overrides when enumeration differs.
- Raspberry Pi: run `Start VERITAS on Raspberry Pi.sh`. Set `VERITAS_PUBLIC_API_URL` to the Pi's reachable LAN URL when the shell-derived hostname address is not appropriate.
- Test candidate creation, duplicate source IDs, review audit fields, and owner-only portal visibility using synthetic records. Do not create real payments or send legal notices during these tests.

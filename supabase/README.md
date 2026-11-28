# Supabase prototype setup

The Supabase project `fvyaxrgafxbzngvqfpse` is connected to this repository's draft schema. The first migration has already been applied to its main Production branch. The verification query confirmed 15 public tables and 16 RLS policies. Existing Google Sheets data has not been imported yet.

## Apply the schema locally

Install Docker Desktop and the Supabase CLI, open a terminal in the VERITAS project root, then run:

```powershell
supabase start
supabase db reset
```

`db reset` rebuilds the local database from the checked-in migrations. It is for the local Supabase stack only. Do not run it against a hosted database.

## Hosted project

For the already-configured remote project, review the target and pending migration list before pushing later migrations. The initial SQL was applied through the dashboard SQL Editor, so it may not appear in the Supabase CLI migration history. The repository does not contain a linked project-ref file or database password. Do not apply the initial migration a second time; reconcile CLI migration history before using `supabase db push`. The user confirmed migrations 002–008 were run successfully through the SQL Editor; migrations 009 and 010 also ran successfully. Migration 011 adds atomic driver payment creation, bank-reference submission, and cancellation; it was applied successfully through the SQL Editor on 2026-11-26. Migrations 012–013 add public assistant state, rate limits, and input validation. Migration 014 adds persistent admin feed cutoffs plus atomic feed-clear and vehicle-unregister functions; it is prepared locally but must be run in the SQL Editor before deploying the matching Edge Function.

## Application connection values

The website's shared browser config includes the Supabase project URL and publishable key. The publishable key is intended for client use when RLS protects every table. Keep database passwords and secret/service keys on a trusted server only. Do not put them in `VITE_` variables or browser code.

Most current website workflows still call Apps Script. Supabase signup completion, driver login, email verification, and password recovery are staged behind both disabled website flags. The Edge Function uses a server-side service key to save a verified profile and pending vehicle-ownership claim. Payment, public config/FAQ, assistant, and the main admin dashboard data reads are staged in Supabase; admin AI/agent tools and remaining Code.gs-only routes still need parity before enabling the API flag. The schema migration intentionally grants authenticated users scoped reads and limited profile field updates; business writes are not enabled from the browser.

## Initial VERITAS administrator

Create the requested administrator yourself under the target project's **Authentication → Users**. After that Auth user exists, run `supabase/bootstrap_admin.sql` once in the Supabase SQL Editor. It promotes the matching profile to `super_admin` and grants the existing `manage_admins` permission used by `Portal.gs`; it does not create users or change passwords. The script stops with an error if the Auth user or its trigger-created VERITAS profile is missing.

The website route inventory and staged cutover order are documented in `SUPABASE_CUTOVER_MAP.md` at the project root. The feature flag remains off until the corresponding web routes use Supabase.

The latest local `veritas-api` source has been aligned to email-only verification and the bridge now has an optional camera-data mirror. The currently deployed function still returns the earlier FAQ text that mentions mobile-code verification. Deploy the local function source before enabling the Supabase website switch or the mirror.

The first compatibility function source is `supabase/functions/veritas-api/index.ts`. It supports health, driver signup completion, profile/contact updates, dashboard, vehicle, violation, dispute, payment, public config/FAQ/chat, admin reads, and several administrator decisions. Public chat stores short-lived server-side context, enforces session and daily request limits, uses only approved FAQ content as model context, and falls back to approved FAQ answers when Gemini is unavailable. The server-only function secrets `AI_API_KEY`, `AI_PROVIDER`, `AI_MODEL`, and `AI_THINKING` configure the assistant and must never be copied into website files. New prototype payments use online banking and a generated VERITAS transaction placeholder; a driver submits the bank's actual transfer reference, then an administrator verifies it. No payment-provider integration or automatic payment confirmation is used. Ownership decisions depend on migration 003; payment decisions depend on migration 004; dispute resolution depends on migration 005; fine updates depend on migration 006; contact updates depend on migration 009; driver dispute submission depends on migration 010; driver payment workflows depend on migration 011; public chat state and validation depend on migrations 012 and 013. The Edge Function secret `MANUAL_PAY_INSTRUCTIONS` is configured with an explicitly labeled placeholder; do not use it for real transfers. Email changes use Supabase Auth confirmation links. Verification is email-only. The Edge Function reports SMS disabled and saves changed mobile numbers as unverified contact details. Its private camera routes record heartbeats and Leanbot/plate detections in the existing `cameras` and `detections` tables. The website's Supabase feature flags remain off while route parity is incomplete.

The current Apps Script source also now forces new prototype payments to manual online banking with a generated `TXN-...` placeholder. The hosted Apps Script deployment must be redeployed before that server-side behavior changes there. The website client changes are included in the project build.

Before enabling Supabase camera writes, deploy the Edge Function, set its private `VERITAS_INGEST_KEY` secret to the bridge's `INGEST_KEY`, and leave `SUPABASE_SERVICE_ROLE_KEY` only in server-side function secrets. To point the bridge to it later, use the function URL as `BACKEND_URL` and set `SUPABASE_PUBLISHABLE_KEY` in the bridge's `.env`. The bridge keeps Apps Script as its primary destination. Optional mirroring to Supabase is implemented in `Server & Connections/Camera Bridge/veritas_bridge.py` and remains off while `SUPABASE_INGEST_URL` is blank. To enable the mirror, set that URL to the deployed function and set `SUPABASE_PUBLISHABLE_KEY` in the bridge `.env`; the function must also have `VERITAS_INGEST_KEY` configured to match the bridge key. Heartbeats, detections, and AI events are then copied to Supabase while the Apps Script write continues.

## Migration caveats

- The legacy portal password hash is PBKDF2-HMAC-SHA256 plus a server pepper. It must not be imported as a normal profile field or assumed compatible with Supabase Auth.
- The clean prototype starts with empty operational tables; historical Apps Script data and accounts do not need to be migrated. The local CSV checker is available only in case that decision changes later.
- The Raspberry Pi remains responsible for camera capture, inference, and GPIO signal timing. `signal_events` is for historical reporting; it is not a real-time controller.
- Review table fields against a fresh export of the live Sheets before importing or applying any hosted migration.
- `supabase/import/validate_legacy_export.py` is a local-only structural preflight for per-tab CSV exports. It reports counts and header/key errors, does not print row contents, and does not upload anything. See `supabase/import/README.md` for the expected export layout.

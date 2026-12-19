# DOT dashboard and Android handoff

## Locations

- Web dashboard: `D:/DOT-Dashboard` (Vite, React, TypeScript). Local URL: `http://localhost:5173/`.
- Android: `D:/CallRecorder-Solo` (React Native and Kotlin). Individual package: `com.realestatecallai.solo`.
- The dashboard uses the existing Supabase project configured in its environment. Use the real workspace `BBSR01` and the credentials supplied separately. This document contains no passwords or API keys.

## Implemented in the web dashboard

- Monochrome DOT interface with DM Sans, square-edged cards, a separate dock row, and responsive call-list/detail layouts.
- Calls, Team, Integrations, and Ask DOT remain available. The top bar was removed from the call workspace. Refresh and Sign out are in the dock.
- Call search, agent and stage filters, Summary/Transcript, follow-up navigation, and CSV export. CSV values are escaped and formula-like values are prefixed before export.
- Unified sign-in. A user ID plus workspace password goes to that workspace. A blank user ID and the existing configured management password goes to workspace management. No role tabs appear before sign-in. Sign-out clears the form. Credentials are held in memory, and the obsolete persisted session is removed.
- Workspace management has searchable workspaces, selected-workspace details, pause/resume, renewal, and team-device issue/revoke/reactivate/reset controls. The live BBSR01 row and heading display **DOT**. Existing workspace identifiers and database records were preserved.
- **Gemini settings** is visible in the workspace. After storage is enabled, a workspace user can save a Gemini key once and replace it when needed. Ask DOT uses summaries from up to 30 recent calls. The key is encrypted at rest in Supabase Vault and fetched under workspace credentials when preparing each Gemini request. The current implementation makes that API request in the browser, so the key is available to the signed-in browser during use.

### Web files and backend status

| File | Purpose |
| --- | --- |
| `D:/DOT-Dashboard/src/App.tsx` | Login, workspace UI, management, Gemini settings and Ask DOT |
| `D:/DOT-Dashboard/src/styles.css` | Monochrome layout, responsive controls and reduced motion |
| `D:/DOT-Dashboard/supabase/schema.sql` | Local schema updates for RPC input validation, permissions and default credential removal |
| `D:/DOT-Dashboard/supabase/gemini-settings.sql` | Additive Vault migration for per-workspace key setup and retrieval |

The existing live login and data APIs were used through the dashboard. Neither SQL file was applied to the live project during this work. The live Gemini settings dialog therefore reports key storage unavailable. Confirm the target project and deploy the reviewed Vault migration before testing key save, replacement or Ask DOT. The current dashboard still verifies credentials against the existing legacy server RPCs. Rotate any previously shared/default credentials and add rate limiting before wider rollout.

## Implemented in Android source

- `src/screens/RecorderSettingsScreen.tsx`: the Code input and Unlock button were replaced by **Recording access**. For a compatible APK it shows the trial balance, trial exhausted, or existing enabled state. The team sync copy says DOT.
- `src/native/CallRecorder.ts` and `android/app/src/main/java/com/realestatecallai/recorder/CallRecorderModule.kt`: expose the native trial limit and remaining calls to Settings. Removed the shared-code unlock bridge.
- `android/app/src/main/java/com/realestatecallai/recorder/AccessGate.kt`: removed the hardcoded-code path. The five-call local gate remains and previously unlocked installations retain their existing flag. Trial depletion blocks new phone call recordings. Existing recordings remain accessible. The current counter is local and is not a server-enforced quota.
- The connected Realme RMX3151 launched the installed DOT Individual app. Its Settings still showed the old Code section and Unlocked label. The source change does not update the installed APK by itself. Do not ship the intermediate mobile build broadly until server activation is usable for newly locked installs.

## Individual entitlement plan

1. Add a real **Individual devices** area to workspace management. Model registration, pending approval, active, disabled and device replacement separately from team roster access. Record manager, device, timestamp and action for every change.
2. Register the installation with a device-bound identity. Show a short enrollment reference in the app. The device proves possession of its device credential; the enrollment reference identifies a record for the manager and is not a reusable password.
3. Store the five-call trial balance on the server and make completion reports idempotent. Enforce the same limit at Android recording entry points. For reinstall/data-clear handling, decide the supported stable identity and recovery path before promising that trial usage can never reset.
4. Return short-lived device authorization on approval. Recheck on app launch/resume and periodically when online. A suggested offline policy is up to 24 hours of cached approval, then online verification before starting a new recording. Revocation takes effect on next successful check or cache expiry. Viewing and exporting existing data should remain available.
5. Deploy the server and management controls first. Confirm real approve, disable, re-enable, device replacement, network loss and restored access. Migrate existing local unlocks to real authorizations. Then install the updated APK and test the fifth and sixth phone calls, reboot and app-data-clear behavior. Monitor rollout before retiring older versions. Old APKs that do not consult server authorization cannot be remotely disabled by this change.

## Verified

- Real Chrome sign-in succeeded for BBSR01 and for password-only management. BBSR01 loaded five synced calls.
- Chrome showed **DOT** in the live management list and selected workspace heading. No sample dashboard was used for the final check.
- The live Gemini settings button opened the dialog and confirmed that storage is pending.
- The dashboard production build passed. Android TypeScript passed and Jest passed 39 tests across 11 suites.

- Android release Kotlin compilation passed with :app:compileReleaseKotlin --offline. The offline debug variant could not resolve its uncached Kermit dependency. No updated APK was installed.

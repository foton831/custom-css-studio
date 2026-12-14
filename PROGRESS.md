# Progress — implementation log

2026-12-14. Read AGENTS, README, PROMPT and docs 01–08. Started from specifications only. Node 24.15.0 / npm 11.12.1 on Windows. Initialized a standalone Git repository here to avoid staging or committing unrelated work in the parent directory.

## Plan

1. Establish a reproducible MV3 build, local workers, asset checks and a real Chromium Monaco smoke test (M0–1).
2. Validate local records, origin grants and document-bound messaging, then exercise preview, save and recovery across tabs (M2–3).
3. Add bounded DOM completion and picker, then complete draft, conflict, management, backup and accessibility flows (M4–5).
4. Run clean install, checks, browser tests and release audit. Document results, manual checks and limitations (M6).

- [x] M0 Bootstrap — npm run check passed (36 tests at this point, initial dist verified). npm audit clean after DOMPurify override.
- [x] M1 Monaco — typecheck and lint passed. Chromium 160.0.8195.19 Playwright editor and toolbar tests passed separately. Local CSS worker, offline properties, values, Ctrl+Space, hover, markers and formatting verified. Real toolbar action opened SIDE_PANEL without permanent access.
- [x] M2 Storage and permissions — origin and repository tests, grant sync and denial adapters, toolbar smoke. Native confirmation remains manual.
- [x] M3 CSS lifecycle — 16 engine/controller integration tests passed including quota, restart, serialization and recovery. Final real-browser run below.
- [x] M4 DOM completion and picker — 43 targeted unit/integration checks including messages, two real Chromium tests passed on large/SPA pages, navigation, Esc, undo and escaped selectors.
- [x] M5 Product UX — 38 storage and transfer checks, conflict resolution in two Chromium editors passed. Visually inspected 340px light and 280px dark panel.
- [x] M6 Hardening and release build — clean install, audit, strict checks, real browser runs and package verification complete. Remaining manual checks are listed below.

## Decisions and deviations

- 2026-12-14. Chrome for Testing 160 opened the side panel with openPanelOnActionClick but did not expose the active tab URL. Verified action.onClicked + synchronous sidePanel.open gives temporary URL access with no persistent grant. Use this gesture path on Chrome 116+. No tabs permission.
- Monaco 0.58.0 pins DOMPurify 3.4.17. Overrode it with 3.5.1 after npm audit flagged high severity and suggested a Monaco downgrade. Editor and hover passed with the override.
- M2 storage tests (33) passed. Local revisionClock prevents revision reuse across deletion. Atomic writes use null tombstones, compacted at worker init. Imported records always start disabled. The service worker serializes transactions across origins to keep bulk restores consistent, with separate queues and parallel application across documents. See docs/02_ARCHITECTURE.md.
- Initial combined browser run stopped at 2 failures. Empty Monaco models defaulted to Windows CRLF. New rules now use LF and imports honor CRLF. Chrome 160 computed an unstyled outline as “3px none” even without an extension. Fixtures explicitly reset the outline, assertions now check style as well as width. A test using the previous session cleanup API was corrected and rerun after BFCache changes.

## Verification

| Command / scenario | Status | Notes |
|---|---|---|
| npm ci | PASS | 171 dependencies installed from package-lock.json |
| npm audit | PASS | 0 known vulnerabilities reported on 2026-12-14 |
| npm run check | PASS | ESLint, TypeScript strict, 98 Vitest tests in 8 files, clean production build and dist verification |
| npm run build | PASS | Chrome 116 syntax target, standalone content IIFE, background ESM, Vite panel, 7 assets including local workers and font, 4 PNGs and licenses |
| npm run test:e2e -- --workers=3 | PASS | 12/12 on Chrome for Testing 160.0.8195.19, Windows. Corrected an ambiguous preview locator in a prior run. No retries on the final run. |
| Release ZIP | PASS | 21 files, manifest at archive root, each entry SHA-256 compared with dist |
| Manual Chrome acceptance | NOT RUN | Native permission modal, Chrome Settings UI and full workflow inside the actual browser sidebar remain manual |

### Acceptance coverage (docs/06)

| IDs | Status | Evidence and scope |
|---|---|---|
| A01–A03 | PASS | Clean build, CDP toolbar action opened SIDE_PANEL in a fresh profile, no granted origins or registrations, grant UI visible |
| A04 | NOT RUN | Native grant/deny dialog. Permission checks, denied adapter, grant event order, grant screen and host switch passed separately |
| A05–A07 | PASS | URL unit tests and real port separation. Offline CSS worker, hover, property and value suggestions, markers, format and Save with an invalid declaration |
| A08–A11 | PASS | 20 edits, two same-origin tabs, different port, reload and browser restart, disable, enable, delete, exact removal |
| A12–A16 | PASS | Debounce switch, isolated suggestions, aborted scan test, stale document and owner tests, panel close, forced service worker restart via CDP, conflict handling in two editors |
| A17–A21 | PASS | DOM suggestions, replacement ranges, negative contexts, Esc and navigation, escaped picker selectors, undo, large DOM and cross-origin CSSOM. Timeout covered with fake timers |
| A22 | PASS | Real file uploads and downloads, Unicode round trip, disabled restore, malformed JSON, oversized CSS |
| A23 | PASS | Revoke through the site manager and direct Chrome permission removal outside the manager. The latter exercised onRemoved, without automating Chrome Settings |
| A24 | PASS | Protected URL unit checks, shadow and detached selector rejection, and real iframe isolation. No live Chrome Web Store visit |
| A25–A26 | PASS | USER layers, empty preview, invalid records, injected API and quota failures, journal replay and stale responses |
| A27–A30 | PASS | 280 px, keyboard, theme/font/wrap, offline and privacy audit, auto-save, backup and site management |

## Known issues and remaining work

- Load unpacked from `D:\Projects\Custom-CSS-Studio-Codex\dist`. Local archive `Custom-CSS-Studio-0.1.0.zip` SHA-256 `71C8977F4E6494EA359A5541A6A9993DA644DF03CF626E07654411DCC833E395`. Both build products are ignored by Git.
- For automated typing, Playwright loads the packaged panel in a background extension tab. A disposable test profile is first granted localhost alone using a temporary copy of the manifest. The production manifest is restored before visiting fixtures. No production test hooks, mandatory host grants or weakened CSP. The independent action test runs unmodified dist.
- See README for manual steps. Chrome 116 itself and an actual browser BFCache restoration were not run. Exact journals for cached documents are tested with adapters. Missed unload notifications can retain a record until tab close within the session budget.
- CSS replacement uses separate Chrome API calls. Brief flashes are possible. Interrupted previews reconcile on reconnect or navigation. External revocation can require a reload. CSSOM access and scan limits can omit suggestions. User-supplied CSS can load external resources.

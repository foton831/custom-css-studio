# Repository instructions — Custom CSS Studio

## Goal and scope
Build the extension described in `docs/01_REQUIREMENTS.md`. Read all numbered docs before implementing. `PROMPT.md` is the initial task, not executable source. Mandatory requirements and acceptance tests take precedence over illustrative architecture details. If a necessary deviation occurs, record its reason and consequences in `PROGRESS.md` and update relevant docs.

## Engineering rules
- Use Chrome Manifest V3, Chrome 116+ APIs, TypeScript strict, Vite, Monaco ESM and npm. Use `chrome.*` API names. Choose compatible stable dependency versions, pin direct dependencies and commit `package-lock.json`; do not invent version numbers. Document Node requirements in `engines` and `.nvmrc`. No framework unless there is a documented concrete reason.
- Do not copy third-party extension source or branding. Retain dependency licenses and notices as applicable. Keep app logic local; no remote code, CDN, analytics, backend, AI integrations or unnecessary permissions. No eval, inline JS handlers or unsafe-eval. Never silently request blanket host access.
- Service worker is restartable; do not rely on its in-memory state for durable CSS or applied-style tracking. Document identity, origin, revision and permissions must be validated before injection. Never use a fresh active-tab query to retarget an asynchronous operation initiated on another tab.
- Content script executes in ISOLATED world, top frame only. Treat DOM data, CSS imports and messages as untrusted. Never inject JS supplied by users or pages. No reading form values, cookies, page text or sensitive attributes for suggestions.
- Build outputs contain all required local workers and assets, including a standalone content script with no ESM imports. Do not mark CSP issues as fixed by disabling CSP. Use actual extension smoke tests for Monaco CSS worker.
- Keep source modular, typed, testable. Avoid `any` unless narrowly justified; validate runtime data at boundaries. Handle Chrome API promise rejections explicitly; no unhandled errors. Never fake tests, outputs or Chrome verification.
- Use English identifiers and code comments, English UI for MVP, Russian or English implementation reports. Accessible labels, keyboard navigation, visible focus, light/dark theme.

## Workflow and verification
1. Read the spec, inspect the repository, write a short implementation plan and update `PROGRESS.md`.
2. Implement successive milestones in `docs/05_IMPLEMENTATION_PLAN.md` without stopping at scaffolding. Run checks after each milestone.
3. Provide npm scripts `dev`, `build`, `typecheck`, `lint`, `test`, `test:e2e`, `check`. `check` runs lint, typecheck, unit tests and build. E2E may be separate because it needs Chromium.
4. Run clean install (`npm ci` after lockfile exists), checks, build and E2E where possible. If Chrome is unavailable, state what was not tested; deliver reproducible manual test steps. Do not report unexecuted tests as passed.
5. Verify `dist/manifest.json`, entry files, worker assets, icons, no remote executable code, and that Chrome can load the unpacked extension if the environment supports it.
6. Update README with actual setup/build/install commands; maintain `PROGRESS.md` with completed milestones, test results, deviations and remaining issues. Report the exact path to unpacked build and optional distributable ZIP. Do not publish or push without user request.

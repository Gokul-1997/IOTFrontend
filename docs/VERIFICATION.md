# Frontend verification — 6 November 2026

- Production build: passed (`npm run build`). Output: `dist/FrontendIOT/browser`.
- Unit suite: 58 files, 408 tests passed.
- Electron security suite: 4 tests passed.
- Browser suite: 494 distinct scenarios passed across the final suite and corrected responsive-fixture rerun. The full run passed 491 scenarios; its remaining three shared an incorrectly shaped administration fixture. After matching the array-returning users/roles API contract, desktop/tablet/phone route checks all passed.
- Preview checks: four additional desktop/mobile/dark-mode screenshot scenarios passed.
- Responsive route coverage: 34 company routes at 390, 1024 and 1440 px, plus dedicated admin, dashboard, reports, transfer, forms, machine detail, error, permissions, private-file and reduced-motion scenarios.
- Large-fleet fixture: six rendered machines per server page with fleet totals for 10,000 machines; failed page recovery, filters and pauseable automatic paging verified.
- Maintenance animation performance: the existing main-thread style-recalculation regression passes after image visibility scheduling was corrected.
- `git diff --check`: passed.

## Build size

Initial production output: 586.36 kB raw / 136.26 kB estimated transfer. The 500 kB warning budget is exceeded by 86.36 kB; the 1 MB error budget passes. Six component styles exceed the 4 kB warning threshold; all remain below the 8 kB error threshold. No build limits were raised. Routes and charts remain split into lazy chunks. No dependencies were added.

## Scope and acceptance boundary

Browser checks use API and WebSocket fixtures, including success, validation, failure/retry, role-driven controls, private images and gateway transfer interlocks. No backend, database or CNC collector source is present in this checkout. Server authorization, database load, actual gateway delivery and physical-device acceptance still require the separate backend/runtime.

The work is local and uncommitted. `git pull --ff-only origin GokulDemo` reported Already up to date; existing local commits were retained. Nothing was pushed or deployed.

# Web UI audit

The audit covers every lazy-loaded screen in `app.routes.ts`. Its inventory fails when a route has no coverage label. Native mobile applications are outside this audit.

## Run locally

Install dependencies with `npm ci`. Start the fixture-only application:

```sh
NG_BUILD_MAX_WORKERS=2 npx ng serve --configuration ui-audit --host 127.0.0.1 --port 4511
```

In another terminal:

```sh
npm run audit:screens -- --output ../audit-reports/current/screens --subviews
npm run audit:screens -- --variants desktop --modes empty,error --output ../audit-reports/current/states
```

Each route is rendered with an appropriate company, platform-owner or public session. The default screen pass captures desktop (1440 px), phone (390 px), tablet (820 px), and desktop dark mode. `--subviews` also opens visible tabs and the first create form on desktop and phone. Screenshots, route coverage, accessibility findings, runtime exceptions, duplicate IDs and horizontal overflow are saved in `results.json`. Findings produce a nonzero exit code.

API responses come from `fixtures.cjs`, which reuses existing browser-test contract examples. HTTP requests outside the local server are blocked and WebSockets are closed. The `ui-audit` build also points unhandled API traffic to a closed loopback port. Its licensing flag enables the normally gated screen for layout inspection. This configuration must never be deployed.

## Browser regressions

Start the regular development build without HMR; existing tests intentionally close WebSockets:

```sh
NG_BUILD_MAX_WORKERS=2 npx ng serve --host 127.0.0.1 --port 4510 --hmr=false --live-reload=false
```

Then run:

```sh
UI_AUDIT_OUTPUT=../audit-reports/current/browser npm run e2e:audit
```

The browser runner accepts only a loopback base URL and maps deployed API hosts to loopback as an additional barrier behind the test fixtures. No real credentials, emails, CNC actions or database mutations are needed. Failed cases retain a screenshot and Playwright trace. `ui-audit-recovery.spec.ts` exercises failed lookups, retry behavior, assignment validation and duplicate-submit prevention.

Automated accessibility scans and fixture-based tests do not establish full WCAG conformance, production API performance, live telemetry accuracy, physical-device behavior or support in untested browser engines.

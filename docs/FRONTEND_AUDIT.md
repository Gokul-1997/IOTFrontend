# Frontend modernization audit

Audited 5–6 November 2026. The available project is the Angular/Electron client in `IOTFrontend`; the adjacent `client-showcase` folder contains presentation assets. No API server, collector, database schema, migrations, or backend test harness is present in this checkout. Database/query/tenant-enforcement changes cannot be implemented or verified from these files.

## Application and integration inventory

Angular 21 standalone components, Material/CDK, RxJS, ApexCharts, Socket.IO client, Electron packaging, Vitest unit tests, and Playwright browser tests are present. Every routed page is loaded with `loadComponent`; protected routes retain authentication, per-page permissions, company/admin, assistant, and licensing guards. Existing action/widget permissions remain on controls.

| Area | Routes and embedded workflows | Integration / preservation |
| --- | --- | --- |
| Access | `/login`, `/forgot-password`, `/reset-password/:token`, `/no-access` | Existing authentication, password, and access guards |
| Live production | `/dashboard`, `/dashboard/live/:id` | Paged `/dashboard/live`, machine detail/timeline/spindle APIs, scoped Socket.IO updates, stale-reading reconciliation |
| Factory | `/factory` | `/dashboard/factory`; shift/date filtering and export/navigation |
| Machine condition | `/maintenance-dashboard` | `/dashboard/maintenance`; controller readings, voltage/batteries/fans, trend charts, missing-signal handling |
| Planned maintenance analytics | `/preventive-maintenance`, `/periodic-maintenance` | `/dashboard/preventive` thresholds/run; `/dashboard/periodic` schedules/run/export |
| Reliability analytics | `/alarm-report`, `/downtime-analysis` | `/dashboard/alarms`, `/dashboard/downtime`; filters, charts, export |
| Workforce analytics | `/operator-performance` | `/dashboard/operators`; shift/machine/date filters and export |
| Effectiveness and resource analytics | `/oee-dashboard`, `/energy-dashboard`, `/energy-tariff` | OEE and energy APIs; tariff dialog and machine hour-rate editing |
| Quality | `/quality` | `/quality` and `/quality/entry`; machine/shift/date analysis and quality-entry dialog |
| Reports and charts | `/reports`, `/charts`, `/maintenance-report` | Production, hourly OEE, shift OEE, machine summary, OEE records, custom columns, exports, ticket records; `/oee-reports` redirects to the report tab |
| Production jobs | `/job` | Available-machine/component selection, start/stop confirmation, active jobs, server-paged job history |
| Machine communication | `/programs` | Machine context, gateway health, program queue, upload progress, delivery outcome, backup request, paged file library, download/delete confirmation; alarm/emergency/offline holds preserved |
| Operational response | `/alarms`, `/downtime`, `/maintenance` | Alarm resolution; downtime events/reason-code dialogs/summary; breakdown tickets/detail/status/assignee, scheduled care, work logs, MTTR |
| Asset and production master data | `/machines`, `/component`, `/plants`, `/lines`, `/shifts`, `/operators` | Existing list/search/sort/pagination and create/edit/delete forms; machine configuration/image/connectivity; shift breaks; component mappings |
| Allocation | `/assignments`, `/assignments/operator-shift`, `/machine-shifts` | Operator-machine, operator-shift, machine-calendar assignment forms and date/configuration saves |
| Administration | `/admin/companies`, `/admin/plans`, `/admin/licensing`, `/admin/users`, `/admin/roles` | Company lifecycle and manage-access tree, quotas/plans, deployment subscription controls, user forms, role creation/copy/edit and permission mapping |
| Account and assistance | `/profile`, `/settings`, `/notifications`, `/assistant` | Profile/password, theme/company notification preferences, notification deep links/read state, assistant page/widget |
| Legacy addresses | `/machines/create`, `/shifts/create`, `/operators/create`, `/plants/create` | Redirect to the corresponding list and established dialog workflow |

## Design and workflow implementation

A single warm-neutral/forest/lime design system replaces the previous page-specific accent/gradient/illustration treatment. Shell, navigation, live floor, machine detail, page headings, analytics cards, tables, forms, dialogs, tabs, notifications, authentication, account pages, and administration share the same primitives.

Operational and analytics headers now separate the page’s purpose from filters and actions, and include explicit descriptions. Program Transfer has a machine-context rail alongside the queue, backup, and file library. Jobs uses a unified work ledger with view navigation and a running-job count. Operator allocation screens have a responsive form workspace, field-specific validation, disabled pending states, visible option-load failures/retry, and protected submission. Maintenance views now cancel superseded list requests and distinguish loading, failure/retry, and empty records. Search controls and scrollable master-data tables have accessible names. Maintenance and downtime tabs use the existing keyboard navigation directive. Allocation submission and program commands recheck their existing action permissions before sending requests. Charts safely normalizes empty metadata/data responses, provides visible loading/error/retry states, and cancels work when the page is destroyed.

Existing data selectors, machine IDs, request shapes, permission checks, transfer interlocks, server pagination, and export behaviors are retained. The job page’s unrelated unused profile-tab state and the duplicated allocation stylesheet were removed.

## Performance and scaling findings

- Route-level code splitting already exists and is retained.
- `MasterDataService` deduplicates small reference-list requests with `shareReplay`, caches successful responses for five minutes, and invalidates on session/grant changes and master-data writes. Live readings and reports are excluded from that cache.
- `visibleRefresh` cancels requests while the page is hidden, recovers failed refreshes, and reconciles when the page is visible again. Live screens combine sockets with REST recovery; notifications use socket delivery with fallback polling.
- Job history and program files already request server pages. Current jobs and some small reference/administration lists are client-paged; expanding these to true server-side search/pagination requires a compatible backend contract, which is unavailable here.
- Program transfer’s existing 15-second refresh runs only when visible, skips overlapping background requests, and reloads files on relevant queue/backup changes. No extra polling or frontend dependencies were added.
- The operator picker retains the current API limit of 500 records. A scalable searchable operator endpoint and paged machine-picker contract should be agreed with the API before removing this limit.
- Frontend route guards do not substitute for server-side tenant and permission enforcement. Those server checks and database query performance require the separate backend source/runtime to audit.

## Verification boundary

Build, unit, desktop, and browser test outcomes are recorded with the implementation report. Browser tests use controlled API fixtures where no live backend is available. Those checks validate client routing, state, permission-driven controls, interactions, responsive layout, and request contracts; they cannot prove collector behavior, database load, server authorization, gateway delivery, or end-to-end operation against physical CNC machines.

## Final reliability corrections

Machine edits compare against the normalized loaded form, so optional default fields and numeric rate strings cannot create false pending changes. The image loader now checks visibility only when scroll, resize, layout, or document visibility changes; public images require no visibility observer. This avoids continuous main-thread style recalculation while maintenance fan indicators animate and preserves private image leasing and offscreen release. Reduced-motion preferences stop transitions completely.

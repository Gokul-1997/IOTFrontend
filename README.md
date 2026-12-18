# FrontendIOT

Angular web dashboard and Electron desktop shell for CNC machine monitoring.
Use the Node version in `.nvmrc` and install the locked dependencies with `npm ci`.

## Develop and verify

```sh
npm start
npm run test:ci
npm run test:desktop
npm run build
npm run e2e
```

The development server proxies `/api` and `/socket.io` to `http://localhost:8000`
using `proxy.conf.json`. Development does not contact the deployed API.
Configure `environment.prod.ts` for the deployment host.
Browser integration checks use mocked API fixtures; see the isolated Playwright
configurations before running checks against a live environment. Auth fixture
tokens never open live WebSocket connections.

## Desktop packages

```sh
npm run electron:dev
npm run package:win
npm run package:mac
```

The Windows x64 installer is in `electron-dist/MEXA-Dashboard-1.0.0-x64-Setup.exe`.
Install it, then use the MEXA Dashboard shortcut and sign in with a company account.
Windows opens `https://stmmexa.stmcnc.com/dashboard` with the website's access checks
and requires a connection. Changes to the hosted dashboard appear after web deployment.
The Windows client restricts navigation to that HTTPS origin and provides no native bridge.

For a customer rollout, verify the publisher signature and test on a Windows PC.
Check the sign-in flow, permitted pages, live updates, reconnect, PDF/CSV downloads
and signing out before switching users. macOS and development use bundled assets
and require the API to allow `app://localhost` in `CORS_ORIGINS`.

## Dashboard and help

Select the info icon on any page to read the guide. Use Next or Back to move
between steps and Escape or Done to return. The guide does not perform actions.
In Schedule, Breakdown Count counts a machine once even when several active
faults and repair tickets apply. Open the card to inspect the matching machines.
In Alarms Details, Resolve records a human response. Only controller data ends
the alarm. A resolved alarm can therefore still appear in Breakdown.

## Assets and guides

`public/` contains the referenced application images, icons, licensed local fonts
and the Program Transfer API guide downloaded from the transfer screen. The
build copies this directory, so keep source archives and operator-only documents
out of it. Server storage and image migration instructions live in the backend
repository at `docs/LOCAL_FILE_STORAGE.md`.

Production output is generated under `dist/`; it is not source code. Uploaded
machine images are served by the authenticated backend file API and are not
stored in this frontend repository.

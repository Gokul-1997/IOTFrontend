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

## Optional installation from the website

Sign in normally to use MEXA in the browser. **Get the desktop app** is below
Sign In and in the account menu. On phones use **Add to Home Screen**.
The menu shows the browser's installation prompt when available, or instructions
for the current platform. **Continue in browser** leaves the current page in place.
Installed windows use the normal sign-in and permission checks. Live data needs
a connection. MEXA does not cache operational records for offline use.

Serve the site at the HTTPS origin root. Serve /manifest.webmanifest and /icons/
as static assets. Keep the SPA fallback for application routes. The manifest starts
at / so the user lands on the first authorized page. A normal web build includes
browser installation and ships an empty downloads/windows.json.

### Optional Windows x64 file

Only Windows browsers on the hosted STM site or loopback check the file when the
user opens the options. The client checks the file name, version, channel and
HEAD response before showing the download link. No streaming through the API.

1. Build the Windows setup with npm run package:win. Use a trusted code signing
   certificate for a customer release. The input is the versioned EXE in electron-dist.
2. For local testing, run npm run stage:windows -- --test. This copies the current
   site into electron-dist/web-test and adds the test installer there only. Serve
   the copy on localhost. Never deploy the test directory.
3. For release, run npm run build on Windows. Set MEXA_SIGNER_THUMBPRINT to the
   approved signing certificate thumbprint and run npm run stage:windows.
   The script verifies Authenticode before adding the EXE and metadata to
   dist/FrontendIOT/browser/downloads. A new web build resets the download offer.
4. Deploy the site over HTTPS. Upload the versioned installer before its JSON
   metadata. Allow GET and HEAD, preserve Content-Length, serve the EXE as a
   binary attachment and windows.json as application/json. Exclude /downloads/
   from the SPA rewrite and avoid caching the JSON. To disable the offer, publish
   {} as windows.json. Remove old files from the host when retiring a version.

## Desktop packages

```sh
npm run electron:dev
npm run package:win
npm run package:mac
```

The Windows x64 installer is in `electron-dist/STM MEXA Setup 1.0.1 x64.exe`.
Close any running copy before installing version 1.0.1. Open the STM MEXA shortcut
and sign in with a company account. The installed program is `STM MEXA.exe`.
Windows opens `https://stmmexa.stmcnc.com/dashboard` with the website's access checks
and requires a connection. Changes to the hosted dashboard appear after web deployment.
The Windows client restricts navigation to that HTTPS origin and provides no native bridge.

### Updating existing Windows installations

For dashboard and API changes, deploy the compatible backend first and then the
web assets. Keep index.html revalidating and keep hashed chunks available for
existing sessions during the rollout. Users can reopen the app after saving
their work. There is no need to reinstall for those changes.

For Electron security updates or changes to the desktop shell, bump the package
version and rebuild and sign the installer. Test installing over the previous
version on Windows and stage it with the steps above. Versions 1.0.0 and 1.0.1 have no
native auto-updater. Users need to run the newer installer for shell changes.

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

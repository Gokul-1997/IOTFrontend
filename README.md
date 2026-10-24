# Gokul — Industrial Intelligence

A manufacturing operations workspace for live machine monitoring, production, OEE, maintenance, energy, and reporting. Built with Angular and packaged for the web or Electron desktop.
Use the Node version in `.nvmrc` and install the locked dependencies with `npm ci`.

## Develop and verify

```sh
npm ci
npm start
npm run test:ci
npm run test:desktop
npm run build
npm run e2e
```

Open http://localhost:4200. If another project already uses that port, run `npm start -- --port 4201` and open http://localhost:4201.
The development server proxies `/api` and `/socket.io` to `http://localhost:8000` using `proxy.conf.json`; development does not contact a deployed API. The backend must implement the existing API and Socket.IO contracts.

Browser integration checks use mocked API fixtures; see the isolated Playwright configurations before running checks against a live environment. Auth fixture tokens never open live WebSocket connections. Playwright starts a local server automatically unless `BASE_URL` is supplied. Browser installation: `npm run e2e:install`.

## Gokul product identity

The dashboard preserves the original monitoring workflow: the top navigation and Dashboard title bar lead directly to six machine cards per page. Each card keeps the machine image, operator, part, component, utilization, target, achieved quantity, and run/idle times together, subject to the existing widget permissions. The full card opens the existing live-detail route; all permitted live readings remain visible together on that page.

Green Running, amber Idle, gray Offline, and red Alarm labels and card accents make states easy to distinguish. Status counts filter the cards. An active alarm receives a red card while its underlying operating state remains labeled, so an alarmed running machine can still appear in the Running filter. The automatic pagination is retained with a pause control. Failed image loads use a neutral machine placeholder, and failed API refreshes retain prior readings with a notice.

The Gokul name, existing authentication, permissions, routes, APIs, polling, and sockets remain integrated. New visitors see light mode by default; the theme toggle preserves their chosen appearance. The look is the Axis theme in `src/styles/theme`, loaded after every other stylesheet.

Product metadata and desktop identifiers are in `package.json`, the browser title and favicon are in `src/index.html` and `public/favicon.svg`, and desktop window metadata is in `electron/main.js`.

## Independent deployment

```sh
npm run build
```

Publish `dist/FrontendIOT/browser`. Configure your server to return `index.html` for frontend routes. Production defaults to the current origin: proxy `/api` to your backend and `/socket.io` to your Socket.IO server, including WebSocket upgrades.

For separate hosts, edit `public/config.js` before building (or the deployed `config.js` afterward):

```js
window.GOKUL_CONFIG = {
  apiUrl: 'https://api.your-domain.com/api',
  frontendUrl: 'https://your-domain.com',
  socketUrl: 'https://api.your-domain.com'
};
```

This configuration is public; it must not contain credentials or secrets. Configure the backend's allowed origins and password-reset links for your own domain.

For a fully separate running product, provision your own backend and database, configure device/MQTT connections, email delivery, storage and credentials, and deploy to your own domain. Those services are outside this frontend repository. Existing backend role identifiers remain unchanged to preserve access control.

## Desktop packages

Set all three hosted service URLs in `public/config.js` before packaging; same-origin API defaults apply to web hosting only.

```sh
npm run electron:dev
npm run package:win
npm run package:mac
```

The Electron shell loads the same Angular production assets. Signed release packages and real-device acceptance are separate deployment steps. The API server's `CORS_ORIGINS` must include `app://localhost` for desktop requests, alongside the configured web origin; the desktop scheme enforces CORS.

The app name is **Gokul** and its application ID is `com.gokul.industrialintelligence`.

## Assets and guides

`public/` contains the referenced application images, icons, licensed local fonts and the Program Transfer API guide downloaded from the transfer screen. The build copies this directory, so keep source archives and operator-only documents out of it. Server storage and image migration instructions live in the backend repository at `docs/LOCAL_FILE_STORAGE.md`.

Production output is generated under `dist/`; it is not source code. Uploaded machine images are served by the authenticated backend file API and are not stored in this frontend repository.
